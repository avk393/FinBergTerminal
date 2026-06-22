-- Knowledge ingestion engine: framework extraction layer
-- Idempotent. Safe to re-run.
--
-- Embeddings use Voyage AI `voyage-finance-2` (1024 dims). The pre-existing
-- knowledge_chunks.embedding column was vector(1536) (sized for OpenAI); it is
-- resized to vector(1024) below. This DROPS any existing chunk embeddings — they
-- were produced (if at all) by a now-removed OpenAI path and must be re-embedded.

-- ---------------------------------------------------------------------------
-- frameworks: reusable, stock-agnostic analytical methods extracted from sources
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "frameworks" (
  "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "source_id"     uuid REFERENCES knowledge_sources(id) ON DELETE CASCADE,
  "name"          text NOT NULL,
  "summary"       text NOT NULL,        -- this field is what gets embedded
  "analysis_type" text NOT NULL,        -- soft label, not constrained
  "spec"          jsonb NOT NULL,       -- full FrameworkSpec
  "embedding"     vector(1024),
  "active"        boolean NOT NULL DEFAULT true,
  "created_at"    timestamptz NOT NULL DEFAULT now()
);

-- If the frameworks table pre-existed (e.g. created at the OpenAI-era 1536 dim),
-- CREATE TABLE IF NOT EXISTS above is a no-op and leaves the wrong dimension.
-- Resize to 1024 the same way as knowledge_chunks below. Drops any existing
-- framework embeddings; they are re-derivable on next ingest.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'frameworks'
      AND column_name = 'embedding'
      AND udt_name = 'vector'
  ) THEN
    IF (
      SELECT a.atttypmod
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      WHERE c.relname = 'frameworks' AND a.attname = 'embedding'
    ) <> 1024 THEN
      DROP INDEX IF EXISTS frameworks_embedding_idx;
      ALTER TABLE frameworks DROP COLUMN embedding;
      ALTER TABLE frameworks ADD COLUMN embedding vector(1024);
    END IF;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS frameworks_embedding_idx
  ON frameworks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS frameworks_type_idx ON frameworks (analysis_type);
CREATE INDEX IF NOT EXISTS frameworks_source_idx ON frameworks (source_id);

-- ---------------------------------------------------------------------------
-- ingestion_jobs: async job tracking for the ingest pipeline
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "ingestion_jobs" (
  "id"         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "source_id"  uuid REFERENCES knowledge_sources(id) ON DELETE SET NULL,
  "input_url"  text,
  "status"     text NOT NULL DEFAULT 'queued',   -- queued | running | done | failed
  "stage"      text,                              -- last stage reached (for progress)
  "error"      text,
  "counts"     jsonb NOT NULL DEFAULT '{}',       -- {chunks: n, frameworks: n}
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ingestion_jobs_status_idx ON ingestion_jobs (status);
CREATE INDEX IF NOT EXISTS ingestion_jobs_url_idx ON ingestion_jobs (input_url);

-- ---------------------------------------------------------------------------
-- Resize chunk embeddings 1536 -> 1024 to match Voyage. pgvector cannot ALTER
-- the dimension of a populated column in place, so drop and re-add. Existing
-- embeddings (OpenAI-era, likely null) are discarded; chunks are re-embeddable.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'knowledge_chunks'
      AND column_name = 'embedding'
      AND udt_name = 'vector'
  ) THEN
    -- Only act if not already 1024. atttypmod stores the declared dimension.
    IF (
      SELECT a.atttypmod
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      WHERE c.relname = 'knowledge_chunks' AND a.attname = 'embedding'
    ) <> 1024 THEN
      DROP INDEX IF EXISTS knowledge_chunks_embedding_idx;
      ALTER TABLE knowledge_chunks DROP COLUMN embedding;
      ALTER TABLE knowledge_chunks ADD COLUMN embedding vector(1024);
    END IF;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS knowledge_chunks_embedding_idx
  ON knowledge_chunks USING hnsw (embedding vector_cosine_ops);

-- Full-text index so framework summaries + chunks remain searchable without a
-- vector query (mirrors the existing FTS-based retrieval path).
CREATE INDEX IF NOT EXISTS knowledge_chunks_content_fts_idx
  ON knowledge_chunks USING gin (to_tsvector('english', content));
