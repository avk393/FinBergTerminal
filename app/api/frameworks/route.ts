import { NextRequest, NextResponse } from 'next/server'
import { listFrameworks } from '@/knowledge_table/application/loaders'

export const dynamic = 'force-dynamic'

// GET /api/frameworks?analysis_type=&ticker=
// Returns active frameworks for the picker with compact requires/output metadata.
// When ?ticker= is supplied, each item is annotated with wouldApply.
export async function GET(req: NextRequest) {
  try {
    const analysisType = req.nextUrl.searchParams.get('analysis_type') ?? undefined
    const ticker = req.nextUrl.searchParams.get('ticker') ?? undefined
    const frameworks = await listFrameworks(analysisType, ticker)
    return NextResponse.json({ frameworks })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
