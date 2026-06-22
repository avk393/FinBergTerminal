import type { PoolClient } from 'pg'
import { getClient } from '../ingestion/engine'
import type { FrameworkSpec } from '../ingestion/types'
import type { FrameworkListItem } from './types'
import { hasResolverFor } from './resolvers/registry'
import { buildStockContext } from './context'

export interface LoadedFramework {
  id: string
  name: string
  analysisType: string
  active: boolean
  spec: FrameworkSpec
}

/** Load a single active framework by id. Returns null if missing or inactive. */
export async function loadFramework(
  id: string,
  client?: PoolClient,
): Promise<LoadedFramework | null> {
  const db = client ?? (await getClient())
  try {
    const { rows } = await db.query<{
      id: string
      name: string
      analysis_type: string
      active: boolean
      spec: FrameworkSpec
    }>(
      `SELECT id, name, analysis_type, active, spec FROM frameworks WHERE id = $1`,
      [id],
    )
    if (!rows.length || !rows[0].active) return null
    const r = rows[0]
    return { id: r.id, name: r.name, analysisType: r.analysis_type, active: r.active, spec: r.spec }
  } finally {
    if (!client) db.release()
  }
}

/** Load the full spec for a detail view (active only). */
export async function loadFrameworkSpec(id: string): Promise<FrameworkSpec | null> {
  const fw = await loadFramework(id)
  return fw?.spec ?? null
}

/**
 * List active frameworks for the picker. Returns compact metadata: requires
 * (the data-need kinds + required flags) and output shape, so the UI can show
 * what each framework does and needs.
 */
export async function listFrameworks(
  analysisType?: string,
  ticker?: string,
): Promise<FrameworkListItem[]> {
  const db = await getClient()
  try {
    const params: string[] = []
    let where = 'WHERE active = true'
    if (analysisType) {
      params.push(analysisType)
      where += ` AND analysis_type = $1`
    }
    const { rows } = await db.query<{
      id: string
      name: string
      summary: string
      analysis_type: string
      spec: FrameworkSpec
    }>(
      `SELECT id, name, summary, analysis_type, spec FROM frameworks ${where}
       ORDER BY analysis_type, name`,
      params,
    )
    const items: FrameworkListItem[] = rows.map(r => ({
      id: r.id,
      name: r.name,
      summary: r.summary,
      analysisType: r.analysis_type,
      requires: (r.spec.data_needs ?? []).map(n => ({ kind: n.kind, required: n.required })),
      output: r.spec.output,
    }))

    // Optional ?ticker= annotation: cheap resolvability check — a framework
    // "would apply" if every REQUIRED need has a registered resolver. We don't
    // run the resolvers here (that's the expensive part); we only check the
    // registry. An unknown ticker leaves wouldApply undefined.
    if (ticker) {
      const ctx = await buildStockContext(ticker, db)
      if (ctx) {
        for (const item of items) {
          // The distinct required kinds with no registered resolver — what the
          // picker shows as "missing data types". Dedupe so a framework that
          // declares the same kind twice doesn't repeat it.
          const missing = item.requires
            .filter(r => r.required && !hasResolverFor(r.kind))
            .map(r => r.kind)
            .filter((kind, i, arr) => arr.indexOf(kind) === i)
          item.missingRequires = missing
          item.wouldApply = missing.length === 0
        }
      }
    }
    return items
  } finally {
    db.release()
  }
}
