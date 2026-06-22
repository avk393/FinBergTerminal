import type {
  FrameworkSpec,
  FrameworkDataNeed,
  FrameworkStep,
  FrameworkInterpretation,
  FrameworkOutput,
  AnalysisType,
} from './types'

// ---------------------------------------------------------------------------
// Defensive validation/normalization of LLM-produced FrameworkSpec objects.
// We don't have zod in the project, so this hand-rolls coercion: it accepts
// loosely-shaped model output, fills sane defaults, drops unusable specs, and
// guarantees the result conforms to FrameworkSpec (so the DB insert is safe).
// ---------------------------------------------------------------------------

const ANALYSIS_TYPES: AnalysisType[] = [
  'volatility', 'sentiment', 'technical', 'fundamental', 'macro',
  'factor', 'event_driven', 'positioning', 'valuation', 'other',
]

const OUTPUT_FORMS: FrameworkOutput['form'][] = [
  'score', 'classification', 'verdict', 'ranking', 'narrative',
]

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v.trim() : fallback
}

function strArray(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  return v.map(x => str(x)).filter(Boolean)
}

function intArray(v: unknown): number[] {
  if (!Array.isArray(v)) return []
  const out = v
    .map(x => (typeof x === 'number' ? Math.trunc(x) : parseInt(String(x), 10)))
    .filter(n => Number.isInteger(n) && n >= 0)
  return Array.from(new Set(out)).sort((a, b) => a - b)
}

function normDataNeeds(v: unknown): FrameworkDataNeed[] {
  if (!Array.isArray(v)) return []
  return v
    .map((d): FrameworkDataNeed | null => {
      if (typeof d !== 'object' || d === null) return null
      const o = d as Record<string, unknown>
      const description = str(o.description)
      const kind = str(o.kind, 'custom') || 'custom'
      if (!description && kind === 'custom') return null
      return {
        kind,
        description,
        lookback: typeof o.lookback === 'string' && o.lookback.trim() ? o.lookback.trim() : null,
        required: o.required === undefined ? true : Boolean(o.required),
      }
    })
    .filter((x): x is FrameworkDataNeed => x !== null)
}

function normSteps(v: unknown): FrameworkStep[] {
  if (!Array.isArray(v)) return []
  return v
    .map((s): FrameworkStep | null => {
      if (typeof s !== 'object' || s === null) return null
      const o = s as Record<string, unknown>
      const detail = str(o.detail)
      const step = str(o.step) || (detail ? detail.slice(0, 40) : '')
      if (!detail && !step) return null
      return { step, detail }
    })
    .filter((x): x is FrameworkStep => x !== null)
}

function normInterp(v: unknown): FrameworkInterpretation[] {
  if (!Array.isArray(v)) return []
  return v
    .map((i): FrameworkInterpretation | null => {
      if (typeof i !== 'object' || i === null) return null
      const o = i as Record<string, unknown>
      const condition = str(o.condition)
      const implication = str(o.implication)
      if (!condition && !implication) return null
      return { condition, implication }
    })
    .filter((x): x is FrameworkInterpretation => x !== null)
}

function normOutput(v: unknown): FrameworkOutput {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>
  const formRaw = str(o.form).toLowerCase()
  const form = (OUTPUT_FORMS as string[]).includes(formRaw)
    ? (formRaw as FrameworkOutput['form'])
    : 'narrative'
  return { form, fields: strArray(o.fields) }
}

function normAnalysisType(v: unknown): AnalysisType {
  const t = str(v).toLowerCase().replace(/[\s-]+/g, '_')
  return (ANALYSIS_TYPES as string[]).includes(t) ? (t as AnalysisType) : 'other'
}

/**
 * Normalize one raw object into a valid FrameworkSpec, or return null if it
 * lacks the minimum to be a usable framework (must have name, summary, and at
 * least one method step).
 */
export function normalizeFramework(raw: unknown): FrameworkSpec | null {
  if (typeof raw !== 'object' || raw === null) return null
  const o = raw as Record<string, unknown>

  const name = str(o.name)
  const summary = str(o.summary)
  const method = normSteps(o.method)
  if (!name || !summary || method.length === 0) return null

  return {
    name,
    summary,
    analysis_type: normAnalysisType(o.analysis_type),
    objective: str(o.objective),
    data_needs: normDataNeeds(o.data_needs),
    method,
    interpretation: normInterp(o.interpretation),
    output: normOutput(o.output),
    scope: str(o.scope),
    assumptions: strArray(o.assumptions),
    limitations: strArray(o.limitations),
    evidence_chunks: intArray(o.evidence_chunks),
  }
}

/** Parse a model response into FrameworkSpec[], tolerating stray code fences. */
export function parseFrameworksResponse(rawText: string): FrameworkSpec[] {
  const cleaned = rawText
    .replace(/^\s*```(?:json)?/i, '')
    .replace(/```\s*$/i, '')
    .trim()
  const parsed = JSON.parse(cleaned) as unknown
  const arr =
    typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { frameworks?: unknown }).frameworks)
      ? (parsed as { frameworks: unknown[] }).frameworks
      : Array.isArray(parsed)
        ? parsed
        : []
  return arr
    .map(normalizeFramework)
    .filter((x): x is FrameworkSpec => x !== null)
}

/**
 * Merge frameworks that describe the same method (matched by normalized name OR
 * objective). Unions data_needs, method, interpretation, and evidence_chunks.
 * Used as a deterministic fallback / post-pass after the LLM reduce.
 */
export function mergeDuplicateFrameworks(specs: FrameworkSpec[]): FrameworkSpec[] {
  const key = (s: FrameworkSpec) =>
    (s.objective || s.name).toLowerCase().replace(/\s+/g, ' ').trim()
  const byKey = new Map<string, FrameworkSpec>()

  for (const s of specs) {
    const k = key(s)
    const existing = byKey.get(k)
    if (!existing) {
      byKey.set(k, { ...s, evidence_chunks: [...s.evidence_chunks] })
      continue
    }
    // Keep the more complete name/summary; union the list fields.
    existing.summary = existing.summary.length >= s.summary.length ? existing.summary : s.summary
    existing.scope = existing.scope.length >= s.scope.length ? existing.scope : s.scope
    existing.data_needs = dedupBy([...existing.data_needs, ...s.data_needs], d => `${d.kind}|${d.description}`)
    existing.method = dedupBy([...existing.method, ...s.method], m => `${m.step}|${m.detail}`)
    existing.interpretation = dedupBy(
      [...existing.interpretation, ...s.interpretation],
      i => `${i.condition}|${i.implication}`,
    )
    existing.assumptions = Array.from(new Set([...existing.assumptions, ...s.assumptions]))
    existing.limitations = Array.from(new Set([...existing.limitations, ...s.limitations]))
    existing.evidence_chunks = Array.from(
      new Set([...existing.evidence_chunks, ...s.evidence_chunks]),
    ).sort((a, b) => a - b)
  }
  return Array.from(byKey.values())
}

function dedupBy<T>(arr: T[], keyFn: (x: T) => string): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const x of arr) {
    const k = keyFn(x)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(x)
  }
  return out
}
