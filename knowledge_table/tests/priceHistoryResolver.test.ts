import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reducePriceHistory } from '../application/resolvers/stubs'

test('reducePriceHistory computes metrics from a close series', () => {
  const m = reducePriceHistory({
    bars: [
      { t: '2026-06-01', c: 100 },
      { t: '2026-06-02', c: 110 },
      { t: '2026-06-03', c: 90 },
      { t: '2026-06-04', c: 120 },
    ],
  })
  assert.ok(m)
  assert.equal(m!.latestClose, 120)
  assert.equal(m!.high, 120)
  assert.equal(m!.low, 90)
  assert.equal(m!.bars, 4)
  assert.equal(m!.asOf, '2026-06-04')
  // total change first -> last: (120 - 100) / 100 = 20%
  assert.equal(m!.changePct, 20)
})

test('reducePriceHistory ignores bars without a numeric close', () => {
  const m = reducePriceHistory({
    bars: [
      { t: '2026-06-01', c: 50 },
      { t: '2026-06-02' }, // no close
      { t: '2026-06-03', c: 75 },
    ],
  })
  assert.ok(m)
  assert.equal(m!.bars, 2)
  assert.equal(m!.latestClose, 75)
  assert.equal(m!.asOf, '2026-06-03')
})

test('reducePriceHistory returns null for empty or missing series', () => {
  assert.equal(reducePriceHistory(null), null)
  assert.equal(reducePriceHistory({}), null)
  assert.equal(reducePriceHistory({ bars: [] }), null)
  assert.equal(reducePriceHistory({ bars: [{ t: '2026-06-01' }] }), null)
})

test('reducePriceHistory guards divide-by-zero on a zero first close', () => {
  const m = reducePriceHistory({
    bars: [
      { t: '2026-06-01', c: 0 },
      { t: '2026-06-02', c: 10 },
    ],
  })
  assert.ok(m)
  assert.equal(m!.changePct, null)
})
