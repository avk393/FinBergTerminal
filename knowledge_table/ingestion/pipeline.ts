import type { ChunkMetadata, IngestionResult, PipelineStage } from './types'
import { ingestYoutube, ingestText, ingestPdf } from './engine'
import { setJobRunning, setJobStage, setJobDone, setJobFailed } from './jobs'

// ---------------------------------------------------------------------------
// Async pipeline runner. The heavy ingest functions in engine.ts already run
// the full chain (acquire → clean → chunk → embed+store → extract → store)
// inside one transaction; this wrapper drives job status around them so the
// API can return a job_id immediately and the client can poll.
//
// Stage granularity here is coarse (the engine does the inner stages in one
// transaction for atomicity). We still record the high-level stage reached so a
// failure surfaces where it happened.
// ---------------------------------------------------------------------------

export type IngestKind = 'youtube' | 'academic' | 'manual' | 'pdf'

export interface IngestInput {
  kind: IngestKind
  url?: string
  text?: string
  title?: string
  filepath?: string
  metadata?: Partial<ChunkMetadata>
}

/**
 * Run a full ingestion as a tracked job. Resolves when the job row reaches a
 * terminal state. Designed to be invoked WITHOUT awaiting from the API route
 * (fire-and-forget) so the request can return the job_id immediately.
 */
export async function runIngestionJob(jobId: string, input: IngestInput): Promise<void> {
  const log = (msg: string) => console.log(`[ingest job=${jobId}] ${msg}`)
  let stage: PipelineStage = 'register_source'
  try {
    await setJobRunning(jobId)
    log(`started kind=${input.kind}`)

    // The engine performs acquire→clean→chunk→embed→extract internally. We mark
    // the stage as we hand off; on throw the recorded stage points at the phase.
    stage = 'acquire'
    await setJobStage(jobId, stage)

    let result: IngestionResult
    const metadata = input.metadata ?? {}

    switch (input.kind) {
      case 'youtube':
        if (!input.url) throw new Error('url is required for youtube ingestion')
        result = await ingestYoutube(input.url, metadata)
        break
      case 'academic':
      case 'manual':
        if (!input.text) throw new Error('text is required')
        result = await ingestText(input.text, input.title || 'Untitled', metadata)
        break
      case 'pdf':
        if (!input.filepath) throw new Error('filepath is required for pdf ingestion')
        result = await ingestPdf(input.filepath, metadata)
        break
      default:
        throw new Error(`unknown ingest kind: ${input.kind}`)
    }

    await setJobStage(jobId, 'store_frameworks', result.sourceId)
    await setJobDone(jobId, {
      chunks: result.chunkCount,
      frameworks: result.frameworkCount ?? 0,
    })
    log(`done source=${result.sourceId} chunks=${result.chunkCount} frameworks=${result.frameworkCount ?? 0}`)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await setJobFailed(jobId, stage, message)
    log(`failed at ${stage}: ${message}`)
  }
}
