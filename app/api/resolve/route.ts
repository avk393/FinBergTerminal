import { NextRequest, NextResponse } from 'next/server'
import { resolveSingleNeed, ApplyError } from '@/knowledge_table/application/engine'

export const dynamic = 'force-dynamic'
export const maxDuration = 60 // one provider call + a few queries

// POST /api/resolve { ticker, framework_id, kind } -> ResolveOutcome
// Probes the resolver for a single data need on demand. Returns whether the need
// is now obtainable so the client can re-run /api/analyze. Never fabricates data.
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      ticker?: string
      framework_id?: string
      kind?: string
    }
    if (!body.ticker?.trim()) {
      return NextResponse.json({ error: 'ticker is required' }, { status: 400 })
    }
    if (!body.framework_id?.trim()) {
      return NextResponse.json({ error: 'framework_id is required' }, { status: 400 })
    }
    if (!body.kind?.trim()) {
      return NextResponse.json({ error: 'kind is required' }, { status: 400 })
    }

    const result = await resolveSingleNeed(
      body.ticker.trim(),
      body.framework_id.trim(),
      body.kind.trim(),
    )
    return NextResponse.json(result)
  } catch (err) {
    if (err instanceof ApplyError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    const message = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
