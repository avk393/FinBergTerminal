import { NextRequest, NextResponse } from 'next/server'
import { createJob, findDoneJobForUrl } from '@/knowledge_table/ingestion/jobs'
import { runIngestionJob } from '@/knowledge_table/ingestion/pipeline'

export const dynamic = 'force-dynamic'
export const maxDuration = 300 // allow the background pipeline to run

function normalizeYoutubeUrl(url: string): string {
  const match = url.match(/(?:v=|\/shorts\/|youtu\.be\/)([^&?/]+)/)
  return match ? `https://www.youtube.com/watch?v=${match[1]}` : url.trim()
}

// POST /api/ingest/youtube { url }  -> { job_id }
// Returns immediately; the pipeline runs in the background. Poll GET /api/ingest/{job_id}.
export async function POST(req: NextRequest) {
  try {
    const { url } = (await req.json()) as { url?: string }
    if (!url?.trim()) {
      return NextResponse.json({ error: 'url is required' }, { status: 400 })
    }
    const normalized = normalizeYoutubeUrl(url)

    // Idempotency: return an existing completed job for this URL unless disabled.
    if (process.env.INGEST_DEDUPE !== 'false') {
      const existing = await findDoneJobForUrl(normalized)
      if (existing) {
        return NextResponse.json({ job_id: existing.jobId, reused: true })
      }
    }

    const jobId = await createJob(normalized)
    // Fire-and-forget; do NOT await. Errors are recorded on the job row.
    void runIngestionJob(jobId, { kind: 'youtube', url: normalized })

    return NextResponse.json({ job_id: jobId })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
