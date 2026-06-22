import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reduceVolume } from '../application/resolvers/stubs'

test('reduceVolume computes latest, average, and relative volume', () => {
  const m = reduceVolume([
    { t: '2026-06-01', c: 10, v: 100 },
    { t: '2026-06-02', c: 10, v: 200 },
    { t: '2026-06-03', c: 10, v: 300 },
    { t: '2026-06-04', c: 10, v: 400 },
  ])
  assert.ok(m)
  assert.equal(m!.latestVolume, 400)
  assert.equal(m!.avgVolume, 250) // (100+200+300+400)/4
  assert.equal(m!.relativeToAvg, 1.6) // 400 / 250
  assert.equal(m!.bars, 4)
  assert.equal(m!.asOf, '2026-06-04')
})

test('reduceVolume computes recent-vs-prior trend ratio', () => {
  // 6 bars: recent third = last 2 (avg 450), prior = first 4 (avg 150) -> 3.0
  const m = reduceVolume([
    { t: '1', c: 10, v: 100 },
    { t: '2', c: 10, v: 100 },
    { t: '3', c: 10, v: 200 },
    { t: '4', c: 10, v: 200 },
    { t: '5', c: 10, v: 400 },
    { t: '6', c: 10, v: 500 },
  ])
  assert.ok(m)
  assert.equal(m!.recentVsPriorRatio, 3)
})

test('reduceVolume ignores bars without a numeric volume', () => {
  const m = reduceVolume([
    { t: '2026-06-01', c: 10, v: 100 },
    { t: '2026-06-02', c: 10 }, // no volume
    { t: '2026-06-03', c: 10, v: 300 },
  ])
  assert.ok(m)
  assert.equal(m!.bars, 2)
  assert.equal(m!.latestVolume, 300)
  assert.equal(m!.avgVolume, 200)
})

test('reduceVolume returns null when no bar carries volume', () => {
  assert.equal(reduceVolume(null), null)
  assert.equal(reduceVolume([]), null)
  assert.equal(reduceVolume([{ t: '2026-06-01', c: 10 }]), null)
})
