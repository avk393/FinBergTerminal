"use client";

import { useEffect } from "react";
import { useFrameworkAnalysis } from "@/hooks/useFrameworkAnalysis";
import { FrameworkResult } from "@/components/FrameworkResult";
import type { FrameworkListItem } from "@/lib/frameworks";

interface Props {
  symbol: string;
}

function FrameworkRow({
  fw,
  symbol,
  selected,
  onSelect,
}: {
  fw: FrameworkListItem;
  symbol: string;
  selected: boolean;
  onSelect: () => void;
}) {
  // wouldApply is set because we always list with a ticker here.
  const disabled = fw.wouldApply === false;
  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={disabled}
      className={`w-full rounded-lg border px-3 py-2 text-left transition-colors ${
        selected
          ? "border-rh-text bg-rh-elevated"
          : "border-rh-border bg-rh-surface hover:border-rh-text"
      } ${disabled ? "cursor-not-allowed" : ""}`}
    >
      {/* Dim only the descriptive content when disabled; the missing-data
          callout below stays at full opacity so it reads clearly. */}
      <div className={disabled ? "opacity-40" : ""}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium text-rh-text">{fw.name}</span>
          <span className="shrink-0 rounded-full bg-rh-elevated px-2 py-0.5 text-[10px] text-rh-muted">
            {fw.analysisType}
          </span>
        </div>
        <p className="mt-1 text-xs leading-snug text-rh-muted">{fw.summary}</p>
      </div>
      {disabled && (
        <div className="mt-1.5">
          <p className="text-[10px] text-rh-muted">
            Missing required data for {symbol}:
          </p>
          {fw.missingRequires && fw.missingRequires.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1">
              {fw.missingRequires.map((kind) => (
                <span
                  key={kind}
                  className="rounded-full border border-rh-border bg-rh-bg px-2 py-0.5 text-[10px] font-bold text-white"
                >
                  {kind}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </button>
  );
}

export default function StockFrameworks({ symbol }: Props) {
  const {
    frameworks,
    loadingFrameworks,
    selectedFrameworkId,
    setSelectedFrameworkId,
    setTicker,
    run,
    result,
    loading,
    error,
    fetchNeed,
    needFetch,
  } = useFrameworkAnalysis(symbol);

  // Keep the hook's ticker in sync with the page symbol (fixed on this page).
  useEffect(() => {
    setTicker(symbol);
  }, [symbol, setTicker]);

  if (loadingFrameworks) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="h-16 animate-pulse rounded-lg bg-rh-elevated" />
        ))}
      </div>
    );
  }

  if (frameworks.length === 0) {
    return (
      <p className="text-sm text-rh-muted">
        No frameworks yet. Ingest a YouTube video or paper to populate them.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {/* Picker */}
      <div className="space-y-2">
        {frameworks.map((fw) => (
          <FrameworkRow
            key={fw.id}
            fw={fw}
            symbol={symbol}
            selected={fw.id === selectedFrameworkId}
            onSelect={() => setSelectedFrameworkId(fw.id)}
          />
        ))}
      </div>

      {/* Run */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => run()}
          disabled={!selectedFrameworkId || loading}
          className="rounded-lg bg-rh-text px-4 py-2 text-sm font-semibold text-rh-bg transition-colors disabled:cursor-not-allowed disabled:opacity-40"
        >
          {loading ? "Running…" : `Run on ${symbol}`}
        </button>
        {result && !loading && (
          <button
            type="button"
            onClick={() => run(true)}
            className="text-xs text-rh-muted hover:text-rh-text transition-colors"
          >
            Re-run (skip cache)
          </button>
        )}
      </div>

      {error && <p className="text-sm text-rh-red">{error}</p>}

      {/* Result */}
      {result && (
        <FrameworkResult result={result} onFetchNeed={fetchNeed} needFetch={needFetch} />
      )}
    </div>
  );
}
