import type { FrameworkDataNeed } from '../../ingestion/types'
import type { ResolvedData, StockContext } from '../types'
import type { TimeRange } from '@/types/portfolio'
import { getStockBarsRaw, type StockBar } from '@/lib/alpaca'
import { httpGet } from './base'

// ---------------------------------------------------------------------------
// Resolvers. Stub resolvers return null (→ unmet need) until a provider is
// wired; they share a uniform signature with the real resolvers so registering
// a real implementation later is a one-line swap behind the same `kind`.
//
// `resolvePriceHistory`, `resolveVolume`, and `resolveImpliedVolatility` are
// backed by Alpaca's historical-bars API (the same `/v2/stocks/bars` the stock
// page chart uses) and pull over the chart's TimeRange timeline. They return
// null when Alpaca is unconfigured (mock mode / missing keys) so nothing is
// fabricated. `resolveFundamentals` remains a worked example of a configurable
// external HTTP adapter (reads base URL + key from env).
// ---------------------------------------------------------------------------

interface PriceBar {
  // shape is provider-specific; kept loose. A real wiring maps these.
  t?: string // ISO timestamp / date
  c?: number // close
}

interface PriceHistoryResponse {
  bars?: PriceBar[]
}

export interface PriceHistoryMetrics {
  latestClose: number | null
  changePct: number | null // total % change over the window
  high: number | null
  low: number | null
  bars: number
  asOf: string | null
}

/**
 * Deterministically reduce a price-bar series to a few computed metrics
 * (resolvers compute; Claude judges). Pure + exported so it's unit-testable
 * without a network call. Returns null when there are no usable closes.
 */
export function reducePriceHistory(resp: PriceHistoryResponse | null): PriceHistoryMetrics | null {
  const bars = (resp?.bars ?? []).filter(
    (b): b is Required<Pick<PriceBar, 'c'>> & PriceBar => typeof b.c === 'number',
  )
  if (bars.length === 0) return null

  const closes = bars.map(b => b.c as number)
  const first = closes[0]
  const latestClose = closes[closes.length - 1]
  const changePct = first !== 0 ? ((latestClose - first) / first) * 100 : null
  const asOf = bars[bars.length - 1].t ?? null

  return {
    latestClose,
    changePct: changePct != null ? Number(changePct.toFixed(2)) : null,
    high: Math.max(...closes),
    low: Math.min(...closes),
    bars: bars.length,
    asOf,
  }
}

// Default chart TimeRange the Alpaca-backed price resolvers pull over. Daily
// bars over a year is a sensible window for the price/volume metrics; both the
// price-history and volume resolvers honor PRICE_BARS_RANGE so they stay in sync.
function priceBarsRange(): TimeRange {
  return (process.env.PRICE_BARS_RANGE as TimeRange) || '1Y'
}

/**
 * Resolve price-history context from Alpaca historical bars over the same
 * TimeRange timeline the stock-page chart uses (default 1Y, overridable via
 * PRICE_BARS_RANGE). Reduces the close series to a few computed metrics
 * (resolvers compute; Claude judges). Returns null (→ unmet) when Alpaca is
 * unconfigured (mock mode / missing keys) or the series is empty.
 */
export async function resolvePriceHistory(
  ctx: StockContext,
  need: FrameworkDataNeed,
): Promise<ResolvedData | null> {
  const range = priceBarsRange()
  const bars = await getStockBarsRaw(ctx.ticker, range)
  const metrics = reducePriceHistory(bars ? { bars } : null)
  if (!metrics) return null

  return {
    kind: need.kind,
    description: need.description,
    value: { ...metrics, window: range },
    asOf: metrics.asOf,
    provenance: `Alpaca /v2/stocks/bars (${range} window, chart timeline)`,
  }
}

export interface VolumeMetrics {
  // Most recent bar's volume (shares).
  latestVolume: number
  // Average volume per bar over the window.
  avgVolume: number
  // Latest relative to average (e.g. 1.4 = 40% above average). null if avg is 0.
  relativeToAvg: number | null
  // Simple trend: average of the most recent third vs. the rest of the window.
  recentVsPriorRatio: number | null
  bars: number
  asOf: string | null
}

/**
 * Deterministically reduce a bar series to volume metrics. Pure + exported so
 * it's unit-testable without a network call. Returns null when no bar carries a
 * numeric volume.
 */
export function reduceVolume(bars: StockBar[] | null): VolumeMetrics | null {
  const withVol = (bars ?? []).filter(
    (b): b is StockBar & { v: number } => typeof b.v === 'number' && b.v >= 0,
  )
  if (withVol.length === 0) return null

  const vols = withVol.map(b => b.v)
  const total = vols.reduce((a, v) => a + v, 0)
  const avgVolume = total / vols.length
  const latestVolume = vols[vols.length - 1]

  // Recent third vs. the prior portion, as a coarse volume-trend signal.
  let recentVsPriorRatio: number | null = null
  if (vols.length >= 3) {
    const cut = Math.floor(vols.length / 3)
    const recent = vols.slice(vols.length - cut)
    const prior = vols.slice(0, vols.length - cut)
    const recentAvg = recent.reduce((a, v) => a + v, 0) / recent.length
    const priorAvg = prior.reduce((a, v) => a + v, 0) / prior.length
    recentVsPriorRatio = priorAvg > 0 ? Number((recentAvg / priorAvg).toFixed(3)) : null
  }

  return {
    latestVolume,
    avgVolume: Math.round(avgVolume),
    relativeToAvg: avgVolume > 0 ? Number((latestVolume / avgVolume).toFixed(3)) : null,
    recentVsPriorRatio,
    bars: withVol.length,
    asOf: withVol[withVol.length - 1].t ?? null,
  }
}

/**
 * Resolve volume context from Alpaca historical bars (the `v` field on each
 * bar), over the same chart TimeRange timeline as price history. Computes
 * average / latest / relative volume deterministically. Returns null (→ unmet)
 * when Alpaca is unconfigured or no bar carries volume.
 */
export async function resolveVolume(
  ctx: StockContext,
  need: FrameworkDataNeed,
): Promise<ResolvedData | null> {
  const range = priceBarsRange()
  const bars = await getStockBarsRaw(ctx.ticker, range)
  const metrics = reduceVolume(bars)
  if (!metrics) return null

  return {
    kind: need.kind,
    description: need.description,
    value: { ...metrics, window: range },
    asOf: metrics.asOf,
    provenance: `Alpaca /v2/stocks/bars (${range} window, chart timeline) → volume`,
  }
}

// Trading days per year, used to annualize a close-to-close volatility computed
// from daily bars. (Standard convention; weekly/intraday bars are still
// annualized off this — surfaced as an approximation in the metrics.)
const TRADING_DAYS_PER_YEAR = 252

export interface VolatilityMetrics {
  // Annualized realized volatility as a fraction (e.g. 0.27 = 27%).
  annualizedVol: number
  // Standard deviation of the per-bar log returns (un-annualized).
  dailyVol: number
  returns: number // number of log-return samples used
  latestClose: number
  asOf: string | null
}

/**
 * Deterministically reduce a close-series to annualized realized volatility:
 * the standard close-to-close estimator (stdev of log returns × sqrt(252)).
 * This is a historical-vol *proxy* for an "implied_volatility" need when only
 * price bars are available — labeled honestly in provenance, never as true IV.
 *
 * Pure + exported so it's unit-testable without a network call. Returns null
 * when there are fewer than two usable closes (no return sample).
 */
export function reduceRealizedVolatility(bars: StockBar[] | null): VolatilityMetrics | null {
  const closes = (bars ?? [])
    .filter((b): b is StockBar => typeof b.c === 'number' && b.c > 0)
    .map(b => ({ c: b.c, t: b.t }))
  if (closes.length < 2) return null

  // Close-to-close log returns.
  const logReturns: number[] = []
  for (let i = 1; i < closes.length; i++) {
    logReturns.push(Math.log(closes[i].c / closes[i - 1].c))
  }

  const mean = logReturns.reduce((a, r) => a + r, 0) / logReturns.length
  const variance =
    logReturns.reduce((a, r) => a + (r - mean) ** 2, 0) / logReturns.length
  const dailyVol = Math.sqrt(variance)
  const annualizedVol = dailyVol * Math.sqrt(TRADING_DAYS_PER_YEAR)

  const last = closes[closes.length - 1]
  return {
    annualizedVol: Number(annualizedVol.toFixed(4)),
    dailyVol: Number(dailyVol.toFixed(4)),
    returns: logReturns.length,
    latestClose: last.c,
    asOf: last.t ?? null,
  }
}

/**
 * Resolve volatility context from historical price bars. Fetches the close
 * series over the same TimeRange the stock-page chart uses (the chart's
 * timeframe/start mapping), defaulting to a 1Y daily window — the meaningful
 * span for annualized vol — overridable via IMPLIED_VOL_RANGE. Computes
 * annualized realized volatility deterministically (resolvers compute; Claude
 * judges) as a historical-vol proxy for the implied_volatility need.
 *
 * Returns null (→ unmet) when Alpaca isn't configured (mock mode / missing
 * keys) or the series is too short to estimate a return.
 */
export async function resolveImpliedVolatility(
  ctx: StockContext,
  need: FrameworkDataNeed,
): Promise<ResolvedData | null> {
  const range = (process.env.IMPLIED_VOL_RANGE as TimeRange) || '1Y'
  const bars = await getStockBarsRaw(ctx.ticker, range)
  const metrics = reduceRealizedVolatility(bars)
  if (!metrics) return null

  return {
    kind: need.kind,
    description: need.description,
    value: {
      annualizedVolPct: Number((metrics.annualizedVol * 100).toFixed(2)),
      annualizedVol: metrics.annualizedVol,
      dailyVol: metrics.dailyVol,
      sampleReturns: metrics.returns,
      latestClose: metrics.latestClose,
      window: range,
      // Make the proxy explicit so Claude doesn't read this as option-implied.
      basis: 'realized (close-to-close historical) volatility, annualized ×√252',
    },
    asOf: metrics.asOf,
    provenance: `Alpaca /v2/stocks/bars (${range} window, chart timeline) → realized volatility`,
  }
}

export async function resolveOptionsChain(): Promise<ResolvedData | null> {
  return null
}

export async function resolveSocialSentiment(): Promise<ResolvedData | null> {
  return null
}

export async function resolveNewsFlow(): Promise<ResolvedData | null> {
  return null
}

interface FundamentalsResponse {
  // shape is provider-specific; kept loose. A real wiring maps these.
  peRatio?: number
  marketCap?: number
  revenueGrowthYoY?: number
  grossMargin?: number
  asOf?: string
}

/**
 * Worked example: configurable HTTP fundamentals adapter. Deterministically
 * reduces the provider response to a few metrics (resolvers compute; Claude
 * judges). Returns null when the provider isn't configured or the call fails.
 */
export async function resolveFundamentals(
  ctx: StockContext,
  need: FrameworkDataNeed,
): Promise<ResolvedData | null> {
  const data = await httpGet<FundamentalsResponse>(
    { baseUrlEnv: 'FUNDAMENTALS_API_URL', apiKeyEnv: 'FUNDAMENTALS_API_KEY', authScheme: 'Bearer' },
    `/v1/fundamentals/${encodeURIComponent(ctx.ticker)}`,
  )
  if (!data) return null

  const metrics = {
    peRatio: data.peRatio ?? null,
    marketCap: data.marketCap ?? null,
    revenueGrowthYoY: data.revenueGrowthYoY ?? null,
    grossMargin: data.grossMargin ?? null,
  }
  // If the provider returned nothing usable, treat as unmet.
  if (Object.values(metrics).every(v => v == null)) return null

  return {
    kind: need.kind,
    description: need.description,
    value: metrics,
    asOf: data.asOf ?? null,
    provenance: 'FUNDAMENTALS_API_URL (configurable HTTP adapter)',
  }
}
