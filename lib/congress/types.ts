// Shared types for the Congressional Trading dashboard.
// These describe the *normalized* shape the backend emits and the client consumes.

export type Direction = "buy" | "sell";
export type Party = "Democratic" | "Republican" | "Independent" | "Other";
export type Chamber = "House" | "Senate";

/**
 * A single congressional trade after normalization + sector enrichment.
 * Dollar figures are ESTIMATES derived from the disclosed range band.
 */
export interface NormalizedTrade {
  /** Stable member identifier (Quiver BioGuideID); used for distinct-member counts. */
  memberId: string;
  representative: string;
  party: Party;
  chamber: Chamber;
  /** May be null for bonds/munis with no equity ticker. */
  ticker: string | null;
  /** GICS sector; "Unknown" when the ticker isn't in the map / has no ticker. */
  sector: string;
  direction: Direction;
  /** Raw transaction label from Quiver, e.g. "Sale (Partial)". */
  transactionRaw: string;
  /** Disclosed dollar band, e.g. "$1,001 - $15,000". */
  range: string;
  /** Estimated dollar value = midpoint of the range band. */
  estimatedAmount: number;
  /** ISO date (YYYY-MM-DD) the trade was executed. Bucket on this. */
  transactionDate: string;
  /** ISO date (YYYY-MM-DD) the trade was disclosed. */
  reportDate: string;
  /** e.g. "2026-Q2" — derived from transactionDate. */
  quarter: string;
}

export interface TradesResponse {
  trades: NormalizedTrade[];
  meta: {
    window: string;
    count: number;
    /** ISO timestamp the underlying Quiver data was fetched. */
    fetchedAt: string;
    /** True when served from the in-memory cache rather than a fresh fetch. */
    cached: boolean;
    /** Earliest / latest transaction date present after windowing. */
    dateFrom: string | null;
    dateTo: string | null;
    /** Tickers that fell back to "Unknown" sector. */
    unknownTickers: string[];
  };
}
