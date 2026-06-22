# Knowledge ingestion engine

Ingests financial research sources (YouTube videos, PDFs, pasted text), chunks +
embeds them for retrieval, and uses Claude to extract reusable, **stock-agnostic
analytical frameworks** that can later be applied to any stock.

This lives inside the Next.js app (TypeScript) rather than a standalone Python/
FastAPI backend — it reuses the app's `pg` pool, Anthropic SDK, and route-handler
layer. Secrets stay server-side; the browser only calls `/api/*`.

## What it does

```
source (youtube | pdf | text)
  → acquire transcript/text + metadata
  → clean (strip VTT inline tags, dedupe rolling caption duplicates)
  → chunk (token-aware, ~600 tok, ~80 overlap, never splits mid-sentence)
  → embed chunks (Voyage) + store in knowledge_chunks
  → extract frameworks (Claude; single-pass or map-reduce by token budget)
  → embed framework summaries (Voyage) + store in frameworks
```

A `FrameworkSpec` captures *how* a method works (objective, abstract data needs,
method steps, interpretation rules, output form, scope, limitations, and the
`evidence_chunks` it came from) — never bound to a specific ticker.

## Providers (note: differs from the original build spec)

- **Embeddings: Voyage AI `voyage-finance-2` (1024 dims)**, not OpenAI. The repo
  has no `OPENAI_API_KEY` and the analysis pipeline is OpenAI-free by design. The
  same embedder embeds both chunks and framework summaries (one vector space),
  behind the `Embedder` interface in [`ingestion/embed.ts`](ingestion/embed.ts).
- **Extraction: Claude `claude-sonnet-4-6`** via the Anthropic SDK, behind the
  `Extractor` interface in [`ingestion/extract.ts`](ingestion/extract.ts).

Both are swappable. `knowledge_chunks.embedding` was resized 1536→1024 to match
Voyage (see the migration).

## Layout

```
knowledge_table/
  ingestion/
    engine.ts      # ingestPdf / ingestYoutube / ingestText / ingestThesis (orchestration + DB)
    pipeline.ts    # runIngestionJob — drives job status around the engine (async)
    jobs.ts        # ingestion_jobs lifecycle
    clean.ts       # VTT/transcript normalization + rolling-duplicate dedupe
    chunk.ts       # token-aware chunking (text + timed segments)
    embed.ts       # Embedder interface + Voyage impl
    extract.ts     # Extractor interface + Claude impl + single-pass/map-reduce
    frameworks.ts  # FrameworkSpec validation/normalization + dedup-merge
    prompts.ts     # extraction + reduce prompts
    store.ts       # framework persistence (delete-then-insert per source)
    types.ts       # FrameworkSpec, job types, etc.
  migrations/
    001_frameworks_and_jobs.sql
  scripts/
    migrate.ts     # tiny idempotent migration runner
    ingest.ts      # CLI: pdf | youtube | text | thesis | purge
  tests/           # node:test via `tsx --test`
```

## Setup

Add to `.env` / `.env.local`:

```
NEON_DATABASE_URL=postgres://...        # Neon, with pgvector installed
ANTHROPIC_API_KEY=sk-ant-...            # framework extraction (Claude)
VOYAGE_API_KEY=pa-...                   # embeddings (Voyage)
YOUTUBE_API_KEY=...                     # optional: fetch real video titles
```

Optional tuning (all have defaults):

```
EMBEDDING_MODEL=voyage-finance-2
EXTRACTION_MODEL=claude-sonnet-4-6
CHUNK_TARGET_TOKENS=600
CHUNK_OVERLAP_TOKENS=80
EXTRACTION_SINGLE_PASS_MAX_TOKENS=80000  # over this -> map-reduce
INGEST_DEDUPE=true                       # reuse a done job for the same URL
```

### Migrations

```bash
npm run migrate
```

Idempotent (`IF NOT EXISTS` / guarded `ALTER`). Creates `frameworks` and
`ingestion_jobs`, resizes `knowledge_chunks.embedding` to `vector(1024)`, and adds
HNSW + FTS indexes. **The resize drops any existing chunk embeddings** (they were
OpenAI-era / likely null); re-ingest sources to repopulate.

## Usage

### CLI

```bash
npm run ingest youtube "https://www.youtube.com/watch?v=..." --tickers NVDA,AMD --sector tech
npm run ingest pdf ./paper.pdf
npm run ingest text "raw text here" --title "My note"
npm run ingest thesis ./thesis.txt      # extracts thesis_beliefs (separate path)
```

Each ingest prints source id, chunk count, and **framework count**.

### Async HTTP API (for the UI)

- `POST /api/ingest/youtube` `{ "url": "..." }` → `{ "job_id": "..." }` immediately;
  pipeline runs in the background. If a `done` job exists for the same URL it's
  reused (`reused: true`) unless `INGEST_DEDUPE=false`.
- `GET /api/ingest/{job_id}` → `{ status, stage, counts, error }`. Poll until
  `status` is `done` or `failed`.

> Note on serverless: the route fires `runIngestionJob` without awaiting. On a
> long-running Node server (`next start`) this completes in the background. On
> some serverless platforms the function may be frozen after the response; if you
> deploy there, move `runIngestionJob` to a queue/worker. `maxDuration` is set to
> 300s on the route.

The existing `POST /api/lessons/ingest` (`type: thesis | academic | youtube`) also
runs the same engine and now produces frameworks for `academic`/`youtube`.

---

# Framework application layer

Applying a framework instantiates a stock-agnostic method against a specific
ticker: resolve the framework's declared `data_needs` against available providers,
run Claude to **apply the method** (judgment), and return a structured result the
UI renders generically.

```
GET  /api/frameworks?analysis_type=&ticker=   -> pickable list (+ wouldApply when ?ticker=)
GET  /api/frameworks/{id}                      -> full spec for a detail view
POST /api/analyze { ticker, framework_id, force? } -> AnalysisResult
```

Flow (`application/engine.ts → applyFramework`):

```
load framework (active) → build stock context (securities ⋈ industries)
  → assemble bundle (resolve each data_need; unmet needs are first-class, never a crash)
  → if any REQUIRED need unmet: return applicable=false WITHOUT calling Claude
  → cache lookup (key digests resolved bundle's as-of dates → new vintage misses)
  → apply via Claude → validate output keys == spec.output.fields (retry once)
  → write analysis_cache + a framework_applications audit row
```

`AnalysisResult` (returned to the UI):

```jsonc
{ "ticker", "frameworkId", "frameworkName",
  "outputForm": "score|classification|verdict|ranking|narrative",
  "output": { /* exactly spec.output.fields */ },
  "applicable": true, "unmetNeeds": [ ... ], "cached": false, "generatedAt": "…", "note": "…" }
```

## Resolvers (the extensibility point)

`application/resolvers/registry.ts` maps a need's `kind` → resolver. **Resolvers do
deterministic computation; Claude does judgment** — they hand Claude computed
numbers/summaries, not raw series. An unknown `kind`, a `null` return, or a thrown
error all become an **unmet need**, never a crash.

- `macro_indicator` — **fully implemented** against `correlations ⋈ indicators ⋈
  indicator_directions ⋈ indicator_observations` for the stock's industry. Matches
  by `ILIKE` when the need names a concept, else returns top-K by `abs(correlation)`
  (falls back to ambient top-K if a concept match is empty). Returns `null` if the
  industry has no correlated indicators.
- `price_history`, `implied_volatility`, `options_chain`, `social_sentiment`,
  `news_flow` — **stub adapters returning `null`** until a provider is wired.
- `fundamentals` — the **one worked example** of a configurable external HTTP
  adapter (`resolvers/base.ts::httpGet` + `resolvers/stubs.ts::resolveFundamentals`):
  reads `FUNDAMENTALS_API_URL` / `FUNDAMENTALS_API_KEY` from env, reduces the
  response to a few metrics, and returns `null` when unconfigured. Adding the other
  providers is mechanical.

## Client (Next.js / React)

- `lib/frameworks.ts` — `listFrameworks(analysisType?, ticker?)`, `analyze(ticker, id, force?)`.
- `hooks/useFrameworkAnalysis.ts` — loads frameworks, holds selected framework +
  ticker, exposes `run(force?)`, surfaces `result | loading | error`. Passing a
  ticker annotates the list with `wouldApply`.
- `components/FrameworkResult.tsx` — renders **generically** by `outputForm`
  (score → number + label, classification/verdict → badge, narrative → field rows),
  iterating the `output` object's keys; shows a "limited / not applicable" banner
  when `applicable === false` or there are unmet needs. No field names hardcoded.

## Tests

```bash
npm test
```

Covers: VTT cleaning + rolling-duplicate dedupe; token-aware chunking (targets,
overlap, no mid-sentence splits, sequential global indices, augmented-embed vs
raw-content); FrameworkSpec validation/merge; extraction with the LLM **mocked**
(single-pass + map-reduce). **Application layer:** macro_indicator resolver against
a fake DB (joined readings + top-K ordering), `assembleBundle` (unknown/null/throw →
unmet), and the apply engine (output-key validation, cache hit skips the model,
`force` recomputes, required-unmet short-circuit with audit, optional-unmet caveat,
404/502 errors). All LLM + DB **mocked** — no network or live DB required (a
`setClientFactory` seam injects a fake `pg` client).

## Config (application layer)

```
ANALYSIS_MODEL=claude-sonnet-4-6          # apply engine (default current Sonnet)
MACRO_INDICATOR_TOP_K=6                    # top-K correlated indicators per industry
ANALYSIS_CACHE_TTL_SECONDS=86400          # analysis_cache TTL
# Optional external providers (unset = unmet need, never fabricated):
FUNDAMENTALS_API_URL=
FUNDAMENTALS_API_KEY=
```

## Notes / non-goals

- No captions and no auto-captions → the job fails cleanly with a readable error.
  A Whisper fallback is **not** implemented; add it behind a flag if needed (ffmpeg).
- Age/region/members-only videos surface a readable transcript error.
- Re-ingesting a source never duplicates frameworks (delete-then-insert by `source_id`).
- PDF ingestion via `pdf-parse`; `thesis` remains a separate belief-extraction path.
- **`framework_applications` migration:** the application-layer spec said this table
  "already exists," but it is absent from the schema export, so migration
  `002_framework_applications.sql` creates it idempotently (`IF NOT EXISTS`) — safe
  either way. Run `npm run migrate`.
- **Schema-export discrepancy:** `tables_schema.html` declares `correlations.industry_id`
  and `.indicator_id` as single-column `UNIQUE`, which would allow only one indicator
  per industry and break the top-K query. The live table (per the macro ingestion code,
  which upserts on the composite `(industry_id, indicator_id)`) has only the composite
  unique. The resolver is correct against the live table; the export is stale.
- `POST /api/analyze` is synchronous (one Claude call + a few queries); repeats hit
  `analysis_cache`. If external resolvers later make it slow, reuse the ingestion job
  pattern (job_id + poll) — not built now.
