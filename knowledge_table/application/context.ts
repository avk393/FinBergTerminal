import type { PoolClient } from 'pg'
import { getClient } from '../ingestion/engine'
import type { StockContext } from './types'

/**
 * Resolve a ticker to its stock identity (name, exchange, industry). Returns
 * null if the ticker isn't an active security — callers surface a 404.
 *
 * Accepts an optional in-transaction client so it can run inside the apply
 * engine's flow; otherwise checks out its own connection.
 */
export async function buildStockContext(
  ticker: string,
  client?: PoolClient,
): Promise<StockContext | null> {
  const db = client ?? (await getClient())
  try {
    const { rows } = await db.query<{
      id: string
      ticker: string
      name: string
      exchange: string
      industry_id: string
      industry_code: string
      industry_name: string
    }>(
      `SELECT s.id, s.ticker, s.name, s.exchange, s.industry_id,
              i.code AS industry_code, i.name AS industry_name
       FROM securities s
       JOIN industries i ON i.id = s.industry_id
       WHERE s.ticker = $1 AND s.is_active`,
      [ticker.toUpperCase()],
    )
    if (!rows.length) return null
    const r = rows[0]
    return {
      securityId: Number(r.id),
      ticker: r.ticker,
      name: r.name,
      exchange: r.exchange,
      industryId: Number(r.industry_id),
      industryCode: r.industry_code,
      industryName: r.industry_name,
    }
  } finally {
    if (!client) db.release()
  }
}
