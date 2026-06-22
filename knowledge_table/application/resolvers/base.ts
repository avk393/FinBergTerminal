// Resolver protocol + shared types live in ../types. This module re-exports the
// resolver-facing pieces so resolver files have one import surface, and provides
// the generic configurable HTTP adapter used to wire external providers.

export type { Resolver, ResolvedData, StockContext, Bundle } from '../types'

export interface HttpAdapterConfig {
  baseUrlEnv: string // env var holding the provider base URL
  apiKeyEnv?: string // env var holding the provider API key (optional)
  authHeader?: string // header name for the key, default 'Authorization'
  authScheme?: string // e.g. 'Bearer', default none (raw key)
}

/**
 * One worked example of a configurable external adapter. Reads base URL + key
 * from env; returns null if the provider isn't configured (→ unmet need) so the
 * pipeline never fabricates data. Adding the other providers is mechanical: give
 * a resolver this config + a path/params builder + a deterministic reducer that
 * turns the raw response into computed metrics for Claude.
 */
export async function httpGet<T = unknown>(
  cfg: HttpAdapterConfig,
  path: string,
  params: Record<string, string> = {},
): Promise<T | null> {
  const baseUrl = process.env[cfg.baseUrlEnv]
  if (!baseUrl) return null // provider not configured -> unmet
  const apiKey = cfg.apiKeyEnv ? process.env[cfg.apiKeyEnv] : undefined
  if (cfg.apiKeyEnv && !apiKey) return null

  const url = new URL(path, baseUrl)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)

  const headers: Record<string, string> = { accept: 'application/json' }
  if (apiKey) {
    const headerName = cfg.authHeader ?? 'Authorization'
    headers[headerName] = cfg.authScheme ? `${cfg.authScheme} ${apiKey}` : apiKey
  }

  try {
    const res = await fetch(url.toString(), { headers })
    if (!res.ok) return null
    return (await res.json()) as T
  } catch {
    return null // network/parse failure -> unmet, never crash the bundle
  }
}
