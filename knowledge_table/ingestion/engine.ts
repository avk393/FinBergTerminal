import { Pool, PoolClient } from 'pg'
import { YoutubeTranscript } from 'youtube-transcript'
import Anthropic from '@anthropic-ai/sdk'
import { readFileSync } from 'fs'
import { basename } from 'path'
import type {
  ChunkMetadata,
  IngestionResult,
  ThesisBelief,
  IndexedChunk,
  FrameworkSpec,
} from './types'
import type { ParsedSegment } from './clean'
import { normalizeWhitespace, stripInlineTags, dedupeSegments } from './clean'
import { chunkText as chunkTokens, chunkSegments, augmentForEmbedding, type Chunk } from './chunk'
import { embedTexts } from './embed'
import { getExtractor } from './extract'
import { storeFrameworks } from './store'

// ---------- DB connection ----------

let pool: Pool | null = null

function getPool(): Pool {
  if (!pool) {
    if (!process.env.NEON_DATABASE_URL) throw new Error('NEON_DATABASE_URL is not set')
    pool = new Pool({ connectionString: process.env.NEON_DATABASE_URL })
  }
  return pool
}

// Test seam: inject a fake client factory so the data layer can be exercised
// without a live database. Production leaves this null and uses the pool.
let clientFactory: (() => Promise<PoolClient>) | null = null
export function setClientFactory(fn: (() => Promise<PoolClient>) | null): void {
  clientFactory = fn
}

export async function getClient(): Promise<PoolClient> {
  if (clientFactory) return clientFactory()
  return getPool().connect()
}

// ---------- Internal helpers ----------

function toVectorString(embedding: number[]): string {
  return `[${embedding.join(',')}]`
}

/**
 * Embed chunks (augmented text) and persist them with raw content + metadata.
 * Returns IndexedChunks for the extraction step.
 */
async function embedAndStoreChunks(
  client: PoolClient,
  sourceId: string,
  title: string,
  chunks: Chunk[],
  baseMetadata: ChunkMetadata,
): Promise<IndexedChunk[]> {
  if (chunks.length === 0) return []
  const augmented = chunks.map(c => augmentForEmbedding(title, c))
  const embeddings = await embedTexts(augmented)

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i]
    const metadata = { ...baseMetadata, ...chunk.metadata, locator: chunk.locator }
    await client.query(
      `INSERT INTO knowledge_chunks (source_id, chunk_index, content, embedding, metadata)
       VALUES ($1, $2, $3, $4::vector, $5)`,
      [sourceId, chunk.index, chunk.content, toVectorString(embeddings[i]), JSON.stringify(metadata)],
    )
  }

  return chunks.map(c => ({ index: c.index, content: c.content, locator: c.locator }))
}

/**
 * Extract reusable, stock-agnostic frameworks from the indexed chunks and store
 * them for this source (delete-then-insert; safe to re-run). Returns the count.
 */
async function extractAndStoreFrameworks(
  client: PoolClient,
  sourceId: string,
  sourceType: string,
  title: string,
  indexed: IndexedChunk[],
): Promise<number> {
  const specs: FrameworkSpec[] = await getExtractor().extract(sourceType, title, indexed)
  return storeFrameworks(client, sourceId, specs)
}

// Build text-chunks (PDF/manual/academic) into our Chunk[] form.
function buildTextChunks(text: string): Chunk[] {
  return chunkTokens(normalizeWhitespace(text))
}

// ---------- ingestPdf ----------

export async function ingestPdf(
  filepath: string,
  metadata: Partial<ChunkMetadata>,
): Promise<IngestionResult> {
  const buffer = readFileSync(filepath)
  const { PDFParse } = await import('pdf-parse')
  const parser = new PDFParse({ data: buffer })
  const pdf = await parser.getText()
  const title = basename(filepath)
  const merged: ChunkMetadata = { tickers: [], sector: '', ...metadata }

  const chunks = buildTextChunks(pdf.text)

  const db = await getClient()
  try {
    await db.query('BEGIN')
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO knowledge_sources (title, source_type, url) VALUES ($1, 'pdf', $2) RETURNING id`,
      [title, filepath],
    )
    const sourceId = rows[0].id
    const indexed = await embedAndStoreChunks(db, sourceId, title, chunks, merged)
    const frameworkCount = await extractAndStoreFrameworks(db, sourceId, 'pdf', title, indexed)
    await db.query('COMMIT')
    return { sourceId, chunkCount: chunks.length, title, frameworkCount }
  } catch (err) {
    await db.query('ROLLBACK')
    throw err
  } finally {
    db.release()
  }
}

// ---------- ingestYoutube ----------

export async function ingestYoutube(
  url: string,
  metadata: Partial<ChunkMetadata>,
): Promise<IngestionResult> {
  const match = url.match(/(?:v=|\/shorts\/|youtu\.be\/)([^&?/]+)/)
  if (!match) throw new Error(`Could not extract video ID from URL: ${url}`)
  const videoId = match[1]

  let segments: ParsedSegment[]
  try {
    const raw = await YoutubeTranscript.fetchTranscript(videoId)
    // youtube-transcript returns {text, offset, duration} in seconds. Clean
    // inline tags / rolling duplicates and carry timing for citation.
    const timed = raw
      .map(s => ({
        start: s.offset,
        end: s.offset + s.duration,
        text: normalizeWhitespace(stripInlineTags(s.text)),
      }))
      .filter(s => s.text.length > 0)
    segments = dedupeSegments(timed)
    if (segments.length === 0) throw new Error('empty transcript')
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'unknown'
    throw new Error(`Transcript unavailable for video ${videoId}: ${reason}`)
  }

  let title = videoId
  try {
    const apiKey = process.env.YOUTUBE_API_KEY
    if (apiKey) {
      const res = await fetch(
        `https://www.googleapis.com/youtube/v3/videos?id=${videoId}&part=snippet&key=${apiKey}`,
      )
      const json = await res.json() as { items?: Array<{ snippet?: { title?: string } }> }
      title = json.items?.[0]?.snippet?.title ?? videoId
    }
  } catch {
    // fall back to videoId
  }

  const merged: ChunkMetadata = { tickers: [], sector: '', ...metadata }
  const chunks = chunkSegments(segments)

  const db = await getClient()
  try {
    await db.query('BEGIN')
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO knowledge_sources (title, source_type, url) VALUES ($1, 'youtube', $2) RETURNING id`,
      [title, url],
    )
    const sourceId = rows[0].id
    const indexed = await embedAndStoreChunks(db, sourceId, title, chunks, merged)
    const frameworkCount = await extractAndStoreFrameworks(db, sourceId, 'youtube', title, indexed)
    await db.query('COMMIT')
    return { sourceId, chunkCount: chunks.length, title, frameworkCount }
  } catch (err) {
    await db.query('ROLLBACK')
    throw err
  } finally {
    db.release()
  }
}

// ---------- ingestText ----------

export async function ingestText(
  text: string,
  title: string,
  metadata: Partial<ChunkMetadata>,
): Promise<IngestionResult> {
  const merged: ChunkMetadata = { tickers: [], sector: '', ...metadata }
  const chunks = buildTextChunks(text)

  const db = await getClient()
  try {
    await db.query('BEGIN')
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO knowledge_sources (title, source_type) VALUES ($1, 'manual') RETURNING id`,
      [title],
    )
    const sourceId = rows[0].id
    const indexed = await embedAndStoreChunks(db, sourceId, title, chunks, merged)
    const frameworkCount = await extractAndStoreFrameworks(db, sourceId, 'manual', title, indexed)
    await db.query('COMMIT')
    return { sourceId, chunkCount: chunks.length, title, frameworkCount }
  } catch (err) {
    await db.query('ROLLBACK')
    throw err
  } finally {
    db.release()
  }
}

// ---------- ingestThesis ----------

export async function ingestThesis(text: string): Promise<string[]> {
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })

  const system =
    'Extract investment thesis beliefs from the provided text. ' +
    'Return ONLY a JSON array with no preamble, markdown, or explanation. ' +
    'Each element must match exactly: ' +
    '[{"belief":"string","category":"string","signals":[{"field":"string","op":">|<|>=|<=|==|!=","value":number_or_string_or_boolean}]}]'

  async function callClaude(message: string): Promise<string> {
    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 4096,
      system,
      messages: [{ role: 'user', content: message }],
    })
    const block = response.content[0]
    if (block.type !== 'text') throw new Error('Unexpected non-text response from Claude')
    return block.text
  }

  let raw = await callClaude(text)

  let beliefs: ThesisBelief[]
  try {
    beliefs = JSON.parse(raw) as ThesisBelief[]
  } catch {
    raw = await callClaude(
      `Your previous response was not valid JSON. Return ONLY the corrected JSON array — no preamble, no markdown.\n\nPrevious response:\n${raw}\n\nOriginal text:\n${text}`,
    )
    try {
      beliefs = JSON.parse(raw) as ThesisBelief[]
    } catch {
      throw new Error(`Failed to parse thesis JSON after retry. Raw Claude response:\n${raw}`)
    }
  }

  const db = await getClient()
  try {
    await db.query('BEGIN')
    const ids: string[] = []
    for (const belief of beliefs) {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO thesis_beliefs (belief, category, signals) VALUES ($1, $2, $3) RETURNING id`,
        [belief.belief, belief.category, JSON.stringify(belief.signals)],
      )
      ids.push(rows[0].id)
    }
    await db.query('COMMIT')
    return ids
  } catch (err) {
    await db.query('ROLLBACK')
    throw err
  } finally {
    db.release()
  }
}

// ---------- purgeExpiredCache ----------

export async function purgeExpiredCache(): Promise<number> {
  const db = await getClient()
  try {
    const result = await db.query(`DELETE FROM analysis_cache WHERE expires_at < NOW()`)
    return result.rowCount ?? 0
  } finally {
    db.release()
  }
}
