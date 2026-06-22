"use client";

import type { AnalysisResult } from "@/lib/frameworks";
import type { NeedFetchState } from "@/hooks/useFrameworkAnalysis";

// Renders an AnalysisResult generically from output_form + output. Never
// hardcodes per-framework field names — each framework defines its own fields.

function humanize(key: string): string {
  return key
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^\w/, (c) => c.toUpperCase());
}

function renderValue(value: unknown): React.ReactNode {
  if (value == null) return <span className="text-rh-muted">—</span>;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number" || typeof value === "string") return String(value);
  if (Array.isArray(value)) {
    return (
      <ul className="list-disc pl-5 space-y-1">
        {value.map((v, i) => (
          <li key={i}>{renderValue(v)}</li>
        ))}
      </ul>
    );
  }
  return (
    <pre className="text-xs whitespace-pre-wrap text-rh-muted">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

function ScoreView({ output }: { output: Record<string, unknown> }) {
  // Prefer a numeric field as the headline; show the rest as labelled rows.
  const entries = Object.entries(output);
  const numeric = entries.find(([, v]) => typeof v === "number");
  return (
    <div className="space-y-3">
      {numeric && (
        <div className="flex items-baseline gap-2">
          <span className="text-4xl font-semibold text-rh-text">{String(numeric[1])}</span>
          <span className="text-sm text-rh-muted">{humanize(numeric[0])}</span>
        </div>
      )}
      <FieldRows output={output} skip={numeric ? numeric[0] : undefined} />
    </div>
  );
}

function BadgeView({ output }: { output: Record<string, unknown> }) {
  const entries = Object.entries(output);
  const badge = entries.find(([, v]) => typeof v === "string");
  return (
    <div className="space-y-3">
      {badge && (
        <span className="inline-block rounded-full bg-rh-elevated px-3 py-1 text-sm font-medium text-rh-gold border border-rh-border">
          {String(badge[1])}
        </span>
      )}
      <FieldRows output={output} skip={badge ? badge[0] : undefined} />
    </div>
  );
}

function FieldRows({ output, skip }: { output: Record<string, unknown>; skip?: string }) {
  return (
    <dl className="space-y-2">
      {Object.entries(output)
        .filter(([k]) => k !== skip)
        .map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs uppercase tracking-wide text-rh-muted">{humanize(k)}</dt>
            <dd className="text-sm text-rh-text">{renderValue(v)}</dd>
          </div>
        ))}
    </dl>
  );
}

function UnmetNeed({
  need,
  state,
  onFetch,
}: {
  need: AnalysisResult["unmetNeeds"][number];
  state?: NeedFetchState;
  onFetch?: (kind: string) => void;
}) {
  const fetching = state?.status === "fetching";
  return (
    <li className="flex items-center justify-between gap-2 py-1">
      <span className="text-rh-muted">
        {need.kind}
        {need.required ? " (required)" : ""}
        {state && state.status !== "fetching" && (
          <span className="ml-2 text-rh-red">{state.message}</span>
        )}
      </span>
      {onFetch && (
        <button
          type="button"
          onClick={() => onFetch(need.kind)}
          disabled={fetching}
          className="shrink-0 rounded-md border border-rh-border bg-rh-bg px-2 py-0.5 text-[11px] text-rh-text transition-colors hover:border-rh-text disabled:cursor-not-allowed disabled:opacity-40"
        >
          {fetching ? "Fetching…" : "Fetch"}
        </button>
      )}
    </li>
  );
}

export function FrameworkResult({
  result,
  onFetchNeed,
  needFetch,
}: {
  result: AnalysisResult;
  onFetchNeed?: (kind: string) => void;
  needFetch?: Record<string, NeedFetchState>;
}) {
  const limited = !result.applicable || result.unmetNeeds.length > 0;

  return (
    <div className="rounded-lg border border-rh-border bg-rh-surface p-4 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-base font-semibold text-rh-text">{result.frameworkName}</h3>
          <p className="text-xs text-rh-muted">
            {result.ticker} · {result.outputForm}
            {result.cached ? " · cached" : ""}
          </p>
        </div>
      </div>

      {limited && (
        <div className="rounded-md border border-rh-border bg-rh-elevated px-3 py-2 text-sm">
          <p className="font-medium text-rh-gold">
            {result.applicable ? "Limited read" : "Not applicable"}
          </p>
          {result.note && <p className="text-rh-muted mt-1">{result.note}</p>}
          {result.unmetNeeds.length > 0 && (
            <div className="mt-2">
              <p className="text-rh-muted">Missing data:</p>
              <ul className="mt-1 divide-y divide-rh-border">
                {result.unmetNeeds.map((n) => (
                  <UnmetNeed
                    key={n.kind}
                    need={n}
                    state={needFetch?.[n.kind]}
                    onFetch={onFetchNeed}
                  />
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {result.applicable &&
        (result.outputForm === "score" || result.outputForm === "ranking" ? (
          <ScoreView output={result.output} />
        ) : result.outputForm === "classification" || result.outputForm === "verdict" ? (
          <BadgeView output={result.output} />
        ) : (
          // narrative (and any unknown form) -> field rows / prose
          <FieldRows output={result.output} />
        ))}
    </div>
  );
}
