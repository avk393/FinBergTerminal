"use client";

import { useCallback, useEffect, useState } from "react";
import {
  listFrameworks,
  analyze,
  resolveNeed,
  type FrameworkListItem,
  type AnalysisResult,
} from "@/lib/frameworks";

// Per-need state for the on-demand "Fetch" action on unmet needs.
export type NeedFetchState =
  | { status: "fetching" }
  | { status: "unavailable"; message: string }
  | { status: "error"; message: string };

export interface UseFrameworkAnalysis {
  frameworks: FrameworkListItem[];
  loadingFrameworks: boolean;
  selectedFrameworkId: string | null;
  setSelectedFrameworkId: (id: string | null) => void;
  ticker: string;
  setTicker: (t: string) => void;
  run: (force?: boolean) => Promise<void>;
  result: AnalysisResult | null;
  loading: boolean;
  error: string | null;
  // On-demand retrieval of one unmet need, keyed by need kind.
  fetchNeed: (kind: string) => Promise<void>;
  needFetch: Record<string, NeedFetchState>;
}

/**
 * Loads the framework picker list, holds the user's selected framework + ticker,
 * and runs a selected framework against a ticker. Passing a ticker annotates the
 * list with wouldApply so the UI can grey out frameworks that can't run.
 */
export function useFrameworkAnalysis(initialTicker = ""): UseFrameworkAnalysis {
  const [frameworks, setFrameworks] = useState<FrameworkListItem[]>([]);
  const [loadingFrameworks, setLoadingFrameworks] = useState(false);
  const [selectedFrameworkId, setSelectedFrameworkId] = useState<string | null>(null);
  const [ticker, setTicker] = useState(initialTicker);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needFetch, setNeedFetch] = useState<Record<string, NeedFetchState>>({});

  useEffect(() => {
    let cancelled = false;
    setLoadingFrameworks(true);
    listFrameworks(undefined, ticker.trim() || undefined)
      .then((fws) => {
        if (!cancelled) setFrameworks(fws);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!cancelled) setLoadingFrameworks(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ticker]);

  const run = useCallback(
    async (force = false) => {
      if (!selectedFrameworkId || !ticker.trim()) {
        setError("Select a framework and enter a ticker.");
        return;
      }
      setLoading(true);
      setError(null);
      setNeedFetch({});
      try {
        const r = await analyze(ticker.trim().toUpperCase(), selectedFrameworkId, force);
        setResult(r);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        setResult(null);
      } finally {
        setLoading(false);
      }
    },
    [selectedFrameworkId, ticker],
  );

  // Probe one unmet need's resolver on demand; on success, re-run the analysis
  // (force) so the framework re-evaluates with the now-available data.
  const fetchNeed = useCallback(
    async (kind: string) => {
      if (!selectedFrameworkId || !ticker.trim()) return;
      const t = ticker.trim().toUpperCase();
      setNeedFetch((s) => ({ ...s, [kind]: { status: "fetching" } }));
      try {
        const outcome = await resolveNeed(t, selectedFrameworkId, kind);
        if (outcome.resolved) {
          // Data is now obtainable — clear status and re-run with force.
          setNeedFetch((s) => {
            const next = { ...s };
            delete next[kind];
            return next;
          });
          await run(true);
        } else {
          const message =
            outcome.reason === "no_resolver"
              ? "No data source exists for this need."
              : "Source returned no data — the provider may not be configured.";
          setNeedFetch((s) => ({ ...s, [kind]: { status: "unavailable", message } }));
        }
      } catch (e) {
        setNeedFetch((s) => ({
          ...s,
          [kind]: { status: "error", message: e instanceof Error ? e.message : String(e) },
        }));
      }
    },
    [selectedFrameworkId, ticker, run],
  );

  return {
    frameworks,
    loadingFrameworks,
    selectedFrameworkId,
    setSelectedFrameworkId,
    ticker,
    setTicker,
    run,
    result,
    loading,
    error,
    fetchNeed,
    needFetch,
  };
}
