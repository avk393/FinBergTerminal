// Unit tests for the pure aggregation module. Run with:
//   npx tsx --test lib/congress/aggregate.test.ts

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildHeatmap,
  chamberFromHouse,
  cellKey,
  directionFromTransaction,
  filterTrades,
  findConsensusClusters,
  normalizeRawTrade,
  parseRangeMidpoint,
  partyFromCode,
  quarterOf,
  windowTrades,
  type RawQuiverTrade,
} from "./aggregate";
import type { NormalizedTrade } from "./types";

// --- helpers ----------------------------------------------------------------

function raw(over: Partial<RawQuiverTrade> = {}): RawQuiverTrade {
  return {
    Representative: "Jane Doe",
    BioGuideID: "D000001",
    ReportDate: "2026-05-10",
    TransactionDate: "2026-05-01",
    Ticker: "AAPL",
    Transaction: "Purchase",
    Range: "$1,001 - $15,000",
    Amount: "1001.0",
    House: "Representatives",
    Party: "D",
    ...over,
  };
}

function trade(over: Partial<NormalizedTrade> = {}): NormalizedTrade {
  return {
    memberId: "M1",
    representative: "Member One",
    party: "Democratic",
    chamber: "House",
    ticker: "AAPL",
    sector: "Information Technology",
    direction: "buy",
    transactionRaw: "Purchase",
    range: "$1,001 - $15,000",
    estimatedAmount: 8000.5,
    transactionDate: "2026-05-01",
    reportDate: "2026-05-10",
    quarter: "2026-Q2",
    ...over,
  };
}

// --- primitives -------------------------------------------------------------

test("parseRangeMidpoint: standard band -> midpoint", () => {
  assert.equal(parseRangeMidpoint("$1,001 - $15,000"), 8000.5);
  assert.equal(parseRangeMidpoint("$15,001 - $50,000"), 32500.5);
});

test("parseRangeMidpoint: open-ended and malformed", () => {
  assert.equal(parseRangeMidpoint("$5,000,000+"), 5_000_000);
  assert.equal(parseRangeMidpoint(""), 0);
  assert.equal(parseRangeMidpoint(null), 0);
  assert.equal(parseRangeMidpoint("n/a"), 0);
});

test("directionFromTransaction: collapses sale variants", () => {
  assert.equal(directionFromTransaction("Purchase"), "buy");
  assert.equal(directionFromTransaction("Sale"), "sell");
  assert.equal(directionFromTransaction("Sale (Partial)"), "sell");
  assert.equal(directionFromTransaction("Sale (Full)"), "sell");
  assert.equal(directionFromTransaction("Exchange"), null);
  assert.equal(directionFromTransaction(null), null);
});

test("partyFromCode / chamberFromHouse", () => {
  assert.equal(partyFromCode("D"), "Democratic");
  assert.equal(partyFromCode("R"), "Republican");
  assert.equal(partyFromCode("I"), "Independent");
  assert.equal(partyFromCode("x"), "Other");
  assert.equal(chamberFromHouse("Representatives"), "House");
  assert.equal(chamberFromHouse("Senate"), "Senate");
});

test("quarterOf", () => {
  assert.equal(quarterOf("2026-01-15"), "2026-Q1");
  assert.equal(quarterOf("2026-05-01"), "2026-Q2");
  assert.equal(quarterOf("2026-12-31"), "2026-Q4");
  assert.equal(quarterOf("garbage"), null);
  assert.equal(quarterOf(null), null);
});

// --- normalization ----------------------------------------------------------

test("normalizeRawTrade: happy path", () => {
  const n = normalizeRawTrade(raw());
  assert.ok(n);
  assert.equal(n!.direction, "buy");
  assert.equal(n!.party, "Democratic");
  assert.equal(n!.chamber, "House");
  assert.equal(n!.sector, "Information Technology");
  assert.equal(n!.estimatedAmount, 8000.5);
  assert.equal(n!.quarter, "2026-Q2");
});

test("normalizeRawTrade: drops Exchange rows", () => {
  assert.equal(normalizeRawTrade(raw({ Transaction: "Exchange" })), null);
});

test("normalizeRawTrade: null ticker -> Unknown sector, still kept", () => {
  const n = normalizeRawTrade(raw({ Ticker: null }));
  assert.ok(n);
  assert.equal(n!.ticker, null);
  assert.equal(n!.sector, "Unknown");
});

test("normalizeRawTrade: unmapped ticker -> Unknown via static lookup", () => {
  const n = normalizeRawTrade(raw({ Ticker: "ZZZZ" }));
  assert.equal(n!.sector, "Unknown");
});

test("normalizeRawTrade: falls back to ReportDate when TransactionDate missing", () => {
  const n = normalizeRawTrade(raw({ TransactionDate: null }));
  assert.ok(n);
  assert.equal(n!.transactionDate, "2026-05-10");
});

test("normalizeRawTrade: no usable date -> null", () => {
  assert.equal(
    normalizeRawTrade(raw({ TransactionDate: null, ReportDate: null })),
    null,
  );
});

test("normalizeRawTrade: custom sectorFor is used", () => {
  const n = normalizeRawTrade(raw({ Ticker: "NEWCO" }), () => "Energy");
  assert.equal(n!.sector, "Energy");
});

// --- windowing + filtering --------------------------------------------------

test("windowTrades: respects cutoff relative to now", () => {
  const now = new Date("2026-07-01T00:00:00Z");
  const trades = [
    trade({ transactionDate: "2026-06-15" }), // ~16 days
    trade({ transactionDate: "2026-01-01" }), // ~180 days
    trade({ transactionDate: "2025-06-01" }), // ~395 days
  ];
  assert.equal(windowTrades(trades, "2q", now).length, 2);
  assert.equal(windowTrades(trades, "1y", now).length, 2);
});

test("filterTrades: party/chamber/direction", () => {
  const trades = [
    trade({ party: "Democratic", chamber: "House", direction: "buy" }),
    trade({ party: "Republican", chamber: "Senate", direction: "sell" }),
  ];
  assert.equal(filterTrades(trades, { party: "Democratic" }).length, 1);
  assert.equal(filterTrades(trades, { chamber: "Senate" }).length, 1);
  assert.equal(filterTrades(trades, { direction: "sell" }).length, 1);
  assert.equal(filterTrades(trades, {}).length, 2);
});

// --- heat map ---------------------------------------------------------------

test("buildHeatmap: net = buys - sells, count weighting", () => {
  const trades = [
    trade({ direction: "buy", sector: "Energy", quarter: "2026-Q2" }),
    trade({ direction: "buy", sector: "Energy", quarter: "2026-Q2" }),
    trade({ direction: "sell", sector: "Energy", quarter: "2026-Q2" }),
  ];
  const hm = buildHeatmap(trades, "count");
  const cell = hm.cells[cellKey("Energy", "2026-Q2")];
  assert.equal(cell.buys, 2);
  assert.equal(cell.sells, 1);
  assert.equal(cell.net, 1);
  assert.equal(hm.maxAbsNet, 1);
});

test("buildHeatmap: dollar weighting uses estimatedAmount", () => {
  const trades = [
    trade({ direction: "buy", estimatedAmount: 10000, sector: "Energy" }),
    trade({ direction: "sell", estimatedAmount: 4000, sector: "Energy" }),
  ];
  const hm = buildHeatmap(trades, "dollars");
  const cell = hm.cells[cellKey("Energy", "2026-Q2")];
  assert.equal(cell.net, 6000);
});

test("buildHeatmap: Unknown sector sorts last", () => {
  const trades = [
    trade({ sector: "Unknown" }),
    trade({ sector: "Energy" }),
    trade({ sector: "Financials" }),
  ];
  const hm = buildHeatmap(trades);
  assert.equal(hm.sectors[hm.sectors.length - 1], "Unknown");
});

// --- consensus --------------------------------------------------------------

test("findConsensusClusters: groups distinct members within window", () => {
  const trades = [
    trade({ memberId: "A", ticker: "NVDA", transactionDate: "2026-05-01" }),
    trade({ memberId: "B", ticker: "NVDA", transactionDate: "2026-05-20" }),
    trade({ memberId: "A", ticker: "NVDA", transactionDate: "2026-05-25" }), // dup member
  ];
  const clusters = findConsensusClusters(trades, {
    windowDays: 45,
    minMembers: 2,
  });
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].ticker, "NVDA");
  assert.equal(clusters[0].distinctMembers, 2);
  assert.equal(clusters[0].partyBreakdown.Democratic, 2);
});

test("findConsensusClusters: excludes when spread beyond window", () => {
  const trades = [
    trade({ memberId: "A", ticker: "NVDA", transactionDate: "2026-01-01" }),
    trade({ memberId: "B", ticker: "NVDA", transactionDate: "2026-06-01" }),
  ];
  assert.equal(
    findConsensusClusters(trades, { windowDays: 45, minMembers: 2 }).length,
    0,
  );
});

test("findConsensusClusters: buys and sells are separate clusters", () => {
  const trades = [
    trade({ memberId: "A", ticker: "TSLA", direction: "buy", transactionDate: "2026-05-01" }),
    trade({ memberId: "B", ticker: "TSLA", direction: "buy", transactionDate: "2026-05-10" }),
    trade({ memberId: "C", ticker: "TSLA", direction: "sell", transactionDate: "2026-05-05" }),
    trade({ memberId: "D", ticker: "TSLA", direction: "sell", transactionDate: "2026-05-12" }),
  ];
  const clusters = findConsensusClusters(trades, { minMembers: 2 });
  assert.equal(clusters.length, 2);
  assert.ok(clusters.every((c) => c.distinctMembers === 2));
});

test("findConsensusClusters: null-ticker trades are skipped", () => {
  const trades = [
    trade({ memberId: "A", ticker: null, transactionDate: "2026-05-01" }),
    trade({ memberId: "B", ticker: null, transactionDate: "2026-05-02" }),
  ];
  assert.equal(findConsensusClusters(trades, { minMembers: 2 }).length, 0);
});

test("findConsensusClusters: sorted by distinct members desc", () => {
  const trades = [
    // GOOG: 3 members
    trade({ memberId: "A", ticker: "GOOGL", transactionDate: "2026-05-01" }),
    trade({ memberId: "B", ticker: "GOOGL", transactionDate: "2026-05-02" }),
    trade({ memberId: "C", ticker: "GOOGL", transactionDate: "2026-05-03" }),
    // MSFT: 2 members
    trade({ memberId: "D", ticker: "MSFT", transactionDate: "2026-05-04" }),
    trade({ memberId: "E", ticker: "MSFT", transactionDate: "2026-05-05" }),
  ];
  const clusters = findConsensusClusters(trades, { minMembers: 2 });
  assert.equal(clusters[0].ticker, "GOOGL");
  assert.equal(clusters[0].distinctMembers, 3);
});
