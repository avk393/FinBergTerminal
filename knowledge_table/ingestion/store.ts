import type { PoolClient } from 'pg'
import type { FrameworkSpec } from './types'
import { getEmbedder } from './embed'

function toVectorString(embedding: number[]): string {
  return `[${embedding.join(',')}]`
}

/**
 * Persist frameworks for a source. Idempotent: deletes existing frameworks for
 * this source_id first so re-ingestion never duplicates. Embeds each spec's
 * summary (same embedder/space as chunks) and stores it.
 *
 * Runs inside the caller's transaction (pass the in-transaction client).
 */
export async function storeFrameworks(
  db: PoolClient,
  sourceId: string,
  specs: FrameworkSpec[],
): Promise<number> {
  await db.query(`DELETE FROM frameworks WHERE source_id = $1`, [sourceId])
  if (specs.length === 0) return 0

  const summaries = specs.map(s => s.summary)
  const embeddings = await getEmbedder().embedDocuments(summaries)

  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i]
    await db.query(
      `INSERT INTO frameworks (source_id, name, summary, analysis_type, spec, embedding)
       VALUES ($1, $2, $3, $4, $5, $6::vector)`,
      [
        sourceId,
        spec.name,
        spec.summary,
        spec.analysis_type,
        JSON.stringify(spec),
        toVectorString(embeddings[i]),
      ],
    )
  }
  return specs.length
}
