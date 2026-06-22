import type {
  AnalysisResult,
  FrameworkListItem,
  ResolveOutcome,
} from "@/knowledge_table/application/types";

// Client for the framework application API. The browser calls our own /api/*
// routes only — no API keys client-side.

export type { AnalysisResult, FrameworkListItem, ResolveOutcome };

export async function listFrameworks(
  analysisType?: string,
  ticker?: string,
): Promise<FrameworkListItem[]> {
  const params = new URLSearchParams();
  if (analysisType) params.set("analysis_type", analysisType);
  if (ticker) params.set("ticker", ticker);
  const qs = params.toString();
  const res = await fetch(`/api/frameworks${qs ? `?${qs}` : ""}`);
  if (!res.ok) throw new Error(`Failed to list frameworks (${res.status})`);
  const json = (await res.json()) as { frameworks: FrameworkListItem[] };
  return json.frameworks;
}

export async function analyze(
  ticker: string,
  frameworkId: string,
  force = false,
): Promise<AnalysisResult> {
  const res = await fetch("/api/analyze", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ticker, framework_id: frameworkId, force }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error((json as { error?: string }).error || `Analyze failed (${res.status})`);
  return json as AnalysisResult;
}

// Probe a single unmet data need's resolver on demand. Returns whether the need
// is now obtainable so the caller can re-run analyze() with force.
export async function resolveNeed(
  ticker: string,
  frameworkId: string,
  kind: string,
): Promise<ResolveOutcome> {
  const res = await fetch("/api/resolve", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ticker, framework_id: frameworkId, kind }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error((json as { error?: string }).error || `Resolve failed (${res.status})`);
  return json as ResolveOutcome;
}
