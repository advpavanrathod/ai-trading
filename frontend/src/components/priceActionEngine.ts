// PAVAN AI — MULTI-TIMEFRAME PRICE ACTION DECISION ENGINE (STEP 36)
// Analysis only: confirms an existing OI bias; never trades or overrides it.
// Hierarchy: 15M (directional context) > 5M (momentum trigger) > 1M (noise filter).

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
  fiveMinDirection: PriceActionBias;
  fifteenMinDirection: PriceActionBias;
  timeframeAlignment: TimeframeAlignment;
  marketRegime: PriceActionMarketRegime;
  rangeSize: number | null;
  cooldownRemainingSeconds: number;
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
  DIRECTION_REVERSAL_BUFFER: 2,
  REVERSAL_COOLDOWN_SECONDS: 5 * 60,
};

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
  const { overallBias, currentPrice, history, confirmationState } = input;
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
    fiveMinDirection: "NEUTRAL",
    fifteenMinDirection: "NEUTRAL",
    timeframeAlignment: "NEUTRAL",
    marketRegime: "WARMING_UP",
    rangeSize: null,
    cooldownRemainingSeconds: 0,
  });

  if (currentPrice === null || !Number.isFinite(currentPrice)) return empty("WAIT — NIFTY spot price is unavailable.");

  const validHistory = history
    .filter((sample) => Number.isFinite(sample.timestamp) && Number.isFinite(sample.price))
    .sort((a, b) => a.timestamp - b.timestamp);
  const latest = validHistory[validHistory.length - 1];
  if (!latest) return empty("WAIT — Collecting NIFTY price history.");

  const timestamp = latest.timestamp;

  const oneMinute = referenceAtOrBefore(validHistory, timestamp - 60);
  const threeMinute = referenceAtOrBefore(validHistory, timestamp - 3 * 60);
  const fiveMinute = referenceAtOrBefore(validHistory, timestamp - 5 * 60);
  const fifteenMinute = referenceAtOrBefore(validHistory, timestamp - 15 * 60);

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
    oneMinChange !== null && oneMinChange >= PRICE_ACTION_CONFIG.ONE_MIN_MIN_MOVE
      ? "BULLISH"
      : oneMinChange !== null && oneMinChange <= -PRICE_ACTION_CONFIG.ONE_MIN_MIN_MOVE
        ? "BEARISH"
        : "NEUTRAL";

  if (fiveMinChange === null || fifteenMinChange === null || rangeSize === null) {
    return {
      ...empty("WAIT — Building 5-minute and 15-minute price history."),
      oneMinChange, fiveMinChange, oneMinPercent, fiveMinPercent, recentHigh, recentLow,
      fifteenMinChange, fifteenMinPercent, rangeSize,
      oneMinDirection,
    };
  }

  const priorRange = highLow(rangeSamples.filter((sample) => sample.timestamp < timestamp));
  const breakout = priorRange.high !== null && currentPrice >= priorRange.high + PRICE_ACTION_CONFIG.BREAKOUT_BUFFER;
  const breakdown = priorRange.low !== null && currentPrice <= priorRange.low - PRICE_ACTION_CONFIG.BREAKDOWN_BUFFER;
  const efficiency = rangeSize === 0 ? 0 : Math.abs(fifteenMinChange) / rangeSize;
  const marketRegime: PriceActionMarketRegime =
    rangeSize < PRICE_ACTION_CONFIG.MIN_MEANINGFUL_RANGE ||
      efficiency < PRICE_ACTION_CONFIG.ABSOLUTE_CHOP_EFFICIENCY ||
      (rangeSize <= PRICE_ACTION_CONFIG.CHOP_RANGE_POINTS && efficiency < PRICE_ACTION_CONFIG.MAX_CHOP_EFFICIENCY)
      ? "SIDEWAYS" : "TRENDING";

  const fifteenMinDirection: PriceActionBias =
    fifteenMinChange >= PRICE_ACTION_CONFIG.FIFTEEN_MIN_MIN_MOVE ? "BULLISH" :
      fifteenMinChange <= -PRICE_ACTION_CONFIG.FIFTEEN_MIN_MIN_MOVE ? "BEARISH" : "NEUTRAL";

  // Extra buffer prevents a marginal 5M reversal from immediately switching direction.
  const fiveMinDirection: PriceActionBias =
    fiveMinChange >= PRICE_ACTION_CONFIG.FIVE_MIN_MIN_MOVE + PRICE_ACTION_CONFIG.DIRECTION_REVERSAL_BUFFER ? "BULLISH" :
      fiveMinChange <= -(PRICE_ACTION_CONFIG.FIVE_MIN_MIN_MOVE + PRICE_ACTION_CONFIG.DIRECTION_REVERSAL_BUFFER) ? "BEARISH" : "NEUTRAL";

  const timeframeAlignment = calculateTimeframeAlignment(fifteenMinDirection, fiveMinDirection, oneMinDirection);

  const cooldownRemainingSeconds = confirmationState && opposite(confirmationState.lastConfirmedBias, overallBias)
    ? Math.max(0, PRICE_ACTION_CONFIG.REVERSAL_COOLDOWN_SECONDS - (timestamp - confirmationState.lastConfirmedAt)) : 0;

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
    fiveMinDirection,
    fifteenMinDirection,
    timeframeAlignment,
    marketRegime,
    rangeSize,
    cooldownRemainingSeconds,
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
