import { NextRequest, NextResponse } from 'next/server'
import { applyFramework, ApplyError } from '@/knowledge_table/application/engine'

export const dynamic = 'force-dynamic'
export const maxDuration = 60 // one Claude call + a few queries

// POST /api/analyze { ticker, framework_id, force? } -> AnalysisResult
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      ticker?: string
      framework_id?: string
      force?: boolean
    }
    if (!body.ticker?.trim()) {
      return NextResponse.json({ error: 'ticker is required' }, { status: 400 })
    }
    if (!body.framework_id?.trim()) {
      return NextResponse.json({ error: 'framework_id is required' }, { status: 400 })
    }

    const result = await applyFramework(body.ticker.trim(), body.framework_id.trim(), body.force)
    return NextResponse.json(result)
  } catch (err) {
    if (err instanceof ApplyError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    const message = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
