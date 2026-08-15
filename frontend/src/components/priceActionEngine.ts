// ============================================================
// PAVAN AI — PRICE ACTION CONFIRMATION ENGINE
// STEP 32
//
// Purpose:
// Confirm whether NIFTY SPOT PRICE is actually supporting
// the existing structural market bias.
//
// IMPORTANT:
// This engine does NOT:
// - place orders
// - call broker APIs
// - access the internet
// - override the Overall NIFTY Bias
//
// It only answers:
//
//     Is price confirming the existing direction?
//
// Possible result:
//
//     BULLISH
//     BEARISH
//     NEUTRAL
//
// Final confirmation:
//
//     CONFIRMED
//     WAIT
// ============================================================

export type PriceActionBias =
  | "BULLISH"
  | "BEARISH"
  | "NEUTRAL";

export type PriceActionStatus =
  | "CONFIRMED"
  | "WAIT";

export type PriceSample = {
  timestamp: number;
  price: number;
};

export type PriceActionInput = {
  overallBias: PriceActionBias;
  currentPrice: number | null;
  history: PriceSample[];
};

export type PriceActionResult = {
  status: PriceActionStatus;
  bias: PriceActionBias;

  currentPrice: number | null;

  oneMinChange: number | null;
  fiveMinChange: number | null;

  oneMinPercent: number | null;
  fiveMinPercent: number | null;

  recentHigh: number | null;
  recentLow: number | null;

  breakout: boolean;
  breakdown: boolean;

  reason: string;
};

// ============================================================
// CONFIGURATION
// ============================================================

export const PRICE_ACTION_CONFIG = {
  ONE_MIN_MIN_MOVE: 4,
  FIVE_MIN_MIN_MOVE: 7,

  BREAKOUT_BUFFER: 2,
  BREAKDOWN_BUFFER: 2,

  RECENT_RANGE_MINUTES: 5,
};

// ============================================================
// HELPERS
// ============================================================

function getPriceAtOrBefore(
  history: PriceSample[],
  targetTimestamp: number
): PriceSample | null {
  let selected: PriceSample | null = null;

  for (const sample of history) {
    if (sample.timestamp <= targetTimestamp) {
      if (
        selected === null ||
        sample.timestamp > selected.timestamp
      ) {
        selected = sample;
      }
    }
  }

  return selected;
}

function getRecentSamples(
  history: PriceSample[],
  currentTimestamp: number,
  minutes: number
): PriceSample[] {
  const cutoff =
    currentTimestamp - minutes * 60;

  return history.filter(
    (sample) =>
      sample.timestamp >= cutoff &&
      sample.timestamp <= currentTimestamp
  );
}

// ============================================================
// MAIN ENGINE
// ============================================================

export function calculatePriceActionConfirmation(
  input: PriceActionInput
): PriceActionResult {
  const {
    overallBias,
    currentPrice,
    history,
  } = input;

  // ----------------------------------------------------------
  // HARD WAIT #1
  // No price available.
  // ----------------------------------------------------------

  if (
    currentPrice === null ||
    !Number.isFinite(currentPrice)
  ) {
    return {
      status: "WAIT",
      bias: "NEUTRAL",
      currentPrice,
      oneMinChange: null,
      fiveMinChange: null,
      oneMinPercent: null,
      fiveMinPercent: null,
      recentHigh: null,
      recentLow: null,
      breakout: false,
      breakdown: false,
      reason:
        "WAIT — NIFTY spot price is unavailable.",
    };
  }

  // ----------------------------------------------------------
  // HARD WAIT #2
  // Overall bias is neutral.
  // ----------------------------------------------------------

  if (overallBias === "NEUTRAL") {
    return {
      status: "WAIT",
      bias: "NEUTRAL",
      currentPrice,
      oneMinChange: null,
      fiveMinChange: null,
      oneMinPercent: null,
      fiveMinPercent: null,
      recentHigh: null,
      recentLow: null,
      breakout: false,
      breakdown: false,
      reason:
        "WAIT — No directional bias to confirm.",
    };
  }

  // ----------------------------------------------------------
  // Need sufficient history.
  // ----------------------------------------------------------

  if (history.length < 2) {
    return {
      status: "WAIT",
      bias: "NEUTRAL",
      currentPrice,
      oneMinChange: null,
      fiveMinChange: null,
      oneMinPercent: null,
      fiveMinPercent: null,
      recentHigh: null,
      recentLow: null,
      breakout: false,
      breakdown: false,
      reason:
        "WAIT — Collecting NIFTY price history.",
    };
  }

  // ----------------------------------------------------------
  // Current timestamp
  // ----------------------------------------------------------

  const latest =
    history[history.length - 1];

  const currentTimestamp =
    latest?.timestamp ??
    Math.floor(Date.now() / 1000);

  // ----------------------------------------------------------
  // 1-MINUTE REFERENCE
  // ----------------------------------------------------------

  const oneMinuteReference =
    getPriceAtOrBefore(
      history,
      currentTimestamp - 60
    );

  // ----------------------------------------------------------
  // 5-MINUTE REFERENCE
  // ----------------------------------------------------------

  const fiveMinuteReference =
    getPriceAtOrBefore(
      history,
      currentTimestamp - 300
    );

  // ----------------------------------------------------------
  // Recent 5-minute range
  // ----------------------------------------------------------

  const recentSamples =
    getRecentSamples(
      history,
      currentTimestamp,
      PRICE_ACTION_CONFIG.RECENT_RANGE_MINUTES
    );

  let recentHigh: number | null = null;
  let recentLow: number | null = null;

  for (const sample of recentSamples) {
    if (
      recentHigh === null ||
      sample.price > recentHigh
    ) {
      recentHigh = sample.price;
    }

    if (
      recentLow === null ||
      sample.price < recentLow
    ) {
      recentLow = sample.price;
    }
  }

  // ----------------------------------------------------------
  // Calculate price changes
  // ----------------------------------------------------------

  const oneMinChange =
    oneMinuteReference !== null
      ? currentPrice -
        oneMinuteReference.price
      : null;

  const fiveMinChange =
    fiveMinuteReference !== null
      ? currentPrice -
        fiveMinuteReference.price
      : null;

  const oneMinPercent =
    oneMinuteReference !== null &&
    oneMinuteReference.price !== 0
      ? (oneMinChange! /
          oneMinuteReference.price) *
        100
      : null;

  const fiveMinPercent =
    fiveMinuteReference !== null &&
    fiveMinuteReference.price !== 0
      ? (fiveMinChange! /
          fiveMinuteReference.price) *
        100
      : null;

  // ----------------------------------------------------------
  // DATA WARM-UP PROTECTION
  // ----------------------------------------------------------

  if (
    oneMinChange === null ||
    fiveMinChange === null
  ) {
    return {
      status: "WAIT",
      bias: "NEUTRAL",
      currentPrice,
      oneMinChange,
      fiveMinChange,
      oneMinPercent,
      fiveMinPercent,
      recentHigh,
      recentLow,
      breakout: false,
      breakdown: false,
      reason:
        "WAIT — Building 1-minute and 5-minute price history.",
    };
  }

  // ----------------------------------------------------------
  // IMPORTANT:
  //
  // From this point onward TypeScript knows:
  //
  // oneMinChange  = number
  // fiveMinChange = number
  //
  // We create explicit constants to make that guarantee
  // completely clear.
  // ----------------------------------------------------------

  const oneMinMove: number =
    oneMinChange;

  const fiveMinMove: number =
    fiveMinChange;

  // ----------------------------------------------------------
  // Previous range
  //
  // Exclude current price from the range.
  // ----------------------------------------------------------

  const previousSamples =
    recentSamples.filter(
      (sample) =>
        sample.timestamp <
        currentTimestamp
    );

  let previousHigh: number | null = null;
  let previousLow: number | null = null;

  for (const sample of previousSamples) {
    if (
      previousHigh === null ||
      sample.price > previousHigh
    ) {
      previousHigh = sample.price;
    }

    if (
      previousLow === null ||
      sample.price < previousLow
    ) {
      previousLow = sample.price;
    }
  }

  // ----------------------------------------------------------
  // BREAKOUT
  // ----------------------------------------------------------

  const breakout =
    previousHigh !== null &&
    currentPrice >=
      previousHigh +
        PRICE_ACTION_CONFIG.BREAKOUT_BUFFER;

  // ----------------------------------------------------------
  // BREAKDOWN
  // ----------------------------------------------------------

  const breakdown =
    previousLow !== null &&
    currentPrice <=
      previousLow -
        PRICE_ACTION_CONFIG.BREAKDOWN_BUFFER;

  // ----------------------------------------------------------
  // BULLISH PRICE CONFIRMATION
  // ----------------------------------------------------------

  if (overallBias === "BULLISH") {
    const momentumBullish =
      oneMinMove >=
        PRICE_ACTION_CONFIG.ONE_MIN_MIN_MOVE &&
      fiveMinMove >=
        PRICE_ACTION_CONFIG.FIVE_MIN_MIN_MOVE;

    if (
      momentumBullish ||
      breakout
    ) {
      return {
        status: "CONFIRMED",
        bias: "BULLISH",
        currentPrice,
        oneMinChange: oneMinMove,
        fiveMinChange: fiveMinMove,
        oneMinPercent,
        fiveMinPercent,
        recentHigh,
        recentLow,
        breakout,
        breakdown,
        reason:
          breakout
            ? "BULLISH — NIFTY has broken above the recent 5-minute range."
            : "BULLISH — 1M and 5M price momentum confirm the bullish bias.",
      };
    }

    return {
      status: "WAIT",
      bias: "NEUTRAL",
      currentPrice,
      oneMinChange: oneMinMove,
      fiveMinChange: fiveMinMove,
      oneMinPercent,
      fiveMinPercent,
      recentHigh,
      recentLow,
      breakout,
      breakdown,
      reason:
        "WAIT — Bullish bias exists, but NIFTY price has not confirmed the move.",
    };
  }

  // ----------------------------------------------------------
  // BEARISH PRICE CONFIRMATION
  // ----------------------------------------------------------

  if (overallBias === "BEARISH") {
    const momentumBearish =
      oneMinMove <=
        -PRICE_ACTION_CONFIG.ONE_MIN_MIN_MOVE &&
      fiveMinMove <=
        -PRICE_ACTION_CONFIG.FIVE_MIN_MIN_MOVE;

    if (
      momentumBearish ||
      breakdown
    ) {
      return {
        status: "CONFIRMED",
        bias: "BEARISH",
        currentPrice,
        oneMinChange: oneMinMove,
        fiveMinChange: fiveMinMove,
        oneMinPercent,
        fiveMinPercent,
        recentHigh,
        recentLow,
        breakout,
        breakdown,
        reason:
          breakdown
            ? "BEARISH — NIFTY has broken below the recent 5-minute range."
            : "BEARISH — 1M and 5M price momentum confirm the bearish bias.",
      };
    }

    return {
      status: "WAIT",
      bias: "NEUTRAL",
      currentPrice,
      oneMinChange: oneMinMove,
      fiveMinChange: fiveMinMove,
      oneMinPercent,
      fiveMinPercent,
      recentHigh,
      recentLow,
      breakout,
      breakdown,
      reason:
        "WAIT — Bearish bias exists, but NIFTY price has not confirmed the move.",
    };
  }

  // ----------------------------------------------------------
  // SAFETY FALLBACK
  // ----------------------------------------------------------

  return {
    status: "WAIT",
    bias: "NEUTRAL",
    currentPrice,
    oneMinChange,
    fiveMinChange,
    oneMinPercent,
    fiveMinPercent,
    recentHigh,
    recentLow,
    breakout,
    breakdown,
    reason:
      "WAIT — No valid price-action confirmation.",
  };
}