import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { setClientFactory } from '../ingestion/engine'
import { resolveMacroIndicator } from '../application/resolvers/macroIndicator'
import { makeFakeClient } from './fakeDb'
import type { StockContext } from '../application/types'
import type { FrameworkDataNeed } from '../ingestion/types'

const ctx: StockContext = {
  securityId: 1,
  ticker: 'NVDA',
  name: 'NVIDIA',
  exchange: 'NASDAQ',
  industryId: 42,
  industryCode: 'SEMI',
  industryName: 'Semiconductors',
}

const need: FrameworkDataNeed = {
  kind: 'macro_indicator',
  description: 'ambient macro indicators for the industry',
  lookback: null,
  required: true,
}

// Two indicator rows; the resolver query already ORDER BYs abs(correlation) DESC,
// so the fake returns them in that order to mirror the DB.
const rows = [
  {
    code: 'DGS10', name: '10-Year Treasury', unit: 'percent', transform: 'level',
    correlation: -0.72, window_days: 365,
    direction: -1, direction_as_of: '2026-06-01', change_months: 3,
    latest_value: 4.25, latest_date: '2026-06-15',
  },
  {
    code: 'PMI', name: 'Manufacturing PMI', unit: 'index', transform: 'level',
    correlation: 0.55, window_days: 365,
    direction: 1, direction_as_of: '2026-06-01', change_months: 3,
    latest_value: 51.2, latest_date: '2026-06-10',
  },
]

afterEach(() => setClientFactory(null))

test('macro_indicator resolves industry readings with correlation + direction', async () => {
  const { client, calls } = makeFakeClient((sql) => {
    if (sql.includes('FROM correlations')) return { rows }
    return null
  })
  setClientFactory(async () => client)

  const data = await resolveMacroIndicator(ctx, need)
  assert.ok(data)
  assert.equal(data!.kind, 'macro_indicator')
  assert.equal(data!.provenance.includes('correlations'), true)
  // as_of is the most recent reading date across indicators
  assert.equal(data!.asOf, '2026-06-15')

  const value = data!.value as { indicators: Array<Record<string, unknown>>; industry: { code: string } }
  assert.equal(value.industry.code, 'SEMI')
  assert.equal(value.indicators.length, 2)
  // top-K ordering preserved (abs corr desc): DGS10 (0.72) before PMI (0.55)
  assert.equal(value.indicators[0].code, 'DGS10')
  assert.equal(value.indicators[1].code, 'PMI')
  // direction label derived from sign
  assert.equal(value.indicators[0].directionLabel, 'falling')
  assert.equal(value.indicators[1].directionLabel, 'rising')
  // the query was parameterized by industryId
  const corrCall = calls.find((c) => c.sql.includes('FROM correlations'))
  assert.ok(corrCall!.params.includes(42))
})

test('macro_indicator returns null when industry has no correlated indicators', async () => {
  const { client } = makeFakeClient(() => ({ rows: [] }))
  setClientFactory(async () => client)
  const data = await resolveMacroIndicator(ctx, need)
  assert.equal(data, null)
})
