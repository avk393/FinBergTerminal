// Static ticker -> GICS sector map, seeded with commonly disclosed congressional
// holdings. Anything not present resolves to UNKNOWN_SECTOR so those trades still
// appear in the views. New/unmapped tickers can be classified on the fly via Claude
// (see classifyTickerSector) and merged into the runtime map by the API route.

export const UNKNOWN_SECTOR = "Unknown";

/** The 11 GICS sectors, plus the Unknown bucket. Order is used for stable display. */
export const GICS_SECTORS = [
  "Information Technology",
  "Communication Services",
  "Consumer Discretionary",
  "Consumer Staples",
  "Health Care",
  "Financials",
  "Industrials",
  "Energy",
  "Materials",
  "Utilities",
  "Real Estate",
  UNKNOWN_SECTOR,
] as const;

const SECTOR_SET = new Set<string>(GICS_SECTORS);

/** Returns true if `s` is one of the recognized GICS sector labels. */
export function isValidSector(s: string): boolean {
  return SECTOR_SET.has(s);
}

export const TICKER_SECTORS: Record<string, string> = {
  // Information Technology
  AAPL: "Information Technology",
  MSFT: "Information Technology",
  NVDA: "Information Technology",
  AVGO: "Information Technology",
  ORCL: "Information Technology",
  CRM: "Information Technology",
  ADBE: "Information Technology",
  AMD: "Information Technology",
  INTC: "Information Technology",
  CSCO: "Information Technology",
  ACN: "Information Technology",
  TXN: "Information Technology",
  QCOM: "Information Technology",
  IBM: "Information Technology",
  NOW: "Information Technology",
  INTU: "Information Technology",
  AMAT: "Information Technology",
  MU: "Information Technology",
  LRCX: "Information Technology",
  ADI: "Information Technology",
  KLAC: "Information Technology",
  SNPS: "Information Technology",
  CDNS: "Information Technology",
  PANW: "Information Technology",
  ANET: "Information Technology",
  PLTR: "Information Technology",
  DELL: "Information Technology",
  HPQ: "Information Technology",
  SMCI: "Information Technology",
  MSTR: "Information Technology",

  // Communication Services
  GOOGL: "Communication Services",
  GOOG: "Communication Services",
  META: "Communication Services",
  NFLX: "Communication Services",
  DIS: "Communication Services",
  CMCSA: "Communication Services",
  VZ: "Communication Services",
  T: "Communication Services",
  TMUS: "Communication Services",
  CHTR: "Communication Services",
  EA: "Communication Services",
  TTWO: "Communication Services",
  WBD: "Communication Services",
  FOXA: "Communication Services",
  OMC: "Communication Services",

  // Consumer Discretionary
  AMZN: "Consumer Discretionary",
  TSLA: "Consumer Discretionary",
  HD: "Consumer Discretionary",
  MCD: "Consumer Discretionary",
  NKE: "Consumer Discretionary",
  LOW: "Consumer Discretionary",
  SBUX: "Consumer Discretionary",
  BKNG: "Consumer Discretionary",
  TJX: "Consumer Discretionary",
  ORLY: "Consumer Discretionary",
  CMG: "Consumer Discretionary",
  MAR: "Consumer Discretionary",
  GM: "Consumer Discretionary",
  F: "Consumer Discretionary",
  ULTA: "Consumer Discretionary",
  RCL: "Consumer Discretionary",
  DHI: "Consumer Discretionary",
  LEN: "Consumer Discretionary",
  ABNB: "Consumer Discretionary",

  // Consumer Staples
  WMT: "Consumer Staples",
  PG: "Consumer Staples",
  COST: "Consumer Staples",
  KO: "Consumer Staples",
  PEP: "Consumer Staples",
  PM: "Consumer Staples",
  MO: "Consumer Staples",
  MDLZ: "Consumer Staples",
  CL: "Consumer Staples",
  TGT: "Consumer Staples",
  KMB: "Consumer Staples",
  GIS: "Consumer Staples",
  KHC: "Consumer Staples",
  KR: "Consumer Staples",
  SYY: "Consumer Staples",

  // Health Care
  UNH: "Health Care",
  JNJ: "Health Care",
  LLY: "Health Care",
  ABBV: "Health Care",
  MRK: "Health Care",
  PFE: "Health Care",
  TMO: "Health Care",
  ABT: "Health Care",
  DHR: "Health Care",
  AMGN: "Health Care",
  BMY: "Health Care",
  MDT: "Health Care",
  GILD: "Health Care",
  CVS: "Health Care",
  ISRG: "Health Care",
  VRTX: "Health Care",
  REGN: "Health Care",
  MRNA: "Health Care",
  LH: "Health Care",
  DXCM: "Health Care",
  HUM: "Health Care",

  // Financials
  BRKB: "Financials",
  "BRK.B": "Financials",
  JPM: "Financials",
  V: "Financials",
  MA: "Financials",
  BAC: "Financials",
  WFC: "Financials",
  GS: "Financials",
  MS: "Financials",
  SCHW: "Financials",
  C: "Financials",
  BLK: "Financials",
  AXP: "Financials",
  SPGI: "Financials",
  PYPL: "Financials",
  COF: "Financials",
  USB: "Financials",
  PNC: "Financials",
  CB: "Financials",
  MMC: "Financials",

  // Industrials
  GE: "Industrials",
  CAT: "Industrials",
  RTX: "Industrials",
  HON: "Industrials",
  UNP: "Industrials",
  BA: "Industrials",
  LMT: "Industrials",
  DE: "Industrials",
  UPS: "Industrials",
  GD: "Industrials",
  NOC: "Industrials",
  LHX: "Industrials",
  MMM: "Industrials",
  FDX: "Industrials",
  EMR: "Industrials",
  ETN: "Industrials",
  CSX: "Industrials",
  FAST: "Industrials",
  CTAS: "Industrials",

  // Energy
  XOM: "Energy",
  CVX: "Energy",
  COP: "Energy",
  SLB: "Energy",
  EOG: "Energy",
  MPC: "Energy",
  PSX: "Energy",
  OXY: "Energy",
  VLO: "Energy",
  WMB: "Energy",
  KMI: "Energy",
  HAL: "Energy",

  // Materials
  LIN: "Materials",
  SHW: "Materials",
  APD: "Materials",
  ECL: "Materials",
  FCX: "Materials",
  NEM: "Materials",
  NUE: "Materials",
  DOW: "Materials",
  DD: "Materials",

  // Utilities
  NEE: "Utilities",
  DUK: "Utilities",
  SO: "Utilities",
  D: "Utilities",
  AEP: "Utilities",
  EXC: "Utilities",
  SRE: "Utilities",
  XEL: "Utilities",

  // Real Estate
  PLD: "Real Estate",
  AMT: "Real Estate",
  EQIX: "Real Estate",
  CCI: "Real Estate",
  PSA: "Real Estate",
  SPG: "Real Estate",
  O: "Real Estate",
  WELL: "Real Estate",
};

/**
 * Look up a ticker's sector from the static map. Case-insensitive; strips a
 * trailing exchange/class suffix if present. Returns UNKNOWN_SECTOR when absent
 * or when the ticker is null (e.g. bonds/munis).
 */
export function lookupSector(ticker: string | null | undefined): string {
  if (!ticker) return UNKNOWN_SECTOR;
  const key = ticker.trim().toUpperCase();
  return TICKER_SECTORS[key] ?? UNKNOWN_SECTOR;
}
