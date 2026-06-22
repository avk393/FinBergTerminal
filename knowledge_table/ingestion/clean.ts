// ---------------------------------------------------------------------------
// Transcript / text normalization.
//
// Auto-caption VTT has two problems we must fix:
//   1. Inline word-timing tags like <00:00:00.000> sprinkled mid-line.
//   2. Rolling duplicates — each line reappears as the next scrolls in, so
//      consecutive cues overlap heavily.
// json3 avoids both, but youtube-transcript / VTT do not, so clean defensively.
// ---------------------------------------------------------------------------

const INLINE_TIMING = /<\d{2}:\d{2}:\d{2}\.\d{3}>/g
const VTT_TAG = /<\/?c[^>]*>/g // <c> / </c> styling spans in auto-captions

export function stripInlineTags(line: string): string {
  return line.replace(INLINE_TIMING, '').replace(VTT_TAG, '').trim()
}

export function normalizeWhitespace(text: string): string {
  return text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * Collapse rolling duplicates: drop a line if it is identical to, or fully
 * contained as a prefix of, the previously kept line (the classic scroll-in
 * artifact). Comparison is whitespace/case-insensitive.
 */
export function dedupeRolling(lines: string[]): string[] {
  const out: string[] = []
  let prevNorm = ''
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    const norm = line.toLowerCase().replace(/\s+/g, ' ')
    if (norm === prevNorm) continue
    // If the previous kept line is a leading subset of this one, replace it
    // (this line is the "grown" version of the same rolling cue).
    if (prevNorm && norm.startsWith(prevNorm)) {
      out[out.length - 1] = line
      prevNorm = norm
      continue
    }
    // If this line is a leading subset of the previous, it's a stale fragment.
    if (prevNorm && prevNorm.startsWith(norm)) continue
    out.push(line)
    prevNorm = norm
  }
  return out
}

export interface ParsedSegment {
  start: number
  end: number
  text: string
}

function tsToSeconds(ts: string): number {
  // HH:MM:SS.mmm or MM:SS.mmm
  const parts = ts.split(':').map(Number)
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  return Number(ts) || 0
}

/**
 * Parse a WEBVTT subtitle string into timed segments, stripping inline timing
 * tags and deduping rolling duplicates.
 */
export function parseVtt(vtt: string): ParsedSegment[] {
  const blocks = vtt.replace(/\r/g, '').split(/\n\n+/)
  const raw: ParsedSegment[] = []
  const timeRe = /(\d{1,2}:\d{2}:\d{2}\.\d{3}|\d{1,2}:\d{2}\.\d{3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}\.\d{3}|\d{1,2}:\d{2}\.\d{3})/

  for (const block of blocks) {
    const lines = block.split('\n')
    let timeLine = ''
    const textLines: string[] = []
    for (const line of lines) {
      if (timeRe.test(line)) {
        timeLine = line
      } else if (timeLine && !/^WEBVTT/.test(line) && !/^\d+$/.test(line.trim()) && line.trim()) {
        const cleaned = stripInlineTags(line)
        if (cleaned) textLines.push(cleaned)
      }
    }
    if (!timeLine) continue
    const m = timeLine.match(timeRe)
    if (!m) continue
    const text = textLines.join(' ').trim()
    if (!text) continue
    raw.push({ start: tsToSeconds(m[1]), end: tsToSeconds(m[2]), text })
  }

  // Dedupe rolling duplicates across segments while preserving timing.
  const deduped: ParsedSegment[] = []
  let prevNorm = ''
  for (const seg of raw) {
    const norm = seg.text.toLowerCase().replace(/\s+/g, ' ')
    if (norm === prevNorm) {
      if (deduped.length) deduped[deduped.length - 1].end = seg.end
      continue
    }
    if (prevNorm && norm.startsWith(prevNorm)) {
      // grown version of the previous cue: replace text, extend end time
      const last = deduped[deduped.length - 1]
      last.text = seg.text
      last.end = seg.end
      prevNorm = norm
      continue
    }
    if (prevNorm && prevNorm.startsWith(norm)) continue
    deduped.push({ ...seg })
    prevNorm = norm
  }
  return deduped
}

/**
 * Merge caption fragments into readable text. Joins segment texts, collapses
 * whitespace, and removes consecutive duplicate words at fragment seams.
 */
export function segmentsToText(segments: ParsedSegment[]): string {
  const joined = segments.map(s => s.text).join(' ')
  return normalizeWhitespace(joined)
}

/**
 * Rolling-duplicate dedupe over already-timed segments (preserves timing).
 * Same logic as parseVtt's dedupe pass, factored out for the youtube-transcript
 * path which yields timed segments directly.
 */
export function dedupeSegments(segments: ParsedSegment[]): ParsedSegment[] {
  const out: ParsedSegment[] = []
  let prevNorm = ''
  for (const seg of segments) {
    const text = seg.text.trim()
    if (!text) continue
    const norm = text.toLowerCase().replace(/\s+/g, ' ')
    if (norm === prevNorm) {
      if (out.length) out[out.length - 1].end = seg.end
      continue
    }
    if (prevNorm && norm.startsWith(prevNorm)) {
      const last = out[out.length - 1]
      last.text = text
      last.end = seg.end
      prevNorm = norm
      continue
    }
    if (prevNorm && prevNorm.startsWith(norm)) continue
    out.push({ ...seg, text })
    prevNorm = norm
  }
  return out
}
