// Server-side proxy for QuiverQuant congressional trades.
//
//   GET /api/congress/trades?window=1y   (window: "1y" | "2q", default "1y")
//
// Responsibilities: fetch from Quiver with a server-held token, normalize each
// record, enrich with GICS sector (static map + Claude fallback for unmapped
// tickers), cache the enriched list in memory (~3h TTL), window by transaction
// date, and return normalized JSON. The Quiver token never reaches the browser.

import { NextResponse } from "next/server";
import {
  normalizeRawTrade,
  windowTrades,
  type RawQuiverTrade,
  type WindowKey,
} from "@/lib/congress/aggregate";
import { lookupSector, UNKNOWN_SECTOR } from "@/lib/congress/sectors";
import { classifyTickers } from "@/lib/congress/classify";
import type { NormalizedTrade, TradesResponse } from "@/lib/congress/types";

export const dynamic = "force-dynamic";

const QUIVER_URL = "https://api.quiverquant.com/beta/live/congresstrading";
// Token is read from env and stays server-side.
const QUIVER_TOKEN = process.env.QUIVER_API_TOKEN;

const CACHE_TTL_MS = 3 * 60 * 60 * 1000; // 3 hours

interface CacheEntry {
  trades: NormalizedTrade[]; // full, unwindowed, enriched
  fetchedAt: number;
  unknownTickers: string[];
}
// Module-level cache persists across requests within a server process.
let cache: CacheEntry | null = null;
let inflight: Promise<CacheEntry> | null = null;

async function fetchAndEnrich(): Promise<CacheEntry> {
  if (!QUIVER_TOKEN) {
    throw new Error("QUIVER_API_TOKEN environment variable is not set");
  }
  const res = await fetch(QUIVER_URL, {
    headers: { Authorization: `Bearer ${QUIVER_TOKEN}` },
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Quiver responded ${res.status} ${res.statusText}`);
  }
  const raw = (await res.json()) as RawQuiverTrade[];

  // Identify tickers missing from the static map and try to classify them.
  const unmapped = Array.from(
    new Set(
      raw
        .map((r) => r.Ticker?.trim().toUpperCase())
        .filter((t): t is string => !!t && lookupSector(t) === UNKNOWN_SECTOR),
    ),
  );
  const learned = await classifyTickers(unmapped);

  const sectorFor = (ticker: string | null): string => {
    if (!ticker) return UNKNOWN_SECTOR;
    const key = ticker.toUpperCase();
    const staticHit = lookupSector(key);
    if (staticHit !== UNKNOWN_SECTOR) return staticHit;
    return learned[key] ?? UNKNOWN_SECTOR;
  };

  const trades: NormalizedTrade[] = [];
  for (const r of raw) {
    const n = normalizeRawTrade(r, sectorFor);
    if (n) trades.push(n);
  }

  const unknownTickers = Array.from(
    new Set(
      trades
        .filter((t) => t.sector === UNKNOWN_SECTOR && t.ticker)
        .map((t) => t.ticker as string),
    ),
  );

  return { trades, fetchedAt: Date.now(), unknownTickers };
}

async function getEnriched(): Promise<CacheEntry> {
  if (cache && Date.now() - cache.fetchedAt < CACHE_TTL_MS) return cache;
  if (inflight) return inflight; // coalesce concurrent refreshes
  inflight = fetchAndEnrich()
    .then((entry) => {
      cache = entry;
      return entry;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const windowParam = url.searchParams.get("window");
  const window: WindowKey = windowParam === "2q" ? "2q" : "1y";

  try {
    const entry = await getEnriched();
    const cached = Date.now() - entry.fetchedAt > 50; // freshly fetched this req?
    const windowed = windowTrades(entry.trades, window);

    const dates = windowed.map((t) => t.transactionDate).sort();
    const body: TradesResponse = {
      trades: windowed,
      meta: {
        window,
        count: windowed.length,
        fetchedAt: new Date(entry.fetchedAt).toISOString(),
        cached,
        dateFrom: dates[0] ?? null,
        dateTo: dates[dates.length - 1] ?? null,
        unknownTickers: entry.unknownTickers,
      },
    };
    return NextResponse.json(body);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: `Failed to load congressional trades: ${message}` },
      { status: 502 },
    );
  }
}
