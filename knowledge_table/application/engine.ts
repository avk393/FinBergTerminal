import crypto from 'crypto'
import Anthropic from '@anthropic-ai/sdk'
import type { PoolClient } from 'pg'
import { getClient } from '../ingestion/engine'
import type { FrameworkSpec } from '../ingestion/types'
import { buildStockContext } from './context'
import { loadFramework } from './loaders'
import { assembleBundle, RESOLVERS } from './resolvers/registry'
import { APPLICATION_SYSTEM, JSON_RETRY_NUDGE, buildApplicationUser } from './prompts'
import type { AnalysisResult, StockContext, Bundle, ResolveOutcome } from './types'

// ---------------------------------------------------------------------------
// Errors carry an HTTP status so the route can map them directly.
// ---------------------------------------------------------------------------
export class ApplyError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

// LLM seam for tests: a function that returns the model's raw text given prompts.
export interface Applier {
  (system: string, user: string): Promise<string>
}

const analysisModel = () => process.env.ANALYSIS_MODEL || 'claude-sonnet-4-6'
const cacheTtlSeconds = () => Number(process.env.ANALYSIS_CACHE_TTL_SECONDS) || 86_400

let applier: Applier | null = null
export function setApplier(fn: Applier | null): void {
  applier = fn
}
function getApplier(): Applier {
  if (applier) return applier
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  return async (system, user) => {
    const res = await client.messages.create({
      model: analysisModel(),
      max_tokens: 4096,
      temperature: 0.1,
      system,
      messages: [{ role: 'user', content: user }],
    })
    const block = res.content[0]
    if (!block || block.type !== 'text') throw new Error('Unexpected non-text response from Claude')
    return block.text
  }
}

// Cache key digests the resolved bundle's as-of dates so a new data vintage misses.
function computeCacheKey(frameworkId: string, bundle: Bundle): string {
  const vintage = bundle.resolved
    .map(r => `${r.kind}:${r.asOf ?? 'null'}`)
    .sort()
    .join('|')
  const hash = crypto.createHash('sha256').update(vintage).digest('hex').slice(0, 16)
  return `fw:${frameworkId}:${hash}`
}

function unmetForOutput(bundle: Bundle): AnalysisResult['unmetNeeds'] {
  return bundle.unmet.map(n => ({ kind: n.kind, description: n.description, required: n.required }))
}

// Validate that the model output has EXACTLY the keys in spec.output.fields.
function parseAndValidateOutput(raw: string, fields: string[]): Record<string, unknown> | null {
  const cleaned = raw
    .replace(/^\s*```(?:json)?/i, '')
    .replace(/```\s*$/i, '')
    .trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(cleaned)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
  const obj = parsed as Record<string, unknown>
  const keys = Object.keys(obj)
  const expected = new Set(fields)
  if (keys.length !== fields.length || !keys.every(k => expected.has(k))) return null
  return obj
}

async function getCached(
  db: PoolClient,
  ticker: string,
  cacheKey: string,
): Promise<AnalysisResult | null> {
  const { rows } = await db.query<{ response: AnalysisResult }>(
    `SELECT response FROM analysis_cache
     WHERE ticker = $1 AND cache_key = $2 AND expires_at > NOW()`,
    [ticker, cacheKey],
  )
  if (!rows.length) return null
  return { ...rows[0].response, cached: true }
}

async function persist(
  db: PoolClient,
  ticker: string,
  cacheKey: string,
  frameworkId: string,
  result: AnalysisResult,
  bundle: Bundle,
  model: string,
): Promise<void> {
  await db.query(
    `INSERT INTO analysis_cache (ticker, cache_key, response, expires_at)
     VALUES ($1, $2, $3, NOW() + ($4 || ' seconds')::interval)
     ON CONFLICT (ticker, cache_key)
     DO UPDATE SET response = EXCLUDED.response, expires_at = EXCLUDED.expires_at`,
    [ticker, cacheKey, JSON.stringify(result), String(cacheTtlSeconds())],
  )
  await db.query(
    `INSERT INTO framework_applications (ticker, framework_id, result, data_snapshot, model)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      ticker,
      frameworkId,
      JSON.stringify(result),
      JSON.stringify({ resolved: bundle.resolved, unmet: bundle.unmet }),
      model,
    ],
  )
}

function envelope(
  ctx: StockContext,
  fwId: string,
  fwName: string,
  spec: FrameworkSpec,
  output: Record<string, unknown>,
  bundle: Bundle,
  applicable: boolean,
  note?: string,
): AnalysisResult {
  return {
    ticker: ctx.ticker,
    frameworkId: fwId,
    frameworkName: fwName,
    outputForm: spec.output.form,
    output,
    applicable,
    unmetNeeds: unmetForOutput(bundle),
    cached: false,
    generatedAt: new Date().toISOString(),
    ...(note ? { note } : {}),
  }
}

/**
 * Apply a framework to a ticker. Resolves data needs, short-circuits when a
 * required need is unmet (no Claude call), caches by data vintage, applies via
 * Claude, validates output keys, and writes a cache row + audit row.
 */
export async function applyFramework(
  ticker: string,
  frameworkId: string,
  force = false,
): Promise<AnalysisResult> {
  const db = await getClient()
  try {
    const fw = await loadFramework(frameworkId, db)
    if (!fw) throw new ApplyError('Framework not found or inactive', 404)

    const ctx = await buildStockContext(ticker, db)
    if (!ctx) throw new ApplyError(`Unknown ticker: ${ticker}`, 404)

    const bundle = await assembleBundle(ctx, fw.spec)

    // Applicability short-circuit: any required need unmet -> no Claude call.
    const missingRequired = bundle.unmet.filter(n => n.required)
    if (missingRequired.length > 0) {
      const note = `missing: ${missingRequired.map(n => n.kind).join(', ')}`
      const result = envelope(ctx, fw.id, fw.name, fw.spec, {}, bundle, false, note)
      // Audit the not-applicable read too, but don't cache (cheap to recompute).
      await db.query(
        `INSERT INTO framework_applications (ticker, framework_id, result, data_snapshot, model)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          ctx.ticker,
          fw.id,
          JSON.stringify(result),
          JSON.stringify({ resolved: bundle.resolved, unmet: bundle.unmet }),
          null,
        ],
      )
      return result
    }

    const cacheKey = computeCacheKey(fw.id, bundle)
    if (!force) {
      const hit = await getCached(db, ctx.ticker, cacheKey)
      if (hit) return hit
    }

    // Apply via Claude. Optional unmet needs proceed with a caveat (passed in).
    const call = getApplier()
    const user = buildApplicationUser(ctx, fw.spec, bundle.resolved, unmetForOutput(bundle))
    let raw = await call(APPLICATION_SYSTEM, user)
    let output = parseAndValidateOutput(raw, fw.spec.output.fields)
    if (!output) {
      raw = await call(APPLICATION_SYSTEM, `${JSON_RETRY_NUDGE}\n\n${user}`)
      output = parseAndValidateOutput(raw, fw.spec.output.fields)
    }
    if (!output) {
      throw new ApplyError('Model output did not match the framework output schema', 502)
    }

    const note = bundle.unmet.length
      ? `proceeded with caveats; optional unmet: ${bundle.unmet.map(n => n.kind).join(', ')}`
      : undefined
    const result = envelope(ctx, fw.id, fw.name, fw.spec, output, bundle, true, note)

    const model = analysisModel()
    await persist(db, ctx.ticker, cacheKey, fw.id, result, bundle, model)
    return result
  } finally {
    db.release()
  }
}

// ---------------------------------------------------------------------------
// On-demand single-need retrieval.
// ---------------------------------------------------------------------------

/**
 * Attempt to resolve a single data need for a ticker on demand. Invokes the
 * registered resolver for `kind` directly (the same path assembleBundle uses),
 * without applying the framework. Returns whether the need is now obtainable so
 * the caller can decide to re-run /api/analyze. Never fabricates: an unconfigured
 * provider or empty source surfaces as resolved:false, not an error.
 */
export async function resolveSingleNeed(
  ticker: string,
  frameworkId: string,
  kind: string,
): Promise<ResolveOutcome> {
  const db = await getClient()
  try {
    const fw = await loadFramework(frameworkId, db)
    if (!fw) throw new ApplyError('Framework not found or inactive', 404)

    const ctx = await buildStockContext(ticker, db)
    if (!ctx) throw new ApplyError(`Unknown ticker: ${ticker}`, 404)

    const need = (fw.spec.data_needs ?? []).find(n => n.kind === kind)
    if (!need) throw new ApplyError(`Framework declares no data need of kind: ${kind}`, 404)

    const fn = RESOLVERS[kind]
    if (!fn) {
      return { kind, description: need.description, resolved: false, asOf: null, provenance: null, reason: 'no_resolver' }
    }

    let data
    try {
      data = await fn(ctx, need)
    } catch {
      // A resolver failure is an unmet need, not an endpoint error.
      data = null
    }
    if (!data) {
      return { kind, description: need.description, resolved: false, asOf: null, provenance: null, reason: 'unavailable' }
    }
    return { kind, description: need.description, resolved: true, asOf: data.asOf, provenance: data.provenance }
  } finally {
    db.release()
  }
}
