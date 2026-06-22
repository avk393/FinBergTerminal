import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ClaudeExtractor, groupIntoUnits } from '../ingestion/extract'
import type { IndexedChunk, FrameworkSpec } from '../ingestion/types'

function spec(overrides: Partial<FrameworkSpec> = {}): FrameworkSpec {
  return {
    name: 'Vol Cone',
    summary: 'Realized vs implied volatility comparison.',
    analysis_type: 'volatility',
    objective: 'judge option richness',
    data_needs: [],
    method: [{ step: 'compute', detail: 'realized vol' }],
    interpretation: [],
    output: { form: 'score', fields: [] },
    scope: 'equities',
    assumptions: [],
    limitations: [],
    evidence_chunks: [],
    ...overrides,
  }
}

// Minimal fake matching the Anthropic client surface the extractor uses.
function fakeAnthropic(responder: (user: string) => string) {
  const calls: string[] = []
  const client = {
    messages: {
      create: async ({ messages }: { messages: { content: string }[] }) => {
        const user = messages[messages.length - 1].content
        calls.push(user)
        return { content: [{ type: 'text', text: responder(user) }] }
      },
    },
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { extractor: new ClaudeExtractor(client as any), calls }
}

function chunks(n: number, tokensEach = 50): IndexedChunk[] {
  const out: IndexedChunk[] = []
  for (let i = 0; i < n; i++) {
    out.push({
      index: i,
      content: Array(Math.round(tokensEach * 0.75)).fill(`word${i}`).join(' '),
      locator: `0:${String(i).padStart(2, '0')}`,
    })
  }
  return out
}

test('single-pass returns valid FrameworkSpecs', async () => {
  const { extractor, calls } = fakeAnthropic(() =>
    JSON.stringify({ frameworks: [spec({ evidence_chunks: [0, 1] })] }),
  )
  const result = await extractor.extract('youtube', 'Title', chunks(3))
  assert.equal(result.length, 1)
  assert.equal(result[0].name, 'Vol Cone')
  assert.deepEqual(result[0].evidence_chunks, [0, 1])
  assert.equal(calls.length, 1) // single pass, one LLM call
})

test('retry nudges once on invalid JSON then parses', async () => {
  let first = true
  const { extractor, calls } = fakeAnthropic(() => {
    if (first) {
      first = false
      return 'sure! here you go: not json'
    }
    return JSON.stringify({ frameworks: [spec()] })
  })
  const result = await extractor.extract('pdf', 'T', chunks(2))
  assert.equal(result.length, 1)
  assert.equal(calls.length, 2) // original + retry
})

test('groupIntoUnits creates overlapping contiguous units', () => {
  const units = groupIntoUnits(chunks(20, 1000), 3000) // ~3 chunks/unit
  assert.ok(units.length > 1)
  // neighbors share one chunk (overlap)
  for (let i = 1; i < units.length; i++) {
    const prevLast = units[i - 1][units[i - 1].length - 1].index
    const curFirst = units[i][0].index
    assert.equal(prevLast, curFirst)
  }
})

test('map-reduce merges duplicate partials and unions evidence_chunks', async () => {
  // Force map-reduce by exceeding the single-pass threshold.
  process.env.EXTRACTION_SINGLE_PASS_MAX_TOKENS = '500'
  const { extractor } = fakeAnthropic(user => {
    // Reduce calls include the literal "Consolidate" instruction.
    if (user.startsWith('Consolidate')) {
      // emulate the model consolidating: parse partials, union evidence
      const parsed = JSON.parse(user.slice(user.indexOf('{'))) as { frameworks: FrameworkSpec[] }
      const ev = Array.from(new Set(parsed.frameworks.flatMap(f => f.evidence_chunks))).sort(
        (a, b) => a - b,
      )
      return JSON.stringify({ frameworks: [spec({ evidence_chunks: ev })] })
    }
    // Map calls: each unit emits the same framework with a local evidence chunk.
    const idxMatch = user.match(/\[#(\d+)\]/)
    const idx = idxMatch ? Number(idxMatch[1]) : 0
    return JSON.stringify({ frameworks: [spec({ evidence_chunks: [idx] })] })
  })

  // ~12 chunks x 800 tokens = ~9600 tokens > 6000-token map unit -> multiple units.
  const result = await extractor.extract('youtube', 'Long', chunks(12, 800))
  delete process.env.EXTRACTION_SINGLE_PASS_MAX_TOKENS

  assert.equal(result.length, 1, 'duplicates merged into one framework')
  // evidence chunks unioned across units, sorted, deduped
  assert.ok(result[0].evidence_chunks.length > 1)
  const ev = result[0].evidence_chunks
  assert.deepEqual(ev, [...ev].sort((a, b) => a - b))
  assert.equal(new Set(ev).size, ev.length)
})
