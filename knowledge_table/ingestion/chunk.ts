import type { ParsedSegment } from './clean'

// ---------------------------------------------------------------------------
// Token-aware chunking.
//
// We approximate tokens (~0.75 tokens/word, the GPT/Claude BPE rule of thumb)
// rather than pull in tiktoken — good enough for ~600-token targeting and keeps
// the dependency surface small. Chunks never split mid-sentence.
// ---------------------------------------------------------------------------

export interface Chunk {
  index: number // global, sequential from 0
  content: string // raw text persisted to knowledge_chunks.content
  locator: string // timestamp range (video) or section (pdf/text)
  metadata: Record<string, unknown>
}

export interface ChunkOptions {
  targetTokens?: number // ~600
  overlapTokens?: number // ~80
  minTokens?: number // soft floor — merge runt trailing chunks
  maxTokens?: number // ceiling
}

const DEFAULTS: Required<ChunkOptions> = {
  targetTokens: Number(process.env.CHUNK_TARGET_TOKENS) || 600,
  overlapTokens: Number(process.env.CHUNK_OVERLAP_TOKENS) || 80,
  minTokens: 150,
  maxTokens: 900,
}

export function approxTokens(text: string): number {
  const words = text.split(/\s+/).filter(Boolean).length
  return Math.ceil(words / 0.75)
}

// Split into sentences, keeping terminal punctuation. Falls back to the whole
// string if no sentence boundary is found.
export function splitSentences(text: string): string[] {
  const matches = text.match(/[^.!?\n]+(?:[.!?]+|\n+|$)/g)
  if (!matches) return text.trim() ? [text.trim()] : []
  return matches.map(s => s.trim()).filter(Boolean)
}

interface RawChunk {
  content: string
  tStart?: number
  tEnd?: number
}

function mergeRunts(chunks: RawChunk[], minTokens: number): RawChunk[] {
  if (chunks.length <= 1) return chunks
  const last = chunks[chunks.length - 1]
  if (approxTokens(last.content) < minTokens) {
    const prev = chunks[chunks.length - 2]
    prev.content = `${prev.content} ${last.content}`.trim()
    if (last.tEnd !== undefined) prev.tEnd = last.tEnd
    chunks.pop()
  }
  return chunks
}

/**
 * Chunk plain text (PDF / academic / manual). Locator is "p.<n>"-style section
 * index since we don't have page info from text; here we use a running chunk
 * section label.
 */
export function chunkText(text: string, opts: ChunkOptions = {}): Chunk[] {
  const o = { ...DEFAULTS, ...opts }
  const sentences = splitSentences(text)
  const raw: RawChunk[] = []
  let buf: string[] = []
  let bufTokens = 0

  const flush = () => {
    if (buf.length === 0) return
    raw.push({ content: buf.join(' ').trim() })
    // carry overlap: keep trailing sentences worth ~overlapTokens
    const overlap: string[] = []
    let oTokens = 0
    for (let i = buf.length - 1; i >= 0 && oTokens < o.overlapTokens; i--) {
      overlap.unshift(buf[i])
      oTokens += approxTokens(buf[i])
    }
    buf = overlap
    bufTokens = oTokens
  }

  for (const sentence of sentences) {
    const t = approxTokens(sentence)
    // A single oversized sentence: emit on its own (can't split mid-sentence).
    if (t > o.maxTokens && buf.length === 0) {
      raw.push({ content: sentence })
      continue
    }
    if (bufTokens + t > o.targetTokens && bufTokens >= o.minTokens) {
      flush()
    }
    buf.push(sentence)
    bufTokens += t
    if (bufTokens >= o.maxTokens) flush()
  }
  if (buf.length) raw.push({ content: buf.join(' ').trim() })

  const merged = mergeRunts(raw, o.minTokens)
  return merged.map((c, index) => ({
    index,
    content: c.content,
    locator: `section ${index + 1}`,
    metadata: {},
  }))
}

/**
 * Chunk timed transcript segments. Accumulates ~targetTokens of speech then
 * cuts at the next sentence end, carrying {t_start, t_end} into metadata and a
 * timestamp range into the locator for citation back to the video.
 */
export function chunkSegments(segments: ParsedSegment[], opts: ChunkOptions = {}): Chunk[] {
  const o = { ...DEFAULTS, ...opts }
  if (segments.length === 0) return []

  const raw: RawChunk[] = []
  let buf: ParsedSegment[] = []
  let bufTokens = 0

  const flush = () => {
    if (buf.length === 0) return
    const content = buf.map(s => s.text).join(' ').trim()
    raw.push({ content, tStart: buf[0].start, tEnd: buf[buf.length - 1].end })
    const overlap: ParsedSegment[] = []
    let oTokens = 0
    for (let i = buf.length - 1; i >= 0 && oTokens < o.overlapTokens; i--) {
      overlap.unshift(buf[i])
      oTokens += approxTokens(buf[i].text)
    }
    buf = overlap
    bufTokens = oTokens
  }

  for (const seg of segments) {
    const t = approxTokens(seg.text)
    buf.push(seg)
    bufTokens += t
    // Cut once we exceed target AND we're at a sentence boundary (or hit ceiling).
    const endsSentence = /[.!?]["')\]]?$/.test(seg.text.trim())
    if ((bufTokens >= o.targetTokens && endsSentence) || bufTokens >= o.maxTokens) {
      flush()
    }
  }
  if (buf.length) {
    const content = buf.map(s => s.text).join(' ').trim()
    raw.push({ content, tStart: buf[0].start, tEnd: buf[buf.length - 1].end })
  }

  const merged = mergeRunts(raw, o.minTokens)
  return merged.map((c, index) => ({
    index,
    content: c.content,
    locator:
      c.tStart !== undefined
        ? `${fmtTime(c.tStart)}–${fmtTime(c.tEnd ?? c.tStart)}`
        : `section ${index + 1}`,
    metadata: c.tStart !== undefined ? { t_start: c.tStart, t_end: c.tEnd } : {},
  }))
}

function fmtTime(seconds: number): string {
  const s = Math.floor(seconds % 60)
  const m = Math.floor((seconds / 60) % 60)
  const h = Math.floor(seconds / 3600)
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

/**
 * Build the augmented string that gets embedded (raw content is persisted
 * separately). Format: "[<title> — <locator>]\n<content>".
 */
export function augmentForEmbedding(title: string, chunk: Chunk): string {
  return `[${title} — ${chunk.locator}]\n${chunk.content}`
}
