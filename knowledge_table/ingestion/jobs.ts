import type { PoolClient } from 'pg'
import { getClient } from './engine'
import type { JobStatus, PipelineStage, JobStatusResult } from './types'

// ---------------------------------------------------------------------------
// ingestion_jobs lifecycle helpers. Every write bumps updated_at.
// ---------------------------------------------------------------------------

export async function createJob(inputUrl: string | null): Promise<string> {
  const db = await getClient()
  try {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO ingestion_jobs (input_url, status) VALUES ($1, 'queued') RETURNING id`,
      [inputUrl],
    )
    return rows[0].id
  } finally {
    db.release()
  }
}

export async function setJobRunning(jobId: string, sourceId?: string): Promise<void> {
  await withClient(db =>
    db.query(
      `UPDATE ingestion_jobs
       SET status = 'running', source_id = COALESCE($2, source_id), updated_at = now()
       WHERE id = $1`,
      [jobId, sourceId ?? null],
    ),
  )
}

export async function setJobStage(
  jobId: string,
  stage: PipelineStage,
  sourceId?: string,
): Promise<void> {
  await withClient(db =>
    db.query(
      `UPDATE ingestion_jobs
       SET stage = $2, source_id = COALESCE($3, source_id), updated_at = now()
       WHERE id = $1`,
      [jobId, stage, sourceId ?? null],
    ),
  )
}

export async function setJobDone(
  jobId: string,
  counts: { chunks: number; frameworks: number },
): Promise<void> {
  await withClient(db =>
    db.query(
      `UPDATE ingestion_jobs
       SET status = 'done', counts = $2, updated_at = now()
       WHERE id = $1`,
      [jobId, JSON.stringify(counts)],
    ),
  )
}

export async function setJobFailed(
  jobId: string,
  stage: PipelineStage | null,
  error: string,
): Promise<void> {
  await withClient(db =>
    db.query(
      `UPDATE ingestion_jobs
       SET status = 'failed', stage = COALESCE($2, stage), error = $3, updated_at = now()
       WHERE id = $1`,
      [jobId, stage, error.slice(0, 2000)],
    ),
  )
}

export async function getJob(jobId: string): Promise<JobStatusResult | null> {
  const db = await getClient()
  try {
    const { rows } = await db.query<{
      status: JobStatus
      stage: PipelineStage | null
      counts: { chunks?: number; frameworks?: number }
      error: string | null
    }>(
      `SELECT status, stage, counts, error FROM ingestion_jobs WHERE id = $1`,
      [jobId],
    )
    if (!rows.length) return null
    const r = rows[0]
    return { jobId, status: r.status, stage: r.stage, counts: r.counts ?? {}, error: r.error }
  } finally {
    db.release()
  }
}

/** Return a completed job for the same normalized URL, if one exists. */
export async function findDoneJobForUrl(inputUrl: string): Promise<JobStatusResult | null> {
  const db = await getClient()
  try {
    const { rows } = await db.query<{
      id: string
      status: JobStatus
      stage: PipelineStage | null
      counts: { chunks?: number; frameworks?: number }
      error: string | null
    }>(
      `SELECT id, status, stage, counts, error FROM ingestion_jobs
       WHERE input_url = $1 AND status = 'done'
       ORDER BY updated_at DESC LIMIT 1`,
      [inputUrl],
    )
    if (!rows.length) return null
    const r = rows[0]
    return { jobId: r.id, status: r.status, stage: r.stage, counts: r.counts ?? {}, error: r.error }
  } finally {
    db.release()
  }
}

async function withClient<T>(fn: (db: PoolClient) => Promise<T>): Promise<T> {
  const db = await getClient()
  try {
    return await fn(db)
  } finally {
    db.release()
  }
}
