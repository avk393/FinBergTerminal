-- Framework application layer: audit/history of framework runs against tickers.
-- Idempotent. The build spec said this table "already exists"; it is not in the
-- schema export, so we create-if-not-exists to be safe either way.

CREATE TABLE IF NOT EXISTS "framework_applications" (
  "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "ticker"        text NOT NULL,
  "framework_id"  uuid NOT NULL REFERENCES frameworks(id) ON DELETE CASCADE,
  "result"        jsonb NOT NULL,          -- the structured output returned to the UI
  "data_snapshot" jsonb NOT NULL,          -- resolved bundle + unmet needs used
  "model"         text,
  "created_at"    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS framework_applications_ticker_idx
  ON framework_applications (ticker);
CREATE INDEX IF NOT EXISTS framework_applications_fw_idx
  ON framework_applications (framework_id);
