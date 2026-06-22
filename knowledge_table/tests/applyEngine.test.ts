import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { setClientFactory } from '../ingestion/engine'
import { applyFramework, setApplier, ApplyError } from '../application/engine'
import { registerResolver } from '../application/resolvers/registry'
import { makeFakeClient, type QueryCall } from './fakeDb'
import type { FrameworkSpec } from '../ingestion/types'

const FW_ID = '11111111-1111-1111-1111-111111111111'

function spec(overrides: Partial<FrameworkSpec> = {}): FrameworkSpec {
  return {
    name: 'Macro Read', summary: 's', analysis_type: 'macro', objective: 'o',
    data_needs: [
      { kind: 'macro_indicator', description: 'macro ctx', lookback: null, required: true },
    ],
    method: [{ step: 'a', detail: 'b' }],
    interpretation: [],
    output: { form: 'verdict', fields: ['verdict', 'rationale'] },
    scope: '', assumptions: [], limitations: [], evidence_chunks: [],
    ...overrides,
  }
}

// Stateful fake DB: serves framework + securities/industries joins, an in-memory
// analysis_cache, and records audit inserts.
function makeEnv(opts: { fwSpec?: FrameworkSpec; cacheSeed?: unknown } = {}) {
  const cache = new Map<string, { response: unknown; expires: number }>()
  const audits: QueryCall[] = []
  const fwSpec = opts.fwSpec ?? spec()

  const { client, calls } = makeFakeClient((sql, params) => {
    if (sql.includes('FROM frameworks WHERE id')) {
      return { rows: [{ id: FW_ID, name: fwSpec.name, analysis_type: fwSpec.analysis_type, active: true, spec: fwSpec }] }
    }
    if (sql.includes('FROM securities s')) {
      return {
        rows: [{
          id: '1', ticker: 'NVDA', name: 'NVIDIA', exchange: 'NASDAQ',
          industry_id: '42', industry_code: 'SEMI', industry_name: 'Semiconductors',
        }],
      }
    }
    if (sql.includes('SELECT response FROM analysis_cache')) {
      const [, key] = params as [string, string]
      const hit = cache.get(key)
      if (hit && hit.expires > Date.now()) return { rows: [{ response: hit.response }] }
      return { rows: [] }
    }
    if (sql.includes('INSERT INTO analysis_cache')) {
      const [, key, response] = params as [string, string, string]
      cache.set(key, { response: JSON.parse(response), expires: Date.now() + 3_600_000 })
      return { rows: [] }
    }
    if (sql.includes('INSERT INTO framework_applications')) {
      audits.push({ sql, params })
      return { rows: [] }
    }
    return null
  })

  if (opts.cacheSeed) {
    // seed handled lazily via cache map if needed
  }
  setClientFactory(async () => client)
  return { cache, audits, calls }
}

afterEach(() => {
  setClientFactory(null)
  setApplier(null)
  // restore real macro resolver
  registerResolver('macro_indicator', null)
})

// helper: register a macro resolver that always resolves (so required need is met)
function resolverPresent(asOf = '2026-06-15') {
  registerResolver('macro_indicator', async () => ({
    kind: 'macro_indicator', description: 'macro ctx', value: { indicators: [] },
    asOf, provenance: 'test',
  }))
}

test('happy path: output keys validated, cache + audit written', async () => {
  const { audits, cache } = makeEnv()
  resolverPresent()
  let calls = 0
  setApplier(async () => {
    calls++
    return JSON.stringify({ verdict: 'bullish', rationale: 'rates falling helps semis' })
  })

  const result = await applyFramework('NVDA', FW_ID)
  assert.equal(result.applicable, true)
  assert.deepEqual(Object.keys(result.output).sort(), ['rationale', 'verdict'])
  assert.equal(result.output.verdict, 'bullish')
  assert.equal(calls, 1)
  assert.equal(audits.length, 1, 'one audit row written')
  assert.equal(cache.size, 1, 'cached')
})

test('cache hit returns without calling the model', async () => {
  makeEnv()
  resolverPresent()
  let calls = 0
  setApplier(async () => {
    calls++
    return JSON.stringify({ verdict: 'bullish', rationale: 'r' })
  })

  await applyFramework('NVDA', FW_ID) // populates cache (1 call)
  const second = await applyFramework('NVDA', FW_ID) // should hit cache
  assert.equal(calls, 1, 'model called only once')
  assert.equal(second.cached, true)
})

test('force=true recomputes even on cache hit', async () => {
  makeEnv()
  resolverPresent()
  let calls = 0
  setApplier(async () => {
    calls++
    return JSON.stringify({ verdict: 'bullish', rationale: 'r' })
  })
  await applyFramework('NVDA', FW_ID)
  await applyFramework('NVDA', FW_ID, true) // force bypasses cache
  assert.equal(calls, 2)
})

test('required need unmet -> applicable=false, no model call, audit written', async () => {
  const { audits } = makeEnv()
  registerResolver('macro_indicator', async () => null) // required need unmet
  let calls = 0
  setApplier(async () => {
    calls++
    return '{}'
  })

  const result = await applyFramework('NVDA', FW_ID)
  assert.equal(result.applicable, false)
  assert.equal(calls, 0, 'Claude not called')
  assert.match(result.note ?? '', /missing: macro_indicator/)
  assert.equal(audits.length, 1, 'not-applicable read still audited')
})

test('optional unmet need proceeds with caveat', async () => {
  const s = spec({
    data_needs: [
      { kind: 'macro_indicator', description: 'macro', lookback: null, required: true },
      { kind: 'options_chain', description: 'iv', lookback: null, required: false },
    ],
  })
  makeEnv({ fwSpec: s })
  resolverPresent()
  // options_chain has a stub resolver that returns null -> optional unmet
  setApplier(async () => JSON.stringify({ verdict: 'neutral', rationale: 'limited' }))

  const result = await applyFramework('NVDA', FW_ID)
  assert.equal(result.applicable, true)
  assert.ok(result.unmetNeeds.some((n) => n.kind === 'options_chain'))
  assert.match(result.note ?? '', /optional unmet/)
})

test('unknown framework -> 404 ApplyError', async () => {
  makeFakeClientFor404()
  await assert.rejects(
    () => applyFramework('NVDA', FW_ID),
    (e) => e instanceof ApplyError && e.status === 404,
  )
})

test('output not matching spec.output.fields -> retry then 502', async () => {
  makeEnv()
  resolverPresent()
  // always returns the wrong keys
  setApplier(async () => JSON.stringify({ wrong_key: 'x' }))
  await assert.rejects(
    () => applyFramework('NVDA', FW_ID),
    (e) => e instanceof ApplyError && e.status === 502,
  )
})

function makeFakeClientFor404() {
  const { client } = makeFakeClient((sql) => {
    if (sql.includes('FROM frameworks WHERE id')) return { rows: [] } // not found
    return null
  })
  setClientFactory(async () => client)
}
