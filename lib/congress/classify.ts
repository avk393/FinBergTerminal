// Claude fallback for classifying tickers that aren't in the static sector map.
// Server-only. Results are memoized in-process so a given ticker is classified
// at most once per server lifetime. Any failure degrades gracefully to Unknown.

import Anthropic from "@anthropic-ai/sdk";
import { GICS_SECTORS, isValidSector, UNKNOWN_SECTOR } from "./sectors";

// ticker (UPPERCASE) -> GICS sector, learned at runtime.
const learned = new Map<string, string>();

const MODEL = process.env.CONGRESS_SECTOR_MODEL || "claude-sonnet-4-6";

/** Sectors Claude is allowed to choose from (exclude the Unknown bucket). */
const CHOOSABLE = GICS_SECTORS.filter((s) => s !== UNKNOWN_SECTOR);

/** Tickers per Claude call — small enough that the JSON reply never truncates. */
const BATCH_SIZE = 40;

/** Return any already-learned classifications without calling the API. */
export function getLearnedSectors(): Record<string, string> {
  return Object.fromEntries(learned);
}

/** Classify one batch of tickers; records results in `learned`. Never throws. */
async function classifyBatch(
  anthropic: Anthropic,
  batch: string[],
): Promise<void> {
  const prompt =
    `Classify each U.S. stock ticker into exactly one GICS sector.\n` +
    `Allowed sectors: ${CHOOSABLE.join(", ")}.\n` +
    `If you don't recognize a ticker, use "${UNKNOWN_SECTOR}".\n` +
    `Return ONLY a JSON object mapping each ticker to its sector, no prose.\n\n` +
    `Tickers: ${batch.join(", ")}`;

  const response = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 2048,
    messages: [{ role: "user", content: prompt }],
  });

  const text = response.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");

  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return;
  const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;

  for (const [rawTicker, rawSector] of Object.entries(parsed)) {
    const key = rawTicker.trim().toUpperCase();
    const sector = String(rawSector).trim();
    learned.set(key, isValidSector(sector) ? sector : UNKNOWN_SECTOR);
  }
}

/**
 * Classify a batch of unknown tickers into GICS sectors via one Claude call.
 * Returns a map of ticker -> sector for the ones it could classify; unresolved
 * tickers are simply omitted (the caller treats them as Unknown). Never throws.
 */
export async function classifyTickers(
  tickers: string[],
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const todo = Array.from(
    new Set(tickers.map((t) => t.trim().toUpperCase())),
  ).filter((t) => t && !learned.has(t));

  // Serve anything already learned.
  for (const t of tickers) {
    const key = t.trim().toUpperCase();
    if (learned.has(key)) out[key] = learned.get(key)!;
  }
  if (todo.length === 0) return out;

  if (!process.env.ANTHROPIC_API_KEY) return out; // no key -> stay Unknown

  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  // Chunk into small batches so no single JSON reply truncates; run in parallel.
  const batches: string[][] = [];
  for (let i = 0; i < todo.length; i += BATCH_SIZE) {
    batches.push(todo.slice(i, i + BATCH_SIZE));
  }
  await Promise.all(
    batches.map((batch) =>
      classifyBatch(anthropic, batch).catch(() => {
        // Per-batch failure leaves those tickers Unknown; others still resolve.
      }),
    ),
  );

  // Collect everything now learned for the requested tickers.
  for (const t of tickers) {
    const key = t.trim().toUpperCase();
    const sector = learned.get(key);
    if (sector && sector !== UNKNOWN_SECTOR) out[key] = sector;
  }

  return out;
}
