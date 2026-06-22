import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { assembleBundle, registerResolver } from '../application/resolvers/registry'
import type { StockContext } from '../application/types'
import type { FrameworkSpec } from '../ingestion/types'

const ctx: StockContext = {
  securityId: 1, ticker: 'NVDA', name: 'NVIDIA', exchange: 'NASDAQ',
  industryId: 42, industryCode: 'SEMI', industryName: 'Semiconductors',
}

function spec(dataNeeds: FrameworkSpec['data_needs']): FrameworkSpec {
  return {
    name: 'X', summary: 's', analysis_type: 'macro', objective: 'o',
    data_needs: dataNeeds, method: [{ step: 'a', detail: 'b' }],
    interpretation: [], output: { form: 'verdict', fields: ['verdict'] },
    scope: '', assumptions: [], limitations: [], evidence_chunks: [],
  }
}

afterEach(() => {
  // restore real macro resolver is unnecessary; tests register temporary kinds.
  registerResolver('test_present', null)
  registerResolver('test_absent', null)
})

test('assembleBundle splits resolved vs unmet; unknown kind -> unmet', async () => {
  registerResolver('test_present', async () => ({
    kind: 'test_present', description: 'd', value: { x: 1 }, asOf: '2026-06-01', provenance: 'p',
  }))
  const s = spec([
    { kind: 'test_present', description: 'present need', lookback: null, required: true },
    { kind: 'never_registered', description: 'unknown kind', lookback: null, required: false },
  ])
  const bundle = await assembleBundle(ctx, s)
  assert.equal(bundle.resolved.length, 1)
  assert.equal(bundle.resolved[0].kind, 'test_present')
  assert.equal(bundle.unmet.length, 1)
  assert.equal(bundle.unmet[0].kind, 'never_registered')
})

test('assembleBundle: a resolver returning null becomes unmet, not a crash', async () => {
  registerResolver('test_absent', async () => null)
  const s = spec([
    { kind: 'test_absent', description: 'returns null', lookback: null, required: true },
  ])
  const bundle = await assembleBundle(ctx, s)
  assert.equal(bundle.resolved.length, 0)
  assert.equal(bundle.unmet.length, 1)
})

test('assembleBundle: a throwing resolver becomes unmet, not a crash', async () => {
  registerResolver('test_present', async () => {
    throw new Error('provider exploded')
  })
  const s = spec([
    { kind: 'test_present', description: 'throws', lookback: null, required: false },
  ])
  const bundle = await assembleBundle(ctx, s)
  assert.equal(bundle.unmet.length, 1)
})
