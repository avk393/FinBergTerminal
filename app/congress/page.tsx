"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  buildHeatmap,
  cellKey,
  filterTrades,
  findConsensusClusters,
  windowTrades,
  type Weighting,
  type WindowKey,
} from "@/lib/congress/aggregate";
import type {
  Chamber,
  Direction,
  NormalizedTrade,
  Party,
  TradesResponse,
} from "@/lib/congress/types";

// ---- small formatting helpers ---------------------------------------------

function fmtDollars(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(0)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

function fmtSignedDollars(n: number): string {
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmtDollars(Math.abs(n))}`;
}

function fmtSignedCount(n: number): string {
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}`;
}

// Diverging color: green for net buying, red (orange-red) for net selling.
function cellStyle(net: number, maxAbs: number): React.CSSProperties {
  if (net === 0 || maxAbs === 0) return { background: "transparent" };
  const alpha = 0.14 + 0.82 * (Math.abs(net) / maxAbs);
  const rgb = net > 0 ? "0,200,5" : "255,80,0";
  return { background: `rgba(${rgb},${alpha.toFixed(3)})` };
}

const PARTY_ABBR: Record<Party, string> = {
  Democratic: "D",
  Republican: "R",
  Independent: "I",
  Other: "?",
};

const PARTY_COLOR: Record<Party, string> = {
  Democratic: "#4a9eff",
  Republican: "#ff5000",
  Independent: "#f5c518",
  Other: "#9b9b9b",
};

// ---- page ------------------------------------------------------------------

export default function CongressPage() {
  const [resp, setResp] = useState<TradesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters (all applied client-side; no refetch)
  const [win, setWin] = useState<WindowKey>("1y");
  const [party, setParty] = useState<Party | "all">("all");
  const [chamber, setChamber] = useState<Chamber | "all">("all");
  const [direction, setDirection] = useState<Direction | "both">("both");
  const [weighting, setWeighting] = useState<Weighting>("count");
  const [minMembers, setMinMembers] = useState(2);
  const [windowDays, setWindowDays] = useState(45);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  useEffect(() => {
    let alive = true;
    setLoading(true);
    // Fetch the widest window once; all narrowing happens client-side.
    fetch("/api/congress/trades?window=1y")
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
        return data as TradesResponse;
      })
      .then((data) => {
        if (alive) {
          setResp(data);
          setError(null);
        }
      })
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  const allTrades = resp?.trades ?? [];

  // Windowed + filtered set feeding both views. Recomputes instantly on any
  // filter change — no network round-trip.
  const filtered = useMemo(() => {
    const windowed = windowTrades(allTrades, win);
    return filterTrades(windowed, { party, chamber, direction });
  }, [allTrades, win, party, chamber, direction]);

  const heatmap = useMemo(
    () => buildHeatmap(filtered, weighting),
    [filtered, weighting],
  );

  const clusters = useMemo(
    () => findConsensusClusters(filtered, { windowDays, minMembers }),
    [filtered, windowDays, minMembers],
  );

  function toggleRow(key: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <div className="min-h-screen bg-rh-bg text-rh-text">
      <main className="mx-auto max-w-[1400px] px-6 pb-24 pt-8 md:px-8">
        {/* Header */}
        <div className="mb-1 flex items-center gap-3">
          <Link
            href="/"
            aria-label="Back to home"
            className="text-rh-muted transition-colors hover:text-rh-text"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <path
                d="M15 18l-6-6 6-6"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </Link>
          <h1 className="text-2xl font-bold tracking-tight">
            Congressional Trading
          </h1>
        </div>
        <p className="mb-6 pl-8 text-sm text-rh-muted">
          Public STOCK Act disclosures from members of the U.S. Congress, via
          QuiverQuant.{" "}
          {resp?.meta.dateFrom && resp?.meta.dateTo && (
            <span className="text-rh-muted/70">
              Data {resp.meta.dateFrom} → {resp.meta.dateTo}.
            </span>
          )}
        </p>

        {/* Filter bar */}
        <FilterBar
          win={win}
          setWin={setWin}
          party={party}
          setParty={setParty}
          chamber={chamber}
          setChamber={setChamber}
          direction={direction}
          setDirection={setDirection}
          weighting={weighting}
          setWeighting={setWeighting}
          minMembers={minMembers}
          setMinMembers={setMinMembers}
          windowDays={windowDays}
          setWindowDays={setWindowDays}
          disabled={loading || !!error}
        />

        {loading && <Skeleton />}
        {error && !loading && <ErrorState message={error} />}

        {!loading && !error && resp && (
          <>
            {filtered.length === 0 ? (
              <EmptyState />
            ) : (
              <>
                <HeatmapView heatmap={heatmap} weighting={weighting} />
                <ConsensusTable
                  clusters={clusters}
                  weighting={weighting}
                  minMembers={minMembers}
                  windowDays={windowDays}
                  expanded={expanded}
                  toggleRow={toggleRow}
                />
              </>
            )}
          </>
        )}

        <p className="mt-10 border-t border-rh-border pt-4 text-xs leading-relaxed text-rh-muted/70">
          This tool surfaces public financial-disclosure data for informational
          analysis only. Dollar figures are estimates derived from disclosed
          range bands and are labeled as such. Nothing here is investment advice
          or a recommendation to buy or sell any security.
        </p>
      </main>
    </div>
  );
}

// ---- filter bar ------------------------------------------------------------

interface FilterBarProps {
  win: WindowKey;
  setWin: (v: WindowKey) => void;
  party: Party | "all";
  setParty: (v: Party | "all") => void;
  chamber: Chamber | "all";
  setChamber: (v: Chamber | "all") => void;
  direction: Direction | "both";
  setDirection: (v: Direction | "both") => void;
  weighting: Weighting;
  setWeighting: (v: Weighting) => void;
  minMembers: number;
  setMinMembers: (v: number) => void;
  windowDays: number;
  setWindowDays: (v: number) => void;
  disabled: boolean;
}

function FilterBar(p: FilterBarProps) {
  return (
    <div className="mb-8 flex flex-wrap items-end gap-x-6 gap-y-4 rounded-xl border border-rh-border bg-rh-surface p-4">
      <Segmented
        label="Time window"
        value={p.win}
        onChange={(v) => p.setWin(v as WindowKey)}
        options={[
          { value: "2q", label: "2 quarters" },
          { value: "1y", label: "1 year" },
        ]}
        disabled={p.disabled}
      />
      <Select
        label="Party"
        value={p.party}
        onChange={(v) => p.setParty(v as Party | "all")}
        options={[
          { value: "all", label: "All" },
          { value: "Democratic", label: "Democratic" },
          { value: "Republican", label: "Republican" },
          { value: "Independent", label: "Independent" },
        ]}
        disabled={p.disabled}
      />
      <Select
        label="Chamber"
        value={p.chamber}
        onChange={(v) => p.setChamber(v as Chamber | "all")}
        options={[
          { value: "all", label: "All" },
          { value: "House", label: "House" },
          { value: "Senate", label: "Senate" },
        ]}
        disabled={p.disabled}
      />
      <Segmented
        label="Direction"
        value={p.direction}
        onChange={(v) => p.setDirection(v as Direction | "both")}
        options={[
          { value: "both", label: "Both" },
          { value: "buy", label: "Buys" },
          { value: "sell", label: "Sells" },
        ]}
        disabled={p.disabled}
      />
      <Segmented
        label="Heat-map weight"
        value={p.weighting}
        onChange={(v) => p.setWeighting(v as Weighting)}
        options={[
          { value: "count", label: "Trade count" },
          { value: "dollars", label: "Est. dollars" },
        ]}
        disabled={p.disabled}
      />
      <NumberField
        label="Min members"
        value={p.minMembers}
        min={2}
        max={20}
        onChange={p.setMinMembers}
        disabled={p.disabled}
      />
      <NumberField
        label="Cluster window (days)"
        value={p.windowDays}
        min={1}
        max={180}
        onChange={p.setWindowDays}
        disabled={p.disabled}
      />
    </div>
  );
}

function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
  disabled,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[11px] font-medium uppercase tracking-wide text-rh-muted">
        {label}
      </span>
      <div className="inline-flex overflow-hidden rounded-lg border border-rh-border">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={`px-3 py-1.5 text-sm transition-colors disabled:opacity-40 ${
              value === o.value
                ? "bg-rh-elevated font-medium text-rh-text"
                : "bg-transparent text-rh-muted hover:text-rh-text"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Select({
  label,
  value,
  onChange,
  options,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  disabled?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[11px] font-medium uppercase tracking-wide text-rh-muted">
        {label}
      </span>
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-lg border border-rh-border bg-rh-elevated px-3 py-1.5 text-sm text-rh-text outline-none focus:border-rh-muted disabled:opacity-40"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function NumberField({
  label,
  value,
  min,
  max,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[11px] font-medium uppercase tracking-wide text-rh-muted">
        {label}
      </span>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        disabled={disabled}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
        }}
        className="w-28 rounded-lg border border-rh-border bg-rh-elevated px-3 py-1.5 text-sm text-rh-text outline-none focus:border-rh-muted disabled:opacity-40"
      />
    </label>
  );
}

// ---- heat map --------------------------------------------------------------

function HeatmapView({
  heatmap,
  weighting,
}: {
  heatmap: ReturnType<typeof buildHeatmap>;
  weighting: Weighting;
}) {
  const { sectors, quarters, cells, maxAbsNet } = heatmap;
  const fmt = weighting === "dollars" ? fmtSignedDollars : fmtSignedCount;

  return (
    <section className="mb-12">
      <div className="mb-3 flex items-end justify-between">
        <div>
          <h2 className="text-lg font-semibold">Industry heat map</h2>
          <p className="text-sm text-rh-muted">
            Net{" "}
            {weighting === "dollars" ? "estimated dollars" : "trade count"}{" "}
            (buys − sells) by sector and quarter.
          </p>
        </div>
        <Legend />
      </div>

      <div className="overflow-x-auto rounded-xl border border-rh-border bg-rh-surface">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 bg-rh-surface px-4 py-3 text-left font-medium text-rh-muted">
                Sector
              </th>
              {quarters.map((q) => (
                <th
                  key={q}
                  className="px-4 py-3 text-center font-medium text-rh-muted"
                >
                  {q}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sectors.map((sector) => (
              <tr key={sector} className="border-t border-rh-border">
                <td className="sticky left-0 z-10 bg-rh-surface px-4 py-3 font-medium">
                  {sector}
                </td>
                {quarters.map((q) => {
                  const cell = cells[cellKey(sector, q)];
                  const net = cell?.net ?? 0;
                  return (
                    <td
                      key={q}
                      className="px-2 py-2 text-center tabular-nums"
                      style={cellStyle(net, maxAbsNet)}
                      title={
                        cell
                          ? `${sector} · ${q}\nBuys: ${
                              weighting === "dollars"
                                ? fmtDollars(cell.buys)
                                : cell.buys
                            }  Sells: ${
                              weighting === "dollars"
                                ? fmtDollars(cell.sells)
                                : cell.sells
                            }\nNet: ${fmt(net)}`
                          : "No trades"
                      }
                    >
                      {cell ? (
                        <span
                          className={
                            net === 0 ? "text-rh-muted" : "font-medium text-white"
                          }
                        >
                          {fmt(net)}
                        </span>
                      ) : (
                        <span className="text-rh-muted/30">·</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {weighting === "dollars" && (
        <p className="mt-2 text-xs text-rh-muted/70">
          Dollar values are estimates using the midpoint of each disclosed range
          band.
        </p>
      )}
    </section>
  );
}

function Legend() {
  return (
    <div className="flex items-center gap-3 text-xs text-rh-muted">
      <span>Net selling</span>
      <div className="flex h-3 w-40 overflow-hidden rounded">
        <div
          className="flex-1"
          style={{
            background:
              "linear-gradient(90deg, rgba(255,80,0,0.9), rgba(255,80,0,0.15))",
          }}
        />
        <div
          className="flex-1"
          style={{
            background:
              "linear-gradient(90deg, rgba(0,200,5,0.15), rgba(0,200,5,0.9))",
          }}
        />
      </div>
      <span>Net buying</span>
    </div>
  );
}

// ---- consensus table -------------------------------------------------------

function ConsensusTable({
  clusters,
  weighting,
  minMembers,
  windowDays,
  expanded,
  toggleRow,
}: {
  clusters: ReturnType<typeof findConsensusClusters>;
  weighting: Weighting;
  minMembers: number;
  windowDays: number;
  expanded: Set<string>;
  toggleRow: (k: string) => void;
}) {
  return (
    <section>
      <div className="mb-3">
        <h2 className="text-lg font-semibold">Consensus trades</h2>
        <p className="text-sm text-rh-muted">
          Tickers bought or sold by at least {minMembers} distinct members within
          a {windowDays}-day window. Bucketed by transaction date.
        </p>
      </div>

      {clusters.length === 0 ? (
        <div className="rounded-xl border border-rh-border bg-rh-surface px-4 py-10 text-center text-sm text-rh-muted">
          No consensus clusters at these thresholds. Try lowering the minimum
          members or widening the cluster window.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-rh-border bg-rh-surface">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="text-left text-rh-muted">
                <th className="px-4 py-3 font-medium">Ticker</th>
                <th className="px-4 py-3 font-medium">Direction</th>
                <th className="px-4 py-3 font-medium">Sector</th>
                <th className="px-4 py-3 text-center font-medium">Members</th>
                <th className="px-4 py-3 font-medium">Party split</th>
                <th className="px-4 py-3 font-medium">Date range</th>
                <th className="px-4 py-3 text-right font-medium">Est. total</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {clusters.map((c) => {
                const key = `${c.ticker}|${c.direction}`;
                const open = expanded.has(key);
                return (
                  <ClusterRow
                    key={key}
                    rowKey={key}
                    cluster={c}
                    open={open}
                    onToggle={() => toggleRow(key)}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {weighting === "dollars" && null}
    </section>
  );
}

function ClusterRow({
  cluster: c,
  open,
  onToggle,
  rowKey,
}: {
  cluster: ReturnType<typeof findConsensusClusters>[number];
  open: boolean;
  onToggle: () => void;
  rowKey: string;
}) {
  const isBuy = c.direction === "buy";
  return (
    <>
      <tr
        className="cursor-pointer border-t border-rh-border transition-colors hover:bg-rh-elevated/50"
        onClick={onToggle}
        aria-expanded={open}
      >
        <td className="px-4 py-3 font-semibold">{c.ticker}</td>
        <td className="px-4 py-3">
          <span
            className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-medium ${
              isBuy
                ? "bg-rh-green/15 text-rh-green"
                : "bg-rh-red/15 text-rh-red"
            }`}
          >
            {isBuy ? "Buying" : "Selling"}
          </span>
        </td>
        <td className="px-4 py-3 text-rh-muted">{c.sector}</td>
        <td className="px-4 py-3 text-center font-semibold tabular-nums">
          {c.distinctMembers}
        </td>
        <td className="px-4 py-3">
          <PartyDots breakdown={c.partyBreakdown} />
        </td>
        <td className="px-4 py-3 tabular-nums text-rh-muted">
          {c.dateFrom === c.dateTo ? c.dateFrom : `${c.dateFrom} → ${c.dateTo}`}
        </td>
        <td className="px-4 py-3 text-right tabular-nums">
          {fmtDollars(c.estimatedTotal)}
        </td>
        <td className="px-4 py-3 text-right text-rh-muted">
          <span
            className="inline-block transition-transform"
            style={{ transform: open ? "rotate(90deg)" : "none" }}
          >
            ›
          </span>
        </td>
      </tr>
      {open && (
        <tr className="border-t border-rh-border bg-rh-bg/40">
          <td colSpan={8} className="px-4 py-3">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-rh-muted">
                    <th className="py-1.5 pr-4 font-medium">Member</th>
                    <th className="py-1.5 pr-4 font-medium">Party</th>
                    <th className="py-1.5 pr-4 font-medium">Chamber</th>
                    <th className="py-1.5 pr-4 font-medium">Trade date</th>
                    <th className="py-1.5 pr-4 font-medium">Range</th>
                  </tr>
                </thead>
                <tbody>
                  {c.members.map((m, i) => (
                    <tr key={`${m.memberId}-${m.transactionDate}-${i}`}>
                      <td className="py-1.5 pr-4">{m.representative}</td>
                      <td className="py-1.5 pr-4">
                        <span style={{ color: PARTY_COLOR[m.party] }}>
                          {PARTY_ABBR[m.party]}
                        </span>
                      </td>
                      <td className="py-1.5 pr-4 text-rh-muted">{m.chamber}</td>
                      <td className="py-1.5 pr-4 tabular-nums text-rh-muted">
                        {m.transactionDate}
                      </td>
                      <td className="py-1.5 pr-4 text-rh-muted">
                        {m.range || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function PartyDots({ breakdown }: { breakdown: Record<Party, number> }) {
  const entries = (Object.keys(breakdown) as Party[]).filter(
    (p) => breakdown[p] > 0,
  );
  return (
    <div className="flex items-center gap-2">
      {entries.map((p) => (
        <span key={p} className="inline-flex items-center gap-1 text-xs">
          <span
            className="inline-block h-2 w-2 rounded-full"
            style={{ background: PARTY_COLOR[p] }}
          />
          <span className="text-rh-muted">
            {PARTY_ABBR[p]} {breakdown[p]}
          </span>
        </span>
      ))}
    </div>
  );
}

// ---- states ----------------------------------------------------------------

function Skeleton() {
  return (
    <div className="animate-pulse space-y-8">
      <div className="h-64 rounded-xl border border-rh-border bg-rh-surface" />
      <div className="h-80 rounded-xl border border-rh-border bg-rh-surface" />
    </div>
  );
}

function ErrorState({ message }: { message: string }) {
  return (
    <div className="rounded-xl border border-rh-red/40 bg-rh-red/10 px-4 py-8 text-center">
      <p className="font-medium text-rh-red">Couldn’t load trades</p>
      <p className="mt-1 text-sm text-rh-muted">{message}</p>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="rounded-xl border border-rh-border bg-rh-surface px-4 py-16 text-center">
      <p className="font-medium">No trades match these filters</p>
      <p className="mt-1 text-sm text-rh-muted">
        Try widening the time window or clearing the party / chamber / direction
        filters.
      </p>
    </div>
  );
}
