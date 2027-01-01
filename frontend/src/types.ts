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

export type KeyTakeawaySentiment =
  | "BULLISH"
  | "BEARISH"
  | "SOFT_BULLISH"
  | "SOFT_BEARISH"
  | "CHOP"
  | "UNWINDING"
  | "NEUTRAL";

export interface KeyTakeaway {
  label: string;
  sentiment: KeyTakeawaySentiment;
  squeeze_active?: boolean;
  squeeze_side?: "CE" | "PE";
  reason: string;
}

export interface DualVwapConfirmation {
  status: "PASS" | "WAITING";
  spotConfirmed: boolean;
  optionConfirmed: boolean;
  spotReason: string;
  optionReason: string;
  missingLeg: "NONE" | "SPOT" | "OPTION" | "BOTH" | "ORB";
  entryCutoffBlocked?: boolean;
  orbBlocked?: boolean;
  squeezeActive?: boolean;
  squeezeBonus?: number;
  reason: string;
  effectiveBias?: MarketSignalBias;
  ema20: number | null;
  ema20Slope: number | null;
  adx: number | null;
  regime: string;
  candidateContract: string | null;
  candidateVwapStatus: "Above" | "Below" | "Warming" | "Unavailable";
  candidateVolumeRatio: number | null;
}

export interface StraddleMonitor {
  atmStrike: number | null;
  combinedAtmPremium: number | null;
  ceLtp: number | null;
  peLtp: number | null;
  straddleState: "EXPANDING" | "DECAYING" | "NEUTRAL" | "WARMING_UP";
  netChange: number | null;
  pctChange: number | null;
  referencePremium: number | null;
  ma5Bar: number | null;
  last5mClose: number | null;
  blockEnabled: boolean;
  isBlocked: boolean;
  writerTrapOverride?: boolean;
  trendOverride?: boolean;
  reason: string;
}

export interface RecommendedContract {
  strike: number;
  option_type: "CE" | "PE";
  symbol: string;
  moneyness: "ATM" | "1-ITM";
  ltp: number;
  vwap10m: number | null;
  rvol: number | null;
  delta_oi_15m: number | null;
  selection_reason: string;
  entry_price: number;
  max_chase_price: number;
  stop_loss: number;
  sl_points: number;
  sl_pct: number;
  target_1: number;
  target_2: number;
  suggested_qty: number;
  capital_required: number;
  max_risk_inr: number;
  key_takeaway?: KeyTakeaway | null;
}

export type OrbStatus =
  | "FORMING"
  | "ABOVE_ORB_HIGH"
  | "BELOW_ORB_LOW"
  | "INSIDE_ORB";

export interface TradeJournalEntry {
  timestamp_ist: string;
  date_ist: string;
  spot_price: number | null;
  direction: string;
  symbol: string;
  moneyness: string;
  entry_price: number | null;
  stop_loss: number | null;
  target_1: number | null;
  target_2: number | null;
  adx: number | null;
  rvol: number | null;
  quality_score?: number | null;
  agreement_count?: number | null;
  straddle_state: string;
  key_takeaway: string;
}

export interface TradeJournalResponse {
  date: string;
  count: number;
  entries: TradeJournalEntry[];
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
    squeezeBonus?: number;
    total: number;
  };
  dualVwapConfirmation?: DualVwapConfirmation | null;
  straddleMonitor?: StraddleMonitor | null;
  recommendedContract?: RecommendedContract | null;
  orbHigh?: number | null;
  orbLow?: number | null;
  orbStatus?: OrbStatus;
  preBreakoutCoil?: boolean;
}

// ============================================================
// OPTION CHAIN ROW
// ============================================================

export interface OiRow {
  strike: number;

  optionType: "CE" | "PE";

  token: string;

  ltp: number;

  // Unix timestamp (seconds) of this option token's last recorded snapshot
  lastUpdateTs?: number | null;

  oi: number;

  day_open_oi?: number | null;

  peak_day_oi?: number | null;

  day_delta_oi?: number | null;

  delta_oi_15m?: number | null;

  volume: number;

  // Rolling 10-minute option VWAP calculated server-side from incremental
  // Angel One traded-volume snapshots. Null until enough volume is present.
  vwap10m?: number | null;

  key_takeaway?: KeyTakeaway | null;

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

  // Previous trading day's NIFTY spot close (when available from broker feed)
  prevClose?: number | null;

  // Unix timestamp (seconds) of the last genuine live NIFTY spot tick/poll
  spotTimestamp?: number | null;

  // Read-only indicator when upstream broker WebSocket is lagged or reconnecting
  broker_lag_active?: boolean;

  // Backend historical NIFTY spot prices
  spotHistory?: {
    timestamp: number;
    price: number;
  }[];

  // Authoritative Market Signal from Backend Engine
  marketSignal?: MarketSignal | null;

  dualVwapConfirmation?: DualVwapConfirmation | null;

  straddleMonitor?: StraddleMonitor | null;

  recommendedContract?: RecommendedContract | null;

  orbHigh?: number | null;

  orbLow?: number | null;

  orbStatus?: OrbStatus;

  preBreakoutCoil?: boolean;

  // Live option-chain rows
  data: OiRow[];
}

export interface TickMessage {
  type: "tick";
  timestamp: number;
  spotPrice?: number | null;
  spotTimestamp?: number | null;
  ltps?: Record<string, number>;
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