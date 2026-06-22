import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  chunkText,
  chunkSegments,
  approxTokens,
  splitSentences,
  augmentForEmbedding,
} from '../ingestion/chunk'
import type { ParsedSegment } from '../ingestion/clean'

function makeSentences(count: number, wordsEach: number): string {
  const sentences: string[] = []
  for (let i = 0; i < count; i++) {
    sentences.push(Array(wordsEach).fill(`w${i}`).join(' ') + '.')
  }
  return sentences.join(' ')
}

test('splitSentences keeps terminal punctuation and trims', () => {
  assert.deepEqual(splitSentences('One. Two! Three?'), ['One.', 'Two!', 'Three?'])
})

test('chunkText yields sequential global indices from 0', () => {
  const text = makeSentences(80, 15) // ~1200 words -> several ~600-token chunks
  const chunks = chunkText(text)
  assert.ok(chunks.length > 1)
  chunks.forEach((c, i) => assert.equal(c.index, i))
})

test('chunkText never splits mid-sentence', () => {
  const text = makeSentences(80, 15)
  const chunks = chunkText(text)
  for (const c of chunks) {
    // every chunk must end with sentence-terminal punctuation
    assert.match(c.content.trim(), /[.!?]$/)
  }
})

test('chunkText respects target/ceiling token budget', () => {
  const text = makeSentences(120, 20)
  const chunks = chunkText(text, { targetTokens: 600, maxTokens: 900, overlapTokens: 80 })
  for (const c of chunks) {
    assert.ok(approxTokens(c.content) <= 900, `chunk over ceiling: ${approxTokens(c.content)}`)
  }
})

test('chunkText merges a runt trailing chunk into the previous', () => {
  // long body that fills one chunk, then a tiny tail sentence
  const body = makeSentences(60, 15)
  const text = `${body} tail.`
  const chunks = chunkText(text, { targetTokens: 600, minTokens: 150, overlapTokens: 80 })
  // trailing chunk should not be a tiny runt below the floor
  const last = chunks[chunks.length - 1]
  assert.ok(approxTokens(last.content) >= 150 || chunks.length === 1)
})

test('augmentForEmbedding wraps content with title+locator but content stays raw', () => {
  const chunks = chunkText('Hello world. This is a test.')
  const aug = augmentForEmbedding('My Source', chunks[0])
  assert.ok(aug.startsWith('[My Source — '))
  assert.ok(aug.includes(chunks[0].content))
  // raw content has no bracket header
  assert.ok(!chunks[0].content.startsWith('['))
})

test('chunkSegments carries timestamp metadata and locator', () => {
  const segments: ParsedSegment[] = []
  for (let i = 0; i < 40; i++) {
    segments.push({
      start: i * 5,
      end: i * 5 + 5,
      text: Array(20).fill(`word${i}`).join(' ') + '.',
    })
  }
  const chunks = chunkSegments(segments, { targetTokens: 300, overlapTokens: 40 })
  assert.ok(chunks.length > 1)
  for (const c of chunks) {
    assert.equal(typeof c.metadata.t_start, 'number')
    assert.equal(typeof c.metadata.t_end, 'number')
    assert.match(c.locator, /\d+:\d{2}/) // mm:ss range
  }
  // global indices sequential
  chunks.forEach((c, i) => assert.equal(c.index, i))
})
