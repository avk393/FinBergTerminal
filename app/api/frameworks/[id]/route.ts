import { NextResponse } from 'next/server'
import { loadFrameworkSpec } from '@/knowledge_table/application/loaders'

export const dynamic = 'force-dynamic'

// GET /api/frameworks/{id} -> full spec for a detail view (active only).
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const spec = await loadFrameworkSpec(id)
    if (!spec) {
      return NextResponse.json({ error: 'Framework not found or inactive' }, { status: 404 })
    }
    return NextResponse.json({ id, spec })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
