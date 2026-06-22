import type { PoolClient } from 'pg'

export interface QueryCall {
  sql: string
  params: unknown[]
}

type Handler = (sql: string, params: unknown[]) => { rows: unknown[]; rowCount?: number } | null

/**
 * A fake PoolClient for tests. `handler` inspects each query (by SQL substring)
 * and returns rows, or null to fall through to an empty result. Records all
 * calls for assertions. release() is a no-op.
 */
export function makeFakeClient(handler: Handler): {
  client: PoolClient
  calls: QueryCall[]
} {
  const calls: QueryCall[] = []
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params })
      const res = handler(sql, params)
      return res ?? { rows: [], rowCount: 0 }
    },
    release: () => {},
  } as unknown as PoolClient
  return { client, calls }
}
