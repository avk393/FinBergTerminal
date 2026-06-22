import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  stripInlineTags,
  dedupeRolling,
  dedupeSegments,
  parseVtt,
  normalizeWhitespace,
} from '../ingestion/clean'

test('stripInlineTags removes inline word-timing tags and <c> spans', () => {
  const line = 'the<00:00:01.200> market<00:00:01.800> is <c>volatile</c>'
  assert.equal(stripInlineTags(line), 'the market is volatile')
})

test('dedupeRolling collapses scroll-in rolling duplicates', () => {
  const lines = [
    'the market is',
    'the market is volatile',
    'the market is volatile',
    'the market is volatile today',
    'something new entirely',
  ]
  assert.deepEqual(dedupeRolling(lines), [
    'the market is volatile today',
    'something new entirely',
  ])
})

test('parseVtt produces clean, deduped, punctuated, timed segments', () => {
  const vtt = `WEBVTT

00:00:00.000 --> 00:00:02.000
the market is

00:00:02.000 --> 00:00:04.000
the<00:00:02.500> market is volatile.

00:00:04.000 --> 00:00:06.000
the market is volatile.

00:00:06.000 --> 00:00:08.000
Investors are cautious today.`

  const segs = parseVtt(vtt)
  // rolling "the market is" -> grows into "the market is volatile.", then a new line
  assert.equal(segs.length, 2)
  assert.equal(segs[0].text, 'the market is volatile.')
  assert.equal(segs[0].start, 0)
  assert.equal(segs[0].end, 6) // end extended through the grown + duplicate cues
  assert.equal(segs[1].text, 'Investors are cautious today.')
  // no inline timing tags survive
  assert.ok(!segs.some(s => /<\d{2}:/.test(s.text)))
})

test('dedupeSegments preserves timing while collapsing duplicates', () => {
  const segs = dedupeSegments([
    { start: 0, end: 1, text: 'alpha beta' },
    { start: 1, end: 2, text: 'alpha beta gamma' },
    { start: 2, end: 3, text: 'alpha beta gamma' },
    { start: 3, end: 4, text: 'delta' },
  ])
  assert.deepEqual(segs, [
    { start: 0, end: 3, text: 'alpha beta gamma' },
    { start: 3, end: 4, text: 'delta' },
  ])
})

test('normalizeWhitespace collapses runs and trims', () => {
  assert.equal(normalizeWhitespace('a   b\t\tc\n\n\n\nd'), 'a b c\n\nd')
})
