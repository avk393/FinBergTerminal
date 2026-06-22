import { getClient } from '../../ingestion/engine'
import type { FrameworkDataNeed } from '../../ingestion/types'
import type { ResolvedData, StockContext } from '../types'

interface IndicatorReading {
  code: string
  name: string
  unit: string
  transform: string
  correlation: number
  window_days: number
  direction: number | null
  direction_as_of: string | null
  change_months: number | null
  latest_value: number | null
  latest_date: string | null
}

function topK(): number {
  return Number(process.env.MACRO_INDICATOR_TOP_K) || 6
}

// Pull a short, human-meaningful concept phrase out of the need to ILIKE against
// indicator name/code (e.g. "10-year treasury yield" -> matches on words).
function conceptTerms(need: FrameworkDataNeed): string[] {
  const text = `${need.description}`.toLowerCase()
  // crude keyword extraction: words >3 chars, drop common filler
  const stop = new Set([
    'the', 'and', 'for', 'with', 'data', 'need', 'level', 'value', 'recent',
    'current', 'history', 'indicator', 'macro', 'over', 'past', 'rate', 'rates',
  ])
  return Array.from(
    new Set(
      text
        .replace(/[^a-z0-9\s-]/g, ' ')
        .split(/\s+/)
        .filter(w => w.length > 3 && !stop.has(w)),
    ),
  ).slice(0, 5)
}

/**
 * Resolve macro-indicator context for the stock's industry. If the need names a
 * concept, match indicators by ILIKE on name/code; otherwise return the top-K
 * industry-correlated indicators as ambient macro context. Each reading carries
 * latest value, recent direction, and correlation — deterministic numbers for
 * Claude to interpret, not raw series.
 *
 * Returns null (→ unmet) if the industry has no correlated indicators.
 */
export async function resolveMacroIndicator(
  ctx: StockContext,
  need: FrameworkDataNeed,
): Promise<ResolvedData | null> {
  const db = await getClient()
  try {
    const terms = conceptTerms(need)
    const k = topK()

    // Base query: industry-correlated indicators + latest value + latest direction.
    // Optional concept filter via ILIKE on name/code when the need is specific.
    const conceptFilter = terms.length
      ? `AND (${terms.map((_, i) => `ind.name ILIKE $${i + 3} OR ind.code ILIKE $${i + 3}`).join(' OR ')})`
      : ''
    const params: Array<string | number> = [need.kind, ctx.industryId]
    for (const t of terms) params.push(`%${t}%`)
    params.push(k)
    const limitParam = `$${params.length}`

    const sql = `
      SELECT ind.code, ind.name, ind.unit, ind.transform,
             c.correlation, c.window_days,
             d.direction, d.as_of_date AS direction_as_of, d.change_months,
             o.value AS latest_value, o.observation_date AS latest_date
      FROM correlations c
      JOIN indicators ind ON ind.id = c.indicator_id
      LEFT JOIN LATERAL (
        SELECT direction, as_of_date, change_months
        FROM indicator_directions WHERE indicator_id = ind.id
        ORDER BY as_of_date DESC LIMIT 1
      ) d ON true
      LEFT JOIN LATERAL (
        SELECT value, observation_date
        FROM indicator_observations WHERE indicator_id = ind.id
        ORDER BY observation_date DESC LIMIT 1
      ) o ON true
      WHERE c.industry_id = $2 ${conceptFilter}
      ORDER BY abs(c.correlation) DESC
      LIMIT ${limitParam}`

    let { rows } = await db.query<IndicatorReading>(sql, params)

    // If a concept filter matched nothing, fall back to ambient top-K so the
    // method still gets macro context (rather than a spurious unmet need).
    if (rows.length === 0 && terms.length > 0) {
      const fallback = await db.query<IndicatorReading>(
        `SELECT ind.code, ind.name, ind.unit, ind.transform,
                c.correlation, c.window_days,
                d.direction, d.as_of_date AS direction_as_of, d.change_months,
                o.value AS latest_value, o.observation_date AS latest_date
         FROM correlations c
         JOIN indicators ind ON ind.id = c.indicator_id
         LEFT JOIN LATERAL (
           SELECT direction, as_of_date, change_months
           FROM indicator_directions WHERE indicator_id = ind.id
           ORDER BY as_of_date DESC LIMIT 1
         ) d ON true
         LEFT JOIN LATERAL (
           SELECT value, observation_date
           FROM indicator_observations WHERE indicator_id = ind.id
           ORDER BY observation_date DESC LIMIT 1
         ) o ON true
         WHERE c.industry_id = $1
         ORDER BY abs(c.correlation) DESC
         LIMIT $2`,
        [ctx.industryId, k],
      )
      rows = fallback.rows
    }

    if (rows.length === 0) return null // industry has no correlated indicators

    const readings = rows.map(r => ({
      code: r.code,
      name: r.name,
      unit: r.unit,
      transform: r.transform,
      correlation: r.correlation != null ? Number(r.correlation) : null,
      windowDays: r.window_days,
      // direction is a normalized score; surface raw sign as up/down/flat too
      direction: r.direction != null ? Number(r.direction) : null,
      directionLabel:
        r.direction == null ? 'unknown' : r.direction > 0 ? 'rising' : r.direction < 0 ? 'falling' : 'flat',
      directionAsOf: r.direction_as_of,
      changeMonths: r.change_months,
      latestValue: r.latest_value != null ? Number(r.latest_value) : null,
      latestDate: r.latest_date,
    }))

    // as_of = the most recent reading date across indicators (drives cache vintage)
    const asOf = readings
      .map(r => r.latestDate)
      .filter((d): d is string => !!d)
      .sort()
      .pop() ?? null

    return {
      kind: need.kind,
      description: need.description,
      value: {
        industry: { code: ctx.industryCode, name: ctx.industryName },
        matched: terms.length > 0,
        indicators: readings,
      },
      asOf,
      provenance: 'correlations + indicators + indicator_directions + indicator_observations',
    }
  } finally {
    db.release()
  }
}
