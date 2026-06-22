import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeFramework,
  parseFrameworksResponse,
  mergeDuplicateFrameworks,
} from '../ingestion/frameworks'
import type { FrameworkSpec } from '../ingestion/types'

function baseSpec(overrides: Partial<FrameworkSpec> = {}): FrameworkSpec {
  return {
    name: 'Vol Cone',
    summary: 'Compares realized vs implied volatility across horizons.',
    analysis_type: 'volatility',
    objective: 'judge whether options are rich or cheap',
    data_needs: [],
    method: [{ step: 'compute', detail: 'compute realized vol' }],
    interpretation: [],
    output: { form: 'score', fields: ['richness'] },
    scope: 'liquid optionable equities',
    assumptions: [],
    limitations: [],
    evidence_chunks: [],
    ...overrides,
  }
}

test('normalizeFramework drops specs lacking name/summary/method', () => {
  assert.equal(normalizeFramework({ name: 'x', summary: 'y' }), null)
  assert.equal(normalizeFramework({ summary: 'y', method: [{ detail: 'z' }] }), null)
  assert.ok(normalizeFramework(baseSpec()) !== null)
})

test('normalizeFramework coerces unknown analysis_type to other and dedupes evidence', () => {
  const spec = normalizeFramework({
    name: 'X',
    summary: 'S',
    analysis_type: 'astrology',
    method: [{ step: 'a', detail: 'b' }],
    evidence_chunks: [3, 1, 3, 0],
  })
  assert.ok(spec)
  assert.equal(spec!.analysis_type, 'other')
  assert.deepEqual(spec!.evidence_chunks, [0, 1, 3])
})

test('parseFrameworksResponse strips code fences and reads frameworks array', () => {
  const raw = '```json\n{"frameworks":[' + JSON.stringify(baseSpec()) + ']}\n```'
  const specs = parseFrameworksResponse(raw)
  assert.equal(specs.length, 1)
  assert.equal(specs[0].name, 'Vol Cone')
})

test('mergeDuplicateFrameworks unions evidence_chunks and method for same objective', () => {
  const a = baseSpec({
    evidence_chunks: [0, 1],
    method: [{ step: 'compute', detail: 'compute realized vol' }],
  })
  const b = baseSpec({
    name: 'Volatility Cone (dup)',
    summary: 'A longer, more complete summary of the same volatility method here.',
    evidence_chunks: [1, 2, 9],
    method: [{ step: 'compare', detail: 'compare to implied' }],
  })
  const merged = mergeDuplicateFrameworks([a, b])
  assert.equal(merged.length, 1)
  assert.deepEqual(merged[0].evidence_chunks, [0, 1, 2, 9])
  assert.equal(merged[0].method.length, 2)
  // keeps the longer summary
  assert.ok(merged[0].summary.length > a.summary.length)
})
