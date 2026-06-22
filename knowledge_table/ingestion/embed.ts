import { VoyageAIClient } from 'voyageai'

// ---------------------------------------------------------------------------
// Embedder interface — keep the provider swappable. The same embedder embeds
// both knowledge chunks and framework summaries (one vector space).
//
// Provider: Voyage AI `voyage-finance-2` (1024 dims, finance-tuned). No OpenAI.
// ---------------------------------------------------------------------------

export const EMBEDDING_DIMENSIONS = 1024

export interface Embedder {
  readonly model: string
  readonly dimensions: number
  /** Embed documents to be stored/retrieved (input_type=document). */
  embedDocuments(texts: string[]): Promise<number[][]>
  /** Embed a search query (input_type=query). */
  embedQuery(text: string): Promise<number[]>
}

const VOYAGE_BATCH_LIMIT = 128 // Voyage caps a single embed request at 128 inputs

class VoyageEmbedder implements Embedder {
  readonly model: string
  readonly dimensions = EMBEDDING_DIMENSIONS
  private client: VoyageAIClient

  constructor(apiKey: string, model = process.env.EMBEDDING_MODEL || 'voyage-finance-2') {
    this.model = model
    this.client = new VoyageAIClient({ apiKey })
  }

  private async embed(texts: string[], inputType: 'document' | 'query'): Promise<number[][]> {
    if (texts.length === 0) return []
    const out: number[][] = []
    for (let i = 0; i < texts.length; i += VOYAGE_BATCH_LIMIT) {
      const batch = texts.slice(i, i + VOYAGE_BATCH_LIMIT)
      const res = await this.client.embed({ input: batch, model: this.model, inputType })
      const data = (res.data ?? [])
        .slice()
        .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      for (const item of data) {
        if (!item.embedding) throw new Error('Voyage returned an item without an embedding')
        out.push(item.embedding)
      }
      if (out.length !== Math.min(i + batch.length, texts.length)) {
        throw new Error(`Voyage embedding count mismatch (got ${out.length})`)
      }
    }
    return out
  }

  embedDocuments(texts: string[]): Promise<number[][]> {
    return this.embed(texts, 'document')
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vec] = await this.embed([text], 'query')
    return vec
  }
}

let singleton: Embedder | null = null

export function getEmbedder(): Embedder {
  if (!singleton) {
    const apiKey = process.env.VOYAGE_API_KEY
    if (!apiKey) throw new Error('VOYAGE_API_KEY is not set')
    singleton = new VoyageEmbedder(apiKey)
  }
  return singleton
}

// Test seam: inject a fake embedder.
export function setEmbedder(e: Embedder | null): void {
  singleton = e
}

// Backwards-compatible helper used by the existing ingest paths. Embeds the
// given texts as documents with the default embedder.
export async function embedTexts(texts: string[]): Promise<number[][]> {
  return getEmbedder().embedDocuments(texts)
}
