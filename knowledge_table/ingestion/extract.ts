import Anthropic from '@anthropic-ai/sdk'
import type { FrameworkSpec, IndexedChunk } from './types'
import { approxTokens } from './chunk'
import {
  parseFrameworksResponse,
  mergeDuplicateFrameworks,
} from './frameworks'
import {
  EXTRACTION_SYSTEM,
  REDUCE_SYSTEM,
  JSON_RETRY_NUDGE,
  buildExtractionUser,
  buildReduceUser,
} from './prompts'

// ---------------------------------------------------------------------------
// Extractor interface — swappable LLM backend. Default impl is Claude (Sonnet).
// ---------------------------------------------------------------------------

export interface Extractor {
  extract(
    sourceType: string,
    sourceTitle: string,
    chunks: IndexedChunk[],
  ): Promise<FrameworkSpec[]>
}

// Read env at call time so config / loaded .env take effect.
const extractionModel = () => process.env.EXTRACTION_MODEL || 'claude-sonnet-4-6'
const singlePassMaxTokens = () =>
  Number(process.env.EXTRACTION_SINGLE_PASS_MAX_TOKENS) || 80_000
const MAP_UNIT_TOKENS = 6_000 // contiguous chunk group size for map-reduce
const REDUCE_BATCH = 20 // max partial frameworks per reduce call

function renderChunks(chunks: IndexedChunk[]): string {
  return chunks.map(c => `[#${c.index}] (${c.locator})\n${c.content}`).join('\n\n')
}

function totalTokens(chunks: IndexedChunk[]): number {
  return chunks.reduce((sum, c) => sum + approxTokens(c.content), 0)
}

/** Group contiguous chunks into ~MAP_UNIT_TOKENS units with one chunk overlap. */
export function groupIntoUnits(chunks: IndexedChunk[], unitTokens = MAP_UNIT_TOKENS): IndexedChunk[][] {
  const units: IndexedChunk[][] = []
  let cur: IndexedChunk[] = []
  let curTokens = 0
  for (const chunk of chunks) {
    cur.push(chunk)
    curTokens += approxTokens(chunk.content)
    if (curTokens >= unitTokens) {
      units.push(cur)
      // one chunk of overlap between neighbors
      cur = [chunk]
      curTokens = approxTokens(chunk.content)
    }
  }
  if (cur.length && (units.length === 0 || cur.length > 1)) units.push(cur)
  return units
}

export class ClaudeExtractor implements Extractor {
  private client: Anthropic

  constructor(client?: Anthropic) {
    this.client =
      client ?? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  }

  private async call(system: string, user: string): Promise<string> {
    const res = await this.client.messages.create({
      model: extractionModel(),
      max_tokens: 8192,
      temperature: 0.1,
      system,
      messages: [{ role: 'user', content: user }],
    })
    const block = res.content[0]
    if (!block || block.type !== 'text') {
      throw new Error('Unexpected non-text response from Claude')
    }
    return block.text
  }

  // Call + parse, retrying once with a JSON nudge on parse failure.
  private async callForFrameworks(system: string, user: string): Promise<FrameworkSpec[]> {
    let raw = await this.call(system, user)
    try {
      return parseFrameworksResponse(raw)
    } catch {
      raw = await this.call(system, `${JSON_RETRY_NUDGE}\n\nPrevious response:\n${raw}`)
      return parseFrameworksResponse(raw) // let a second failure throw
    }
  }

  async extract(
    sourceType: string,
    sourceTitle: string,
    chunks: IndexedChunk[],
  ): Promise<FrameworkSpec[]> {
    if (chunks.length === 0) return []

    if (totalTokens(chunks) <= singlePassMaxTokens()) {
      const user = buildExtractionUser(sourceType, sourceTitle, renderChunks(chunks))
      const specs = await this.callForFrameworks(EXTRACTION_SYSTEM, user)
      return mergeDuplicateFrameworks(specs)
    }

    return this.mapReduce(sourceType, sourceTitle, chunks)
  }

  private async mapReduce(
    sourceType: string,
    sourceTitle: string,
    chunks: IndexedChunk[],
  ): Promise<FrameworkSpec[]> {
    const units = groupIntoUnits(chunks)

    // Map: extract per unit, in parallel. Retry a single failed unit once.
    const partialLists = await Promise.all(
      units.map(async unit => {
        const user = buildExtractionUser(sourceType, sourceTitle, renderChunks(unit))
        try {
          return await this.callForFrameworks(EXTRACTION_SYSTEM, user)
        } catch {
          return this.callForFrameworks(EXTRACTION_SYSTEM, user)
        }
      }),
    )
    let partials = partialLists.flat()
    if (partials.length === 0) return []

    // Reduce: consolidate. Reduce hierarchically if too many partials.
    while (partials.length > REDUCE_BATCH) {
      const batches: FrameworkSpec[][] = []
      for (let i = 0; i < partials.length; i += REDUCE_BATCH) {
        batches.push(partials.slice(i, i + REDUCE_BATCH))
      }
      const reduced = await Promise.all(batches.map(b => this.reduceBatch(b)))
      const next = reduced.flat()
      // Guard against a reduce that fails to shrink, to avoid an infinite loop.
      if (next.length >= partials.length) {
        partials = mergeDuplicateFrameworks(next)
        break
      }
      partials = next
    }

    const final = await this.reduceBatch(partials)
    return mergeDuplicateFrameworks(final)
  }

  private async reduceBatch(partials: FrameworkSpec[]): Promise<FrameworkSpec[]> {
    if (partials.length <= 1) return mergeDuplicateFrameworks(partials)
    const user = buildReduceUser(JSON.stringify({ frameworks: partials }))
    try {
      const reduced = await this.callForFrameworks(REDUCE_SYSTEM, user)
      // Fall back to deterministic merge if the model returned nothing usable.
      return reduced.length > 0 ? reduced : mergeDuplicateFrameworks(partials)
    } catch {
      return mergeDuplicateFrameworks(partials)
    }
  }
}

let singleton: Extractor | null = null

export function getExtractor(): Extractor {
  if (!singleton) singleton = new ClaudeExtractor()
  return singleton
}

// Test seam.
export function setExtractor(e: Extractor | null): void {
  singleton = e
}
