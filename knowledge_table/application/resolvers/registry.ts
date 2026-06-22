import type { FrameworkSpec, FrameworkDataNeed } from '../../ingestion/types'
import type { Resolver, StockContext, Bundle } from '../types'
import { resolveMacroIndicator } from './macroIndicator'
import {
  resolvePriceHistory,
  resolveVolume,
  resolveImpliedVolatility,
  resolveOptionsChain,
  resolveSocialSentiment,
  resolveNewsFlow,
  resolveFundamentals,
} from './stubs'

// kind -> resolver. `kind` is a free tag on data_needs; unknown kinds have no
// resolver and flow through as unmet. macro_indicator, price_history, volume,
// and implied_volatility are backed by real data (DB / Alpaca bars); the rest
// are stub adapters returning null until a provider is configured.
export const RESOLVERS: Record<string, Resolver> = {
  macro_indicator: resolveMacroIndicator,
  price_history: resolvePriceHistory,
  volume: resolveVolume,
  implied_volatility: resolveImpliedVolatility,
  options_chain: resolveOptionsChain,
  social_sentiment: resolveSocialSentiment,
  news_flow: resolveNewsFlow,
  fundamentals: resolveFundamentals,
}

// Test seam: register/override a resolver (e.g. mock macro_indicator).
export function registerResolver(kind: string, resolver: Resolver | null): void {
  if (resolver) RESOLVERS[kind] = resolver
  else delete RESOLVERS[kind]
}

/**
 * Resolve every declared data need. A need with no resolver, or whose resolver
 * returns null, becomes an unmet need — never a crash. Resolvers run in parallel.
 */
export async function assembleBundle(ctx: StockContext, spec: FrameworkSpec): Promise<Bundle> {
  const needs = spec.data_needs ?? []
  const settled = await Promise.all(
    needs.map(async (need: FrameworkDataNeed) => {
      const fn = RESOLVERS[need.kind]
      if (!fn) return { need, data: null }
      try {
        const data = await fn(ctx, need)
        return { need, data }
      } catch {
        // A resolver failure is an unmet need, not a pipeline crash.
        return { need, data: null }
      }
    }),
  )

  const resolved = []
  const unmet = []
  for (const { need, data } of settled) {
    if (data != null) resolved.push(data)
    else unmet.push(need)
  }
  return { resolved, unmet }
}

/** Cheap resolvability check for the ?ticker= picker annotation. */
export function hasResolverFor(kind: string): boolean {
  return kind in RESOLVERS
}
