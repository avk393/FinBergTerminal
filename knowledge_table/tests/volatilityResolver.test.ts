import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reduceRealizedVolatility } from '../application/resolvers/stubs'

test('reduceRealizedVolatility annualizes close-to-close log-return stdev', () => {
  // Alternating +~10% / -~9.09% steps: 100 -> 110 -> 100 -> 110 -> 100.
  const m = reduceRealizedVolatility([
    { t: '2026-06-01', c: 100 },
    { t: '2026-06-02', c: 110 },
    { t: '2026-06-03', c: 100 },
    { t: '2026-06-04', c: 110 },
    { t: '2026-06-05', c: 100 },
  ])
  assert.ok(m)
  assert.equal(m!.returns, 4)
  assert.equal(m!.latestClose, 100)
  assert.equal(m!.asOf, '2026-06-05')
  // log returns are ±ln(1.1); their mean is 0, so dailyVol = ln(1.1) ≈ 0.09531
  // annualized = 0.09531 * sqrt(252) ≈ 1.5131
  assert.ok(Math.abs(m!.dailyVol - 0.0953) < 1e-3)
  assert.ok(Math.abs(m!.annualizedVol - 1.5131) < 1e-3)
})

test('reduceRealizedVolatility reports zero vol for a flat series', () => {
  const m = reduceRealizedVolatility([
    { t: '2026-06-01', c: 50 },
    { t: '2026-06-02', c: 50 },
    { t: '2026-06-03', c: 50 },
  ])
  assert.ok(m)
  assert.equal(m!.returns, 2)
  assert.equal(m!.dailyVol, 0)
  assert.equal(m!.annualizedVol, 0)
})

test('reduceRealizedVolatility ignores non-positive / non-numeric closes', () => {
  const m = reduceRealizedVolatility([
    { t: '2026-06-01', c: 100 },
    { t: '2026-06-02', c: 0 }, // dropped (would break the log ratio)
    { t: '2026-06-03', c: 121 },
    // @ts-expect-error exercising a malformed bar from a loose provider shape
    { t: '2026-06-04', c: null },
  ])
  assert.ok(m)
  // Only 100 and 121 survive -> one return: ln(1.21) ≈ 0.19062
  assert.equal(m!.returns, 1)
  assert.equal(m!.latestClose, 121)
})

test('reduceRealizedVolatility returns null without at least two usable closes', () => {
  assert.equal(reduceRealizedVolatility(null), null)
  assert.equal(reduceRealizedVolatility([]), null)
  assert.equal(reduceRealizedVolatility([{ t: '2026-06-01', c: 100 }]), null)
})
