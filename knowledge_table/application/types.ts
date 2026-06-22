import type { FrameworkDataNeed, FrameworkOutput } from '../ingestion/types'

// ---------------------------------------------------------------------------
// Framework application layer types.
// ---------------------------------------------------------------------------

/** Stock identity resolved from securities + industries. */
export interface StockContext {
  securityId: number
  ticker: string
  name: string
  exchange: string
  industryId: number
  industryCode: string
  industryName: string
}

/** A single data need satisfied by a resolver. */
export interface ResolvedData {
  kind: string
  description: string
  value: unknown // computed/fetched data: numbers, summaries, small tables
  asOf: string | null
  provenance: string // e.g. "indicator_observations"
}

/** A resolver: given context + a need, returns data or null (→ unmet). */
export type Resolver = (
  ctx: StockContext,
  need: FrameworkDataNeed,
) => Promise<ResolvedData | null>

export interface Bundle {
  resolved: ResolvedData[]
  unmet: FrameworkDataNeed[]
}

/** The envelope returned to the UI. */
export interface AnalysisResult {
  ticker: string
  frameworkId: string
  frameworkName: string
  outputForm: FrameworkOutput['form']
  output: Record<string, unknown> // exactly spec.output.fields
  applicable: boolean
  unmetNeeds: Array<{ kind: string; description: string; required: boolean }>
  cached: boolean
  generatedAt: string
  note?: string // e.g. "missing: …" when not applicable
}

/** Outcome of probing one data need's resolver on demand (POST /api/resolve). */
export interface ResolveOutcome {
  kind: string
  description: string
  resolved: boolean // true only when the resolver returned data
  asOf: string | null
  provenance: string | null
  // distinguishes "no source exists" from "source returned nothing"
  reason?: 'no_resolver' | 'unavailable'
}

/** Compact framework descriptor for the picker list. */
export interface FrameworkListItem {
  id: string
  name: string
  summary: string
  analysisType: string
  requires: Array<{ kind: string; required: boolean }>
  output: FrameworkOutput
  wouldApply?: boolean // only set for the ?ticker= variant
  // Required data-need kinds that have no registered resolver. Only set for the
  // ?ticker= variant; empty when the framework would apply. Drives the picker's
  // "missing data types" hint.
  missingRequires?: string[]
}
