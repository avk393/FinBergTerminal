export type SourceType = 'pdf' | 'youtube' | 'thesis' | 'manual'

export interface ChunkMetadata {
  tickers: string[]
  sector: string
  [key: string]: unknown
}

export interface BeliefSignal {
  field: string
  op: '>' | '<' | '>=' | '<=' | '==' | '!='
  value: number | string | boolean
}

export interface ThesisBelief {
  belief: string
  category: string
  signals: BeliefSignal[]
}

export interface IngestionResult {
  sourceId: string
  chunkCount: number
  title: string
  frameworkCount?: number
}

// ---------- Frameworks ----------

export type AnalysisType =
  | 'volatility'
  | 'sentiment'
  | 'technical'
  | 'fundamental'
  | 'macro'
  | 'factor'
  | 'event_driven'
  | 'positioning'
  | 'valuation'
  | 'other'

export interface FrameworkDataNeed {
  kind: string // loose tag, e.g. price_history|options_chain|...|custom
  description: string
  lookback: string | null
  required: boolean
}

export interface FrameworkStep {
  step: string
  detail: string
}

export interface FrameworkInterpretation {
  condition: string
  implication: string
}

export interface FrameworkOutput {
  form: 'score' | 'classification' | 'verdict' | 'ranking' | 'narrative'
  fields: string[]
}

export interface FrameworkSpec {
  name: string
  summary: string // 1-2 sentences; embedded for semantic search
  analysis_type: AnalysisType
  objective: string
  data_needs: FrameworkDataNeed[]
  method: FrameworkStep[]
  interpretation: FrameworkInterpretation[]
  output: FrameworkOutput
  scope: string
  assumptions: string[]
  limitations: string[]
  evidence_chunks: number[]
}

// ---------- Jobs ----------

export type JobStatus = 'queued' | 'running' | 'done' | 'failed'

export type PipelineStage =
  | 'register_source'
  | 'acquire'
  | 'clean'
  | 'chunk'
  | 'embed_chunks'
  | 'extract_frameworks'
  | 'store_frameworks'

export interface JobStatusResult {
  jobId: string
  status: JobStatus
  stage: PipelineStage | null
  counts: { chunks?: number; frameworks?: number }
  error: string | null
}

// A chunk paired with its global index + locator, used during extraction so
// the model can cite evidence_chunks against the stored chunk_index.
export interface IndexedChunk {
  index: number
  content: string
  locator: string // timestamp range (video) or section (pdf)
}
