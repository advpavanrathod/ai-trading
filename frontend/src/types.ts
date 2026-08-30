export type OiSignal =
  | "LONG_BUILDUP"
  | "SHORT_BUILDUP"
  | "SHORT_COVERING"
  | "LONG_UNWINDING"
  | "NEUTRAL"
  | "PENDING"
  | "NONE";

export interface WindowChange {
  oiChange: number | null;
  priceChange: number | null;
  signal: OiSignal;
}

// ============================================================
// STEP 33.8
// ADVANCED OI EVENT ENGINE
// ============================================================

export type OiEventType =
  | "LONG_BUILDUP"
  | "SHORT_BUILDUP"
  | "SHORT_COVERING"
  | "LONG_UNWINDING"
  | "NONE";

export type OiEventStrength =
  | "NORMAL"
  | "STRONG"
  | "EXPLOSIVE";

export interface OiEvent {
  event: OiEventType;

  strength: OiEventStrength;

  confidence: number;

  priceChange: number | null;

  priceChangePct: number | null;

  oiChange: number | null;

  oiChangePct: number | null;

  volumeChange: number | null;

  volumeRatio: number | null;

  reason: string;
}

// ============================================================
// OPTION CHAIN ROW
// ============================================================

export interface OiRow {
  strike: number;

  optionType: "CE" | "PE";

  token: string;

  ltp: number;

  oi: number;

  volume: number;

  // Rolling 10-minute option VWAP calculated server-side from incremental
  // Angel One traded-volume snapshots. Null until enough volume is present.
  vwap10m?: number | null;

  instant: WindowChange;

  oneMin: WindowChange;

  fiveMin: WindowChange;

  // ==========================================================
  // STEP 33.8
  // ADVANCED OI EVENT
  // ==========================================================

  oiEvent: OiEvent;
}

// ============================================================
// LIVE SNAPSHOT MESSAGE
// ============================================================

export interface SnapshotMessage {
  type: "snapshot";

  timestamp: number;

  atmStrike: number | null;

  // Current live NIFTY spot price
  spotPrice?: number | null;

  // Backend historical NIFTY spot prices
  spotHistory?: Array<{
    timestamp: number;
    price: number;
  }>;


  // Live option-chain rows
  data: OiRow[];
}
