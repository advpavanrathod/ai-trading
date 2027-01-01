// PAVAN AI — MULTI-TIMEFRAME PRICE ACTION DECISION ENGINE (STEP 36 & 41)
// Analysis only: confirms an existing OI bias; never trades or overrides it.
// Hierarchy: 15M (directional context) > 5M (momentum trigger) > 1M (noise filter).

import {
  calculateBreakoutRetest,
  type BreakoutRetestResult,
} from "./breakoutRetestEngine";

export type PriceActionBias = "BULLISH" | "BEARISH" | "NEUTRAL";
export type PriceActionStatus = "CONFIRMED" | "WAIT";
export type PriceActionMarketRegime = "TRENDING" | "SIDEWAYS" | "WARMING_UP";
export type TimeframeAlignment =
  | "STRONG_BULLISH"
  | "BULLISH"
  | "NEUTRAL"
  | "BEARISH"
  | "STRONG_BEARISH"
  | "TIMEFRAME_CONFLICT";

export type PriceSample = { timestamp: number; price: number };

export type SpotBar = {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
};

export type VolatilityState = "LOW" | "NORMAL" | "HIGH" | "UNAVAILABLE";

export type DynamicThresholds = {
  oneMin: number;
  threeMin: number;
  fiveMin: number;
  fifteenMin: number;
};

/** Caller-owned state: makes reversal cooldown explicit and deterministic. */
export type PriceActionConfirmationState = {
  lastConfirmedBias: Exclude<PriceActionBias, "NEUTRAL">;
  lastConfirmedAt: number;
};

export type PriceActionInput = {
  overallBias: PriceActionBias;
  currentPrice: number | null;
  history: PriceSample[];
  confirmationState?: PriceActionConfirmationState | null;
  marketClosed?: boolean;
  directionReversalBuffer?: number;
};

export type PriceActionResult = {
  status: PriceActionStatus;
  bias: PriceActionBias;
  currentPrice: number | null;
    // Existing public fields retained for dashboard and TradeReadiness.
  oneMinChange: number | null;
  threeMinChange: number | null;
  fiveMinChange: number | null;
  oneMinPercent: number | null;
  threeMinPercent: number | null;
  fiveMinPercent: number | null;
  recentHigh: number | null;
  recentLow: number | null;
  breakout: boolean;
  breakdown: boolean;
  reason: string;
  // STEP 35.19 & STEP 36 Multi-Timeframe diagnostics.
  fifteenMinChange: number | null;
  fifteenMinPercent: number | null;
  oneMinDirection: PriceActionBias;
  threeMinDirection?: PriceActionBias;
  fiveMinDirection: PriceActionBias;
  fifteenMinDirection: PriceActionBias;
  timeframeAlignment: TimeframeAlignment;
  marketRegime: PriceActionMarketRegime;
  rangeSize: number | null;
  cooldownRemainingSeconds: number;
  // STEP 40 Dynamic Volatility Normalization
  atr?: number | null;
  volatilityState?: VolatilityState;
  thresholds?: DynamicThresholds;
  // STEP 41 Breakout Retest State Machine
  breakoutRetest?: BreakoutRetestResult;
};

export const PRICE_ACTION_CONFIG = {
  ONE_MIN_MIN_MOVE: 4,
  THREE_MIN_MIN_MOVE: 6,
  FIVE_MIN_MIN_MOVE: 9,
  FIFTEEN_MIN_MIN_MOVE: 18,
  BREAKOUT_BUFFER: 4,
  BREAKDOWN_BUFFER: 4,
  RANGE_WINDOW_MINUTES: 15,
  MAX_CHOP_EFFICIENCY: 0.55,
  ABSOLUTE_CHOP_EFFICIENCY: 0.3,
  MIN_MEANINGFUL_RANGE: 10,
  CHOP_RANGE_POINTS: 40,
  DIRECTION_REVERSAL_BUFFER: 0.5,
  REVERSAL_COOLDOWN_SECONDS: 2 * 60,
  REVERSAL_COOLDOWN_STRONG_BREAKOUT_BYPASS: true,
  REVERSAL_COOLDOWN_BYPASS_MOVE_MULT: 1.5,
  ATR_PERIOD: 14,
};

export function buildOneMinuteBars(history: PriceSample[]): SpotBar[] {
  if (!history || history.length === 0) return [];

  const valid = history
    .filter((s) => Number.isFinite(s.timestamp) && Number.isFinite(s.price))
    .sort((a, b) => a.timestamp - b.timestamp);

  if (valid.length === 0) return [];

  const buckets = new Map<number, PriceSample[]>();
  for (const sample of valid) {
    const bucket = Math.floor(sample.timestamp / 60) * 60;
    const existing = buckets.get(bucket);
    if (existing) {
      existing.push(sample);
    } else {
      buckets.set(bucket, [sample]);
    }
  }

  const sortedBuckets = Array.from(buckets.keys()).sort((a, b) => a - b);
  const bars: SpotBar[] = [];

  for (const bucket of sortedBuckets) {
    const samples = buckets.get(bucket)!;
    const open = samples[0].price;
    const close = samples[samples.length - 1].price;
    let high = samples[0].price;
    let low = samples[0].price;
    for (const s of samples) {
      if (s.price > high) high = s.price;
      if (s.price < low) low = s.price;
    }
    bars.push({ timestamp: bucket, open, high, low, close });
  }

  return bars;
}

export function calculateTrueRange(bars: SpotBar[]): number[] {
  if (!bars || bars.length === 0) return [];
  const tr: number[] = [];
  for (let i = 0; i < bars.length; i++) {
    const current = bars[i];
    if (i === 0) {
      tr.push(current.high - current.low);
    } else {
      const prevClose = bars[i - 1].close;
      const r1 = current.high - current.low;
      const r2 = Math.abs(current.high - prevClose);
      const r3 = Math.abs(current.low - prevClose);
      tr.push(Math.max(r1, r2, r3));
    }
  }
  return tr;
}

export function calculateATR14(bars: SpotBar[], period = PRICE_ACTION_CONFIG.ATR_PERIOD): number | null {
  if (!bars || bars.length < period) return null;
  const tr = calculateTrueRange(bars);
  if (tr.length < period) return null;

  const slice = tr.slice(tr.length - period);
  const sum = slice.reduce((acc, val) => acc + val, 0);
  const atr = sum / period;
  return Number.isFinite(atr) && atr > 0 ? Number(atr.toFixed(2)) : null;
}

export function getVolatilityState(atr: number | null): VolatilityState {
  if (atr === null || !Number.isFinite(atr) || atr <= 0) return "UNAVAILABLE";
  if (atr < 7.0) return "LOW";
  if (atr > 15.0) return "HIGH";
  return "NORMAL";
}

export function calculateDynamicThresholds(
  atr: number | null,
  spotPrice?: number | null
): DynamicThresholds {
  const hasSpot = typeof spotPrice === "number" && Number.isFinite(spotPrice) && spotPrice > 0;
  const spotOneMin = hasSpot
    ? Math.max(PRICE_ACTION_CONFIG.ONE_MIN_MIN_MOVE, Number((spotPrice * 0.00016).toFixed(1)))
    : PRICE_ACTION_CONFIG.ONE_MIN_MIN_MOVE;
  const spotThreeMin = hasSpot
    ? Math.max(PRICE_ACTION_CONFIG.THREE_MIN_MIN_MOVE, Number((spotPrice * 0.00024).toFixed(1)))
    : PRICE_ACTION_CONFIG.THREE_MIN_MIN_MOVE;
  const spotFiveMin = hasSpot
    ? Math.max(PRICE_ACTION_CONFIG.FIVE_MIN_MIN_MOVE, Number((spotPrice * 0.00036).toFixed(1)))
    : PRICE_ACTION_CONFIG.FIVE_MIN_MIN_MOVE;
  const spotFifteenMin = hasSpot
    ? Math.max(PRICE_ACTION_CONFIG.FIFTEEN_MIN_MIN_MOVE, Number((spotPrice * 0.00072).toFixed(1)))
    : PRICE_ACTION_CONFIG.FIFTEEN_MIN_MIN_MOVE;

  if (atr === null || !Number.isFinite(atr) || atr <= 0) {
    return {
      oneMin: spotOneMin,
      threeMin: spotThreeMin,
      fiveMin: spotFiveMin,
      fifteenMin: spotFifteenMin,
    };
  }

  const clamp = (val: number, min: number, max: number) => Math.min(Math.max(val, min), max);
  const spotScale = hasSpot && spotPrice > 25_000 ? spotPrice / 25_000 : 1.0;

  return {
    oneMin: Number(clamp(atr * 0.4, 2.5 * spotScale, 10.0 * spotScale).toFixed(1)),
    threeMin: Number(clamp(atr * 0.6, 4.0 * spotScale, 15.0 * spotScale).toFixed(1)),
    fiveMin: Number(clamp(atr * 0.9, 6.0 * spotScale, 22.5 * spotScale).toFixed(1)),
    fifteenMin: Number(clamp(atr * 1.8, 12.0 * spotScale, 45.0 * spotScale).toFixed(1)),
  };
}

function referenceAtOrBefore(history: PriceSample[], timestamp: number): PriceSample | null {
  let selected: PriceSample | null = null;
  for (const sample of history) {
    if (sample.timestamp <= timestamp && (selected === null || sample.timestamp > selected.timestamp)) selected = sample;
  }
  return selected;
}

function recentSamples(history: PriceSample[], timestamp: number, minutes: number): PriceSample[] {
  return history.filter((sample) => sample.timestamp >= timestamp - minutes * 60 && sample.timestamp <= timestamp);
}

function highLow(samples: PriceSample[]): { high: number | null; low: number | null } {
  let high: number | null = null;
  let low: number | null = null;
  for (const sample of samples) {
    high = high === null || sample.price > high ? sample.price : high;
    low = low === null || sample.price < low ? sample.price : low;
  }
  return { high, low };
}

function percent(change: number | null, reference: PriceSample | null): number | null {
  return change !== null && reference !== null && reference.price !== 0 ? (change / reference.price) * 100 : null;
}

function opposite(a: PriceActionBias, b: PriceActionBias): boolean {
  return a !== "NEUTRAL" && b !== "NEUTRAL" && a !== b;
}

/**
 * Multi-Timeframe Alignment Evaluator (STEP 36)
 * Hierarchy: 15M (context) > 5M (momentum) > 1M (short-term noise)
 */
export function calculateTimeframeAlignment(
  fifteenMinDirection: PriceActionBias,
  fiveMinDirection: PriceActionBias,
  oneMinDirection: PriceActionBias
): TimeframeAlignment {
  if (fifteenMinDirection === "BULLISH") {
    if (fiveMinDirection === "BULLISH") {
      return oneMinDirection === "BULLISH" ? "STRONG_BULLISH" : "BULLISH";
    }
    if (fiveMinDirection === "BEARISH") {
      return "TIMEFRAME_CONFLICT";
    }
    return "NEUTRAL";
  }

  if (fifteenMinDirection === "BEARISH") {
    if (fiveMinDirection === "BEARISH") {
      return oneMinDirection === "BEARISH" ? "STRONG_BEARISH" : "BEARISH";
    }
    if (fiveMinDirection === "BULLISH") {
      return "TIMEFRAME_CONFLICT";
    }
    return "NEUTRAL";
  }

  if (fiveMinDirection !== "NEUTRAL" && oneMinDirection !== "NEUTRAL" && fiveMinDirection !== oneMinDirection) {
    return "TIMEFRAME_CONFLICT";
  }

  return "NEUTRAL";
}

export function getNextPriceActionConfirmationState(
  result: PriceActionResult,
  currentState: PriceActionConfirmationState | null | undefined,
  timestamp: number
): PriceActionConfirmationState | null {
  if (result.status !== "CONFIRMED" || result.bias === "NEUTRAL") return currentState ?? null;
  return { lastConfirmedBias: result.bias, lastConfirmedAt: timestamp };
}

export function calculatePriceActionConfirmation(input: PriceActionInput): PriceActionResult {
  const { overallBias, currentPrice, history, confirmationState, marketClosed } = input;
  const empty = (reason: string): PriceActionResult => ({
    status: "WAIT",
    bias: "NEUTRAL",
    currentPrice,
    oneMinChange: null,
    threeMinChange: null,
    fiveMinChange: null,
    oneMinPercent: null,
    threeMinPercent: null,
    fiveMinPercent: null,
    recentHigh: null,
    recentLow: null,
    breakout: false,
    breakdown: false, reason,
    fifteenMinChange: null,
    fifteenMinPercent: null,
    oneMinDirection: "NEUTRAL",
    threeMinDirection: "NEUTRAL",
    fiveMinDirection: "NEUTRAL",
    fifteenMinDirection: "NEUTRAL",
    timeframeAlignment: "NEUTRAL",
    marketRegime: "WARMING_UP",
    rangeSize: null,
    cooldownRemainingSeconds: 0,
    atr: null,
    volatilityState: "UNAVAILABLE",
    thresholds: calculateDynamicThresholds(null),
    breakoutRetest: {
      state: "NO_BREAKOUT",
      direction: "NONE",
      breakoutLevel: null,
      retestLow: null,
      retestHigh: null,
      retestConfirmed: false,
      resumptionConfirmed: false,
      breakoutAgeSeconds: 0,
      reason,
    },
  });

  if (marketClosed) return empty("Market is closed — price action paused.");

  if (currentPrice === null || !Number.isFinite(currentPrice)) return empty("WAIT — NIFTY spot price is unavailable.");

  const validHistory = history
    .filter((sample) => Number.isFinite(sample.timestamp) && Number.isFinite(sample.price))
    .sort((a, b) => a.timestamp - b.timestamp);
  const latest = validHistory[validHistory.length - 1];
  if (!latest) return empty("WAIT — Collecting NIFTY price history.");

  const timestamp = latest.timestamp;

  // STEP 40: Deterministic 1-minute OHLC bar aggregation & ATR calculation.
  // Completed bars exclude the forming minute to keep ATR baseline unpolluted.
  const allBars = buildOneMinuteBars(validHistory);
  const currentMinuteBucket = Math.floor(timestamp / 60) * 60;
  const completedBars = allBars.filter((b) => b.timestamp < currentMinuteBucket);
  const atr = calculateATR14(completedBars);
  const volatilityState = getVolatilityState(atr);
  const thresholds = calculateDynamicThresholds(atr, currentPrice);

  const oneMinute = referenceAtOrBefore(validHistory, timestamp - 60);
  const threeMinute = referenceAtOrBefore(validHistory, timestamp - 3 * 60);
  const fiveMinute = referenceAtOrBefore(validHistory, timestamp - 5 * 60);
  let fifteenMinute = referenceAtOrBefore(validHistory, timestamp - 15 * 60);
  if (
    !fifteenMinute &&
    validHistory.length >= 2 &&
    timestamp - validHistory[0].timestamp >= 870
  ) {
    // Match backend calculate_spot_regime 870s (14m30s) minimum span
    fifteenMinute = validHistory[0];
  }

  const oneMinChange = oneMinute ? currentPrice - oneMinute.price : null;
  const threeMinChange = threeMinute ? currentPrice - threeMinute.price : null;
  const fiveMinChange = fiveMinute ? currentPrice - fiveMinute.price : null;
  const fifteenMinChange = fifteenMinute ? currentPrice - fifteenMinute.price : null;

  const oneMinPercent = percent(oneMinChange, oneMinute);
  const threeMinPercent = percent(threeMinChange, threeMinute);
  const fiveMinPercent = percent(fiveMinChange, fiveMinute);
  const fifteenMinPercent = percent(fifteenMinChange, fifteenMinute);
  const rangeSamples = recentSamples(validHistory, timestamp, PRICE_ACTION_CONFIG.RANGE_WINDOW_MINUTES);
  const { high: recentHigh, low: recentLow } = highLow(rangeSamples);
  const rangeSize = recentHigh !== null && recentLow !== null ? recentHigh - recentLow : null;

  const oneMinDirection: PriceActionBias =
    oneMinChange !== null && oneMinChange >= thresholds.oneMin
      ? "BULLISH"
      : oneMinChange !== null && oneMinChange <= -thresholds.oneMin
        ? "BEARISH"
        : "NEUTRAL";

  const threeMinDirection: PriceActionBias =
    threeMinChange !== null && threeMinChange >= thresholds.threeMin
      ? "BULLISH"
      : threeMinChange !== null && threeMinChange <= -thresholds.threeMin
        ? "BEARISH"
        : "NEUTRAL";

  if (fiveMinChange === null || fifteenMinChange === null || rangeSize === null) {
    return {
      ...empty("WAIT — Building 5-minute and 15-minute price history."),
      oneMinChange, threeMinChange, fiveMinChange, oneMinPercent, threeMinPercent, fiveMinPercent, recentHigh, recentLow,
      fifteenMinChange, fifteenMinPercent, rangeSize,
      oneMinDirection, threeMinDirection,
      atr, volatilityState, thresholds,
    };
  }

  const breakoutRetest = calculateBreakoutRetest({
    history: validHistory,
    currentPrice,
    atr,
  });

  const breakout = breakoutRetest.direction === "BULLISH" && breakoutRetest.state !== "NO_BREAKOUT";
  const breakdown = breakoutRetest.direction === "BEARISH" && breakoutRetest.state !== "NO_BREAKOUT";
  const efficiency = rangeSize === 0 ? 0 : Math.abs(fifteenMinChange) / rangeSize;

  // Kaufman Efficiency Ratio (KER) over 1-minute bars in the 15M window
  const windowBars = allBars.filter((b) => b.timestamp >= timestamp - PRICE_ACTION_CONFIG.RANGE_WINDOW_MINUTES * 60 && b.timestamp <= timestamp);
  let sum1MinAbsChanges = 0;
  for (let i = 1; i < windowBars.length; i++) {
    sum1MinAbsChanges += Math.abs(windowBars[i].close - windowBars[i - 1].close);
  }
  const kaufmanEfficiencyRatio = sum1MinAbsChanges > 0 ? Math.abs(fifteenMinChange) / sum1MinAbsChanges : 0;

  const momentum5mAlignedWith15m =
    ((fifteenMinChange > 0 && fiveMinChange > 0) || (fifteenMinChange < 0 && fiveMinChange < 0)) &&
    Math.abs(fiveMinChange) >= thresholds.fiveMin;

  const pullbackProtectedTrend = rangeSize >= 35 && momentum5mAlignedWith15m;
  const rawChop =
    rangeSize < PRICE_ACTION_CONFIG.MIN_MEANINGFUL_RANGE ||
    efficiency < PRICE_ACTION_CONFIG.ABSOLUTE_CHOP_EFFICIENCY ||
    (rangeSize <= PRICE_ACTION_CONFIG.CHOP_RANGE_POINTS && efficiency < PRICE_ACTION_CONFIG.MAX_CHOP_EFFICIENCY);

  const marketRegime: PriceActionMarketRegime =
    rawChop && !pullbackProtectedTrend && !(rangeSize >= PRICE_ACTION_CONFIG.MIN_MEANINGFUL_RANGE && kaufmanEfficiencyRatio >= 0.4)
      ? "SIDEWAYS"
      : "TRENDING";

  const fifteenMinDirection: PriceActionBias =
    fifteenMinChange >= thresholds.fifteenMin ? "BULLISH" :
      fifteenMinChange <= -thresholds.fifteenMin ? "BEARISH" : "NEUTRAL";

  // Extra buffer prevents a marginal 5M reversal from immediately switching direction.
  const directionReversalBuffer =
    typeof input.directionReversalBuffer === "number" &&
    Number.isFinite(input.directionReversalBuffer)
      ? input.directionReversalBuffer
      : PRICE_ACTION_CONFIG.DIRECTION_REVERSAL_BUFFER;

  const fiveMinDirection: PriceActionBias =
    fiveMinChange >= thresholds.fiveMin + directionReversalBuffer ? "BULLISH" :
      fiveMinChange <= -(thresholds.fiveMin + directionReversalBuffer) ? "BEARISH" : "NEUTRAL";

  const timeframeAlignment = calculateTimeframeAlignment(fifteenMinDirection, fiveMinDirection, oneMinDirection);

  const rawCooldownRemainingSeconds = confirmationState && opposite(confirmationState.lastConfirmedBias, overallBias)
    ? Math.max(0, PRICE_ACTION_CONFIG.REVERSAL_COOLDOWN_SECONDS - (timestamp - confirmationState.lastConfirmedAt)) : 0;
  const strongBreakoutBypass =
    PRICE_ACTION_CONFIG.REVERSAL_COOLDOWN_STRONG_BREAKOUT_BYPASS &&
    ((overallBias === "BULLISH" && breakout) || (overallBias === "BEARISH" && breakdown)) &&
    Math.abs(fiveMinChange) >= thresholds.fiveMin * PRICE_ACTION_CONFIG.REVERSAL_COOLDOWN_BYPASS_MOVE_MULT;
  const cooldownRemainingSeconds = strongBreakoutBypass ? 0 : rawCooldownRemainingSeconds;

  const details = {
    currentPrice,
    oneMinChange,
    threeMinChange,
    fiveMinChange,
    oneMinPercent,
    threeMinPercent,
    fiveMinPercent,
    recentHigh,
    recentLow,
    breakout,
    breakdown,
    fifteenMinChange,
    fifteenMinPercent,
    oneMinDirection,
    threeMinDirection,
    fiveMinDirection,
    fifteenMinDirection,
    timeframeAlignment,
    marketRegime,
    rangeSize,
    cooldownRemainingSeconds,
    atr,
    volatilityState,
    thresholds,
    breakoutRetest,
  };

  if (marketRegime === "SIDEWAYS") {
    return {
      status: "WAIT", bias: "NEUTRAL", ...details,
      reason: `WAIT — Sideways/choppy market (15M range ${rangeSize.toFixed(1)} pts; efficiency ${(efficiency * 100).toFixed(0)}%).`,
    };
  }

  if (timeframeAlignment === "TIMEFRAME_CONFLICT") {
    return {
      status: "WAIT", bias: "NEUTRAL", ...details,
      reason: `WAIT — Timeframe conflict: 15M (${fifteenMinDirection}) and 5M (${fiveMinDirection}) directions disagree.`,
    };
  }

  const isBullishAligned = overallBias === "BULLISH" && (timeframeAlignment === "STRONG_BULLISH" || timeframeAlignment === "BULLISH");
  const isBearishAligned = overallBias === "BEARISH" && (timeframeAlignment === "STRONG_BEARISH" || timeframeAlignment === "BEARISH");

  if (!isBullishAligned && !isBearishAligned) {
    return {
      status: "WAIT", bias: "NEUTRAL", ...details,
      reason: `WAIT — ${overallBias} OI bias requires aligned 15M context and 5M momentum (Current: 15M ${fifteenMinDirection}, 5M ${fiveMinDirection}, 1M ${oneMinDirection}).`,
    };
  }

  if (cooldownRemainingSeconds > 0) {
    return {
      status: "WAIT", bias: "NEUTRAL", ...details,
      reason: `WAIT — Reversal cooldown active for ${Math.ceil(cooldownRemainingSeconds / 60)} more minute(s).`,
    };
  }

  const alignmentQualifier =
    timeframeAlignment === "STRONG_BULLISH" || timeframeAlignment === "STRONG_BEARISH"
      ? "Strong multi-timeframe alignment (15M+5M+1M)"
      : `Higher-timeframe 15M+5M aligned${oneMinDirection !== overallBias ? ` (1M short-term ${oneMinDirection === "NEUTRAL" ? "flat" : "pullback"})` : ""}`;

  return {
    status: "CONFIRMED", bias: overallBias, ...details,
    reason: `${overallBias} — ${alignmentQualifier}; market is trending${breakout || breakdown ? " with range break confirmation" : ""}.`,
  };
}
