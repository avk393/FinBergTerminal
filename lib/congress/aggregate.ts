// Pure, framework-agnostic aggregation logic for the Congressional Trading
// dashboard. No React, no Next, no I/O — everything here is a deterministic
// function of its inputs so it can be unit-tested in isolation (see
// aggregate.test.ts) and reused by both the API route and the client.

import type {
  Chamber,
  Direction,
  NormalizedTrade,
  Party,
} from "./types";
import { lookupSector, UNKNOWN_SECTOR } from "./sectors";

// ---------------------------------------------------------------------------
// Raw -> normalized
// ---------------------------------------------------------------------------

/** The subset of Quiver's /beta/live/congresstrading fields we rely on. */
export interface RawQuiverTrade {
  Representative?: string | null;
  BioGuideID?: string | null;
  ReportDate?: string | null;
  TransactionDate?: string | null;
  Ticker?: string | null;
  Transaction?: string | null;
  Range?: string | null;
  Amount?: string | number | null;
  House?: string | null;
  Party?: string | null;
}

export type Weighting = "count" | "dollars";
export type WindowKey = "2q" | "1y";

const WINDOW_DAYS: Record<WindowKey, number> = {
  "2q": 183,
  "1y": 365,
};

/** Map Quiver's single-letter party code to a full label. */
export function partyFromCode(code: string | null | undefined): Party {
  switch ((code ?? "").trim().toUpperCase()) {
    case "D":
      return "Democratic";
    case "R":
      return "Republican";
    case "I":
      return "Independent";
    default:
      return "Other";
  }
}

/** Map Quiver's `House` field ("Representatives"/"Senate") to a chamber. */
export function chamberFromHouse(house: string | null | undefined): Chamber {
  return (house ?? "").toLowerCase().startsWith("sen") ? "Senate" : "House";
}

/**
 * Collapse Quiver's transaction labels into a trade direction.
 * "Purchase" -> buy; any "Sale"/"Sale (Partial)"/"Sale (Full)" -> sell;
 * "Exchange" (and anything else) -> null so the caller can drop it.
 */
export function directionFromTransaction(
  transaction: string | null | undefined,
): Direction | null {
  const t = (transaction ?? "").toLowerCase();
  if (t.includes("purchase")) return "buy";
  if (t.includes("sale")) return "sell";
  return null;
}

/**
 * Estimate a dollar value from a disclosed range band, e.g.
 * "$1,001 - $15,000" -> 8000.5. Uses the midpoint of the two bounds; for an
 * open-ended band ("$5,000,000+") uses the single bound. Returns 0 when the
 * band can't be parsed so a malformed row still counts as a trade.
 */
export function parseRangeMidpoint(range: string | null | undefined): number {
  if (!range) return 0;
  const nums = (range.match(/[\d,]+(?:\.\d+)?/g) ?? [])
    .map((n) => Number(n.replace(/,/g, "")))
    .filter((n) => Number.isFinite(n));
  if (nums.length === 0) return 0;
  if (nums.length === 1) return nums[0];
  const lo = Math.min(...nums);
  const hi = Math.max(...nums);
  return (lo + hi) / 2;
}

/** Return "YYYY-Qn" for an ISO date, or null if unparseable. */
export function quarterOf(dateISO: string | null | undefined): string | null {
  if (!dateISO) return null;
  const m = /^(\d{4})-(\d{2})/.exec(dateISO.trim());
  if (!m) return null;
  const year = m[1];
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  const q = Math.floor((month - 1) / 3) + 1;
  return `${year}-Q${q}`;
}

/** True for a valid YYYY-MM-DD-ish date string that Date can parse. */
function validDate(d: string | null | undefined): d is string {
  if (!d) return false;
  const t = Date.parse(d);
  return Number.isFinite(t);
}

/**
 * Normalize one raw Quiver record. Returns null when the row can't be used:
 * no usable date, or a non-directional transaction (e.g. "Exchange").
 * Missing ticker is tolerated (becomes Unknown sector). `sectorFor` lets the
 * caller inject an enriched lookup (static map + Claude fallback); it defaults
 * to the static map.
 */
export function normalizeRawTrade(
  raw: RawQuiverTrade,
  sectorFor: (ticker: string | null) => string = lookupSector,
): NormalizedTrade | null {
  const direction = directionFromTransaction(raw.Transaction);
  if (!direction) return null;

  // Bucket on transaction date; fall back to report date if the trade date is
  // missing/malformed so the record still appears somewhere sensible.
  const transactionDate = validDate(raw.TransactionDate)
    ? raw.TransactionDate!.slice(0, 10)
    : validDate(raw.ReportDate)
      ? raw.ReportDate!.slice(0, 10)
      : null;
  if (!transactionDate) return null;

  const quarter = quarterOf(transactionDate);
  if (!quarter) return null;

  const ticker = raw.Ticker ? raw.Ticker.trim().toUpperCase() : null;
  const range = raw.Range ?? "";

  return {
    memberId: (raw.BioGuideID ?? raw.Representative ?? "unknown").trim(),
    representative: (raw.Representative ?? "Unknown").trim(),
    party: partyFromCode(raw.Party),
    chamber: chamberFromHouse(raw.House),
    ticker,
    sector: sectorFor(ticker),
    direction,
    transactionRaw: (raw.Transaction ?? "").trim(),
    range,
    estimatedAmount: parseRangeMidpoint(range),
    transactionDate,
    reportDate: validDate(raw.ReportDate)
      ? raw.ReportDate!.slice(0, 10)
      : transactionDate,
    quarter,
  };
}

// ---------------------------------------------------------------------------
// Windowing + filtering
// ---------------------------------------------------------------------------

/** Days back for a window key. */
export function windowDays(window: WindowKey): number {
  return WINDOW_DAYS[window] ?? WINDOW_DAYS["1y"];
}

/**
 * Keep trades whose transactionDate is within `window` of `now`.
 * `now` is injectable for deterministic tests.
 */
export function windowTrades(
  trades: NormalizedTrade[],
  window: WindowKey,
  now: Date = new Date(),
): NormalizedTrade[] {
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - windowDays(window));
  const cutoffMs = cutoff.getTime();
  return trades.filter((t) => {
    const ms = Date.parse(t.transactionDate);
    return Number.isFinite(ms) && ms >= cutoffMs;
  });
}

export interface TradeFilters {
  party?: Party | "all";
  chamber?: Chamber | "all";
  direction?: Direction | "both";
}

/** Apply the UI filter bar's party/chamber/direction selections. */
export function filterTrades(
  trades: NormalizedTrade[],
  { party = "all", chamber = "all", direction = "both" }: TradeFilters,
): NormalizedTrade[] {
  return trades.filter((t) => {
    if (party !== "all" && t.party !== party) return false;
    if (chamber !== "all" && t.chamber !== chamber) return false;
    if (direction !== "both" && t.direction !== direction) return false;
    return true;
  });
}

// ---------------------------------------------------------------------------
// Heat map: sector x quarter grid of net buying vs selling
// ---------------------------------------------------------------------------

export interface HeatmapCell {
  sector: string;
  quarter: string;
  buys: number; // weighted (count or dollars)
  sells: number;
  net: number; // buys - sells
}

export interface HeatmapResult {
  sectors: string[]; // rows, only those with data (Unknown sorted last)
  quarters: string[]; // columns, chronological
  cells: Record<string, HeatmapCell>; // key: `${sector}|${quarter}`
  /** Largest |net| across all cells — drives color intensity scaling. */
  maxAbsNet: number;
  weighting: Weighting;
}

export function cellKey(sector: string, quarter: string): string {
  return `${sector}|${quarter}`;
}

/**
 * Aggregate trades into a sector × quarter grid. `weighting` selects whether a
 * trade contributes 1 (count) or its estimated-dollar midpoint (dollars).
 */
export function buildHeatmap(
  trades: NormalizedTrade[],
  weighting: Weighting = "count",
): HeatmapResult {
  const cells: Record<string, HeatmapCell> = {};
  const sectorSet = new Set<string>();
  const quarterSet = new Set<string>();

  for (const t of trades) {
    const w = weighting === "dollars" ? t.estimatedAmount : 1;
    const key = cellKey(t.sector, t.quarter);
    let cell = cells[key];
    if (!cell) {
      cell = { sector: t.sector, quarter: t.quarter, buys: 0, sells: 0, net: 0 };
      cells[key] = cell;
    }
    if (t.direction === "buy") cell.buys += w;
    else cell.sells += w;
    sectorSet.add(t.sector);
    quarterSet.add(t.quarter);
  }

  let maxAbsNet = 0;
  for (const cell of Object.values(cells)) {
    cell.net = cell.buys - cell.sells;
    maxAbsNet = Math.max(maxAbsNet, Math.abs(cell.net));
  }

  const sectors = Array.from(sectorSet).sort((a, b) => {
    if (a === UNKNOWN_SECTOR) return 1;
    if (b === UNKNOWN_SECTOR) return -1;
    return a.localeCompare(b);
  });
  const quarters = Array.from(quarterSet).sort(compareQuarter);

  return { sectors, quarters, cells, maxAbsNet, weighting };
}

/** Chronological comparison of "YYYY-Qn" strings. */
export function compareQuarter(a: string, b: string): number {
  const pa = parseQuarter(a);
  const pb = parseQuarter(b);
  if (pa.year !== pb.year) return pa.year - pb.year;
  return pa.q - pb.q;
}

function parseQuarter(s: string): { year: number; q: number } {
  const m = /^(\d{4})-Q([1-4])$/.exec(s);
  if (!m) return { year: 0, q: 0 };
  return { year: Number(m[1]), q: Number(m[2]) };
}

// ---------------------------------------------------------------------------
// Consensus / cluster detection
// ---------------------------------------------------------------------------

export interface ConsensusMember {
  memberId: string;
  representative: string;
  party: Party;
  chamber: Chamber;
  transactionDate: string;
  range: string;
  estimatedAmount: number;
}

export interface ConsensusCluster {
  ticker: string;
  sector: string;
  direction: Direction;
  distinctMembers: number;
  /** All qualifying trades in the window (may exceed distinctMembers). */
  tradeCount: number;
  dateFrom: string;
  dateTo: string;
  partyBreakdown: Record<Party, number>; // distinct members per party
  estimatedTotal: number;
  members: ConsensusMember[];
}

export interface ConsensusOptions {
  windowDays?: number; // rolling window, default 45
  minMembers?: number; // distinct-member threshold, default 2
}

function emptyPartyBreakdown(): Record<Party, number> {
  return { Democratic: 0, Republican: 0, Independent: 0, Other: 0 };
}

/**
 * Group trades by (ticker, direction) and surface tickers where, within a
 * rolling `windowDays` span, the number of DISTINCT members meets `minMembers`.
 * Returns one row per qualifying (ticker, direction), sorted by distinct member
 * count desc, then recency (latest trade) desc. Trades with a null ticker are
 * skipped (they can't form a meaningful consensus).
 */
export function findConsensusClusters(
  trades: NormalizedTrade[],
  { windowDays = 45, minMembers = 2 }: ConsensusOptions = {},
): ConsensusCluster[] {
  // Bucket by ticker+direction.
  const groups = new Map<string, NormalizedTrade[]>();
  for (const t of trades) {
    if (!t.ticker) continue;
    const key = `${t.ticker}|${t.direction}`;
    const arr = groups.get(key);
    if (arr) arr.push(t);
    else groups.set(key, [t]);
  }

  const clusters: ConsensusCluster[] = [];
  const windowMs = windowDays * 24 * 60 * 60 * 1000;

  for (const group of Array.from(groups.values())) {
    // Sort chronologically for the rolling-window sweep.
    const sorted = [...group].sort(
      (a, b) => Date.parse(a.transactionDate) - Date.parse(b.transactionDate),
    );

    // Find the best (largest distinct-member) qualifying rolling window.
    let bestMemberIds: Set<string> | null = null;
    let bestSlice: NormalizedTrade[] = [];
    let start = 0;
    for (let end = 0; end < sorted.length; end++) {
      const endMs = Date.parse(sorted[end].transactionDate);
      while (endMs - Date.parse(sorted[start].transactionDate) > windowMs) {
        start++;
      }
      const slice = sorted.slice(start, end + 1);
      const ids = new Set(slice.map((t) => t.memberId));
      if (
        ids.size >= minMembers &&
        (bestMemberIds === null || ids.size > bestMemberIds.size)
      ) {
        bestMemberIds = ids;
        bestSlice = slice;
      }
    }

    if (!bestMemberIds) continue;

    const first = sorted[0];
    const partyBreakdown = emptyPartyBreakdown();
    const seenForParty = new Set<string>();
    let estimatedTotal = 0;
    const members: ConsensusMember[] = [];
    for (const t of bestSlice) {
      estimatedTotal += t.estimatedAmount;
      if (!seenForParty.has(t.memberId)) {
        seenForParty.add(t.memberId);
        partyBreakdown[t.party] += 1;
      }
      members.push({
        memberId: t.memberId,
        representative: t.representative,
        party: t.party,
        chamber: t.chamber,
        transactionDate: t.transactionDate,
        range: t.range,
        estimatedAmount: t.estimatedAmount,
      });
    }
    members.sort(
      (a, b) => Date.parse(b.transactionDate) - Date.parse(a.transactionDate),
    );

    const dates = bestSlice.map((t) => t.transactionDate).sort();

    clusters.push({
      ticker: first.ticker!,
      sector: first.sector,
      direction: first.direction,
      distinctMembers: bestMemberIds.size,
      tradeCount: bestSlice.length,
      dateFrom: dates[0],
      dateTo: dates[dates.length - 1],
      partyBreakdown,
      estimatedTotal,
      members,
    });
  }

  clusters.sort((a, b) => {
    if (b.distinctMembers !== a.distinctMembers)
      return b.distinctMembers - a.distinctMembers;
    return Date.parse(b.dateTo) - Date.parse(a.dateTo);
  });

  return clusters;
}
