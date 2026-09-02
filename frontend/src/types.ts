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
// NIFTY UNIFIED MARKET SIGNAL ENGINE TYPES
// ============================================================

export type MarketSignalDirection =
  | "STRONG_BULLISH"
  | "BULLISH"
  | "EARLY_BULLISH"
  | "NEUTRAL"
  | "EARLY_BEARISH"
  | "BEARISH"
  | "STRONG_BEARISH"
  | "CONFLICT";

export type MarketSignalBias = "BULLISH" | "BEARISH" | "NEUTRAL";

export type RvolLevel =
  | "LOW"
  | "NORMAL"
  | "ELEVATED"
  | "STRONG"
  | "EXCEPTIONAL";

export type OiTrend =
  | "ACCELERATING"
  | "DECELERATING"
  | "STEADY"
  | "FLAT";

export type OiPersistence =
  | "HIGH"
  | "MODERATE"
  | "LOW"
  | "NONE";

export interface TimeframeSignalMetric {
  direction: MarketSignalBias;
  change: number;
  percent: number;
  strength: string;
  score: number;
  isReady: boolean;
}

export interface MarketSignal {
  direction: MarketSignalDirection;
  bias: MarketSignalBias;
  score: number;
  confidence: number;
  structure5m: TimeframeSignalMetric;
  impulse3m: TimeframeSignalMetric;
  execution1m: TimeframeSignalMetric;
  alignment: string;
  oiFlow: {
    bias: MarketSignalBias;
    changePct: number;
    acceleration: OiTrend;
    accelerationVal: number;
    persistence: OiPersistence;
    persistenceScore: number;
    score: number;
    reason: string;
  };
  relativeVolume: {
    ratio: number;
    level: RvolLevel;
    score: number;
    currentVolume?: number;
    baselineVolume?: number;
  };
  reason: string;
  breakdown: {
    structure5m: number;
    impulse3m: number;
    execution1m: number;
    oi: number;
    volume: number;
    total: number;
  };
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

  // Enriched raw metrics from backend signal engine
  oiChange?: number | null;
  oiChangePct?: number | null;
  oiAcceleration?: number | null;
  oiTrend?: OiTrend | null;
  oiStrength?: string | null;
  oiPersistence?: OiPersistence | null;
  oiPersistenceScore?: number | null;
  relativeVolume?: RvolLevel | null;
  volumeRatio?: number | null;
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
  spotHistory?: {
    timestamp: number;
    price: number;
  }[];

  // Authoritative Market Signal from Backend Engine
  marketSignal?: MarketSignal | null;

  // Live option-chain rows
  data: OiRow[];
}

// ============================================================
// PHASE 14 — LIVE SIGNAL INTELLIGENCE
// ============================================================

export type LiveSignalLifecycle =
  | "WAITING"
  | "FORMING"
  | "CONFIRMED"
  | "TRIGGERED"
  | "WEAKENING"
  | "INVALIDATED"
  | "STALE";

export interface LiveSignalTimeframeMetric {
  direction?: "BULLISH" | "BEARISH" | "NEUTRAL";
  bias?: "BULLISH" | "BEARISH" | "NEUTRAL";

  change?: number | null;
  changePct?: number | null;

  priceChange?: number | null;
  priceChangePct?: number | null;

  strength?: string;
  status?: string;
  reason?: string;
}

export interface LiveSignalOIMetric {
  oiChange?: number | null;
  oiChangePct?: number | null;

  oiAcceleration?: number | null;

  oiPersistence?:
    | "HIGH"
    | "MODERATE"
    | "LOW"
    | "NONE";

  oiPersistenceScore?: number | null;
}

export interface LiveSignalRVOLMetric {
  relativeVolume?: number | null;
  volumeRatio?: number | null;

  level?:
    | "LOW"
    | "NORMAL"
    | "ELEVATED"
    | "STRONG"
    | "EXCEPTIONAL";
}

export interface LiveSignal {
  direction?:
    | "BULLISH"
    | "BEARISH"
    | "NEUTRAL";

  bias?:
    | "BULLISH"
    | "BEARISH"
    | "NEUTRAL";

  score?: number | null;
  confidence?: number | null;

  reason?: string;
  reasoning?: string;

  fiveMin?: LiveSignalTimeframeMetric;
  threeMin?: LiveSignalTimeframeMetric;
  oneMin?: LiveSignalTimeframeMetric;

  fiveM?: LiveSignalTimeframeMetric;
  threeM?: LiveSignalTimeframeMetric;
  oneM?: LiveSignalTimeframeMetric;

  oi?: LiveSignalOIMetric;
  oiFlow?: LiveSignalOIMetric;

  rvol?: LiveSignalRVOLMetric;
  relativeVolume?: LiveSignalRVOLMetric;

  lifecycle?: LiveSignalLifecycle;
}