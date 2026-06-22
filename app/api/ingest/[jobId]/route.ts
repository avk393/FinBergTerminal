import { NextResponse } from 'next/server'
import { getJob } from '@/knowledge_table/ingestion/jobs'

export const dynamic = 'force-dynamic'

// GET /api/ingest/{job_id} -> { status, stage, counts, error }
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ jobId: string }> },
) {
  try {
    const { jobId } = await params
    const job = await getJob(jobId)
    if (!job) {
      return NextResponse.json({ error: 'job not found' }, { status: 404 })
    }
    return NextResponse.json({
      status: job.status,
      stage: job.stage,
      counts: job.counts,
      error: job.error,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
