import { readFileSync, readdirSync } from 'fs'
import { resolve, join } from 'path'
import { Client } from 'pg'

// Minimal .env loader (same approach as scripts/ingest.ts) so this runs
// standalone via `npx tsx`, outside the Next.js runtime.
function loadEnv(): void {
  for (const file of ['.env.local', '.env']) {
    try {
      const content = readFileSync(resolve(process.cwd(), file), 'utf-8')
      for (const line of content.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#')) continue
        const eqIdx = trimmed.indexOf('=')
        if (eqIdx < 0) continue
        const key = trimmed.slice(0, eqIdx).trim()
        let value = trimmed.slice(eqIdx + 1).trim()
        if (
          (value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))
        ) {
          value = value.slice(1, -1)
        }
        if (key && process.env[key] === undefined) process.env[key] = value
      }
    } catch {
      // file not found — continue
    }
  }
}

loadEnv()

async function main(): Promise<void> {
  const url = process.env.NEON_DATABASE_URL
  if (!url) throw new Error('NEON_DATABASE_URL is not set')

  const migrationsDir = resolve(process.cwd(), 'knowledge_table/migrations')
  const files = readdirSync(migrationsDir)
    .filter(f => f.endsWith('.sql'))
    .sort()

  const client = new Client({ connectionString: url })
  await client.connect()
  try {
    for (const file of files) {
      const sql = readFileSync(join(migrationsDir, file), 'utf-8')
      process.stdout.write(`Applying ${file} ... `)
      await client.query(sql)
      console.log('ok')
    }
    console.log(`Applied ${files.length} migration(s).`)
  } finally {
    await client.end()
  }
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
