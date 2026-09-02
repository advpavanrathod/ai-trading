// PAVAN AI — TRUE BREAKOUT → PULLBACK/RETEST → RESUMPTION STATE MACHINE (STEP 41)
// Deterministic, volatility-normalized structural state machine.
// Hierarchy: NO_BREAKOUT -> BREAKOUT_DETECTED -> PULLBACK -> RETEST_CONFIRMED -> RESUMPTION_CONFIRMED.

import type { PriceSample } from "./priceActionEngine";

export type BreakoutRetestState =
  | "NO_BREAKOUT"
  | "BREAKOUT_DETECTED"
  | "PULLBACK"
  | "RETEST_CONFIRMED"
  | "RESUMPTION_CONFIRMED";

export type BreakoutRetestDirection = "BULLISH" | "BEARISH" | "NONE";

export interface BreakoutRetestConfig {
  RANGE_WINDOW_MINUTES: number;
  MAX_BREAKOUT_LIFETIME_SECONDS: number;
  DEFAULT_BREAKOUT_BUFFER: number;
  DEFAULT_RETEST_TOLERANCE: number;
  DEFAULT_INVALIDATION_BUFFER: number;
}

export const DEFAULT_BREAKOUT_RETEST_CONFIG: BreakoutRetestConfig = {
  RANGE_WINDOW_MINUTES: 15,
  MAX_BREAKOUT_LIFETIME_SECONDS: 10 * 60, // 10 minutes max lifetime
  DEFAULT_BREAKOUT_BUFFER: 4.0,
  DEFAULT_RETEST_TOLERANCE: 3.0,
  DEFAULT_INVALIDATION_BUFFER: 6.0,
};

export interface BreakoutRetestInput {
  history: PriceSample[];
  currentPrice: number | null;
  atr?: number | null;
  config?: BreakoutRetestConfig;
}

export interface BreakoutRetestResult {
  state: BreakoutRetestState;
  direction: BreakoutRetestDirection;
  breakoutLevel: number | null;
  retestLow: number | null;
  retestHigh: number | null;
  retestConfirmed: boolean;
  resumptionConfirmed: boolean;
  breakoutAgeSeconds: number;
  reason: string;
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(Math.max(val, min), max);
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

export function calculateBreakoutRetest(input: BreakoutRetestInput): BreakoutRetestResult {
  const { history, currentPrice, atr, config = DEFAULT_BREAKOUT_RETEST_CONFIG } = input;

  const emptyResult = (reason: string): BreakoutRetestResult => ({
    state: "NO_BREAKOUT",
    direction: "NONE",
    breakoutLevel: null,
    retestLow: null,
    retestHigh: null,
    retestConfirmed: false,
    resumptionConfirmed: false,
    breakoutAgeSeconds: 0,
    reason,
  });

  if (currentPrice === null || !Number.isFinite(currentPrice)) {
    return emptyResult("Current price is unavailable.");
  }

  const valid = history
    .filter((s) => Number.isFinite(s.timestamp) && Number.isFinite(s.price))
    .sort((a, b) => a.timestamp - b.timestamp);

  if (valid.length < 3) {
    return emptyResult("Insufficient price history for breakout evaluation.");
  }

  const latestTimestamp = valid[valid.length - 1].timestamp;
  const windowStart = latestTimestamp - config.RANGE_WINDOW_MINUTES * 60;
  const windowSamples = valid.filter((s) => s.timestamp >= windowStart && s.timestamp <= latestTimestamp);

  if (windowSamples.length < 3) {
    return emptyResult("Insufficient samples in range window.");
  }

  // Volatility-aware buffers
  const breakoutBuffer =
    typeof atr === "number" && Number.isFinite(atr) && atr > 0
      ? Number(clamp(atr * 0.3, 2.5, 8.0).toFixed(1))
      : config.DEFAULT_BREAKOUT_BUFFER;

  const retestTolerance =
    typeof atr === "number" && Number.isFinite(atr) && atr > 0
      ? Number(clamp(atr * 0.25, 2.0, 6.0).toFixed(1))
      : config.DEFAULT_RETEST_TOLERANCE;

  const invalidationBuffer =
    typeof atr === "number" && Number.isFinite(atr) && atr > 0
      ? Number(clamp(atr * 0.6, 4.0, 12.0).toFixed(1))
      : config.DEFAULT_INVALIDATION_BUFFER;

  const resumptionBuffer = Math.max(retestTolerance * 1.0, 2.5);

  // Identify baseline range from the first half of the window
  const splitIndex = Math.max(1, Math.floor(windowSamples.length * 0.5));
  const baselineSamples = windowSamples.slice(0, splitIndex);
  const baselineHighLow = highLow(baselineSamples);

  if (baselineHighLow.high === null || baselineHighLow.low === null) {
    return emptyResult("Baseline range is undefined.");
  }

  const baselineHigh = baselineHighLow.high;
  const baselineLow = baselineHighLow.low;

  // Search for the first breakout event in the second portion of the window
  let breakoutIndex = -1;
  let direction: BreakoutRetestDirection = "NONE";
  let breakoutLevel = 0;

  for (let i = splitIndex; i < windowSamples.length; i++) {
    const s = windowSamples[i];
    if (s.price >= baselineHigh + breakoutBuffer) {
      breakoutIndex = i;
      direction = "BULLISH";
      breakoutLevel = baselineHigh;
      break;
    } else if (s.price <= baselineLow - breakoutBuffer) {
      breakoutIndex = i;
      direction = "BEARISH";
      breakoutLevel = baselineLow;
      break;
    }
  }

  // If no breakout found in second portion, check if current price itself breaks the full prior range
  if (breakoutIndex === -1) {
    const priorRange = highLow(windowSamples.slice(0, windowSamples.length - 1));
    if (priorRange.high !== null && currentPrice >= priorRange.high + breakoutBuffer) {
      const ageSeconds = 0;
      return {
        state: "BREAKOUT_DETECTED",
        direction: "BULLISH",
        breakoutLevel: priorRange.high,
        retestLow: priorRange.high - retestTolerance,
        retestHigh: priorRange.high + retestTolerance,
        retestConfirmed: false,
        resumptionConfirmed: false,
        breakoutAgeSeconds: ageSeconds,
        reason: `Bullish breakout detected above ${priorRange.high.toFixed(2)} (+${(currentPrice - priorRange.high).toFixed(1)} pts).`,
      };
    } else if (priorRange.low !== null && currentPrice <= priorRange.low - breakoutBuffer) {
      const ageSeconds = 0;
      return {
        state: "BREAKOUT_DETECTED",
        direction: "BEARISH",
        breakoutLevel: priorRange.low,
        retestLow: priorRange.low - retestTolerance,
        retestHigh: priorRange.low + retestTolerance,
        retestConfirmed: false,
        resumptionConfirmed: false,
        breakoutAgeSeconds: ageSeconds,
        reason: `Bearish breakdown detected below ${priorRange.low.toFixed(2)} (${(currentPrice - priorRange.low).toFixed(1)} pts).`,
      };
    }

    return emptyResult("No breakout detected within the range window.");
  }

  const breakoutSample = windowSamples[breakoutIndex];
  const breakoutAgeSeconds = latestTimestamp - breakoutSample.timestamp;

  // Stale check
  if (breakoutAgeSeconds > config.MAX_BREAKOUT_LIFETIME_SECONDS) {
    return emptyResult(`Breakout at ${breakoutLevel.toFixed(2)} has expired (>10m stale).`);
  }

  const postBreakoutSamples = windowSamples.slice(breakoutIndex);
  const retestLow = breakoutLevel - retestTolerance;
  const retestHigh = breakoutLevel + retestTolerance;

  if (direction === "BULLISH") {
    // Invalidation check: did price plunge below breakoutLevel - invalidationBuffer?
    const lowestPostBreakout = Math.min(...postBreakoutSamples.map((s) => s.price));
    if (lowestPostBreakout < breakoutLevel - invalidationBuffer || currentPrice < breakoutLevel - invalidationBuffer) {
      return emptyResult(`Bullish breakout above ${breakoutLevel.toFixed(2)} invalidated (plunged to ${lowestPostBreakout.toFixed(2)}).`);
    }

    // Check if price reached an initial peak and subsequently pulled back toward the retest zone
    let initialPeak = postBreakoutSamples[0].price;
    let hadPullback = false;
    let troughPrice = Infinity;

    for (let i = 0; i < postBreakoutSamples.length; i++) {
      const p = postBreakoutSamples[i].price;
      if (p > initialPeak && !hadPullback) {
        initialPeak = p;
      }
      if (p <= retestHigh) {
        hadPullback = true;
        if (p < troughPrice) {
          troughPrice = p;
        }
      }
    }

    if (!hadPullback) {
      return {
        state: "BREAKOUT_DETECTED",
        direction: "BULLISH",
        breakoutLevel,
        retestLow,
        retestHigh,
        retestConfirmed: false,
        resumptionConfirmed: false,
        breakoutAgeSeconds,
        reason: `Bullish breakout active above ${breakoutLevel.toFixed(2)} (peak: ${initialPeak.toFixed(2)}; awaiting pullback).`,
      };
    }

    // Price pulled back into retest zone. Did it hold?
    const heldRetestZone = troughPrice >= breakoutLevel - invalidationBuffer && currentPrice >= retestLow;

    if (!heldRetestZone) {
      return emptyResult(`Bullish retest failed at ${breakoutLevel.toFixed(2)}.`);
    }

    // Did price resume upward away from retest trough?
    const resumedUpward = currentPrice >= troughPrice + resumptionBuffer && currentPrice > breakoutLevel;

    if (resumedUpward) {
      return {
        state: "RESUMPTION_CONFIRMED",
        direction: "BULLISH",
        breakoutLevel,
        retestLow,
        retestHigh,
        retestConfirmed: true,
        resumptionConfirmed: true,
        breakoutAgeSeconds,
        reason: `Bullish resumption confirmed: retested ${breakoutLevel.toFixed(2)} (trough: ${troughPrice.toFixed(2)}) and resumed upward to ${currentPrice.toFixed(2)}.`,
      };
    }

    // If held and bouncing / holding in zone -> RETEST_CONFIRMED
    if (currentPrice >= breakoutLevel) {
      return {
        state: "RETEST_CONFIRMED",
        direction: "BULLISH",
        breakoutLevel,
        retestLow,
        retestHigh,
        retestConfirmed: true,
        resumptionConfirmed: false,
        breakoutAgeSeconds,
        reason: `Bullish retest confirmed: level ${breakoutLevel.toFixed(2)} held successfully (current: ${currentPrice.toFixed(2)}).`,
      };
    }

    // Still inside pullback phase
    return {
      state: "PULLBACK",
      direction: "BULLISH",
      breakoutLevel,
      retestLow,
      retestHigh,
      retestConfirmed: false,
      resumptionConfirmed: false,
      breakoutAgeSeconds,
      reason: `Bullish pullback in progress toward retest zone [${retestLow.toFixed(2)} - ${retestHigh.toFixed(2)}] (current: ${currentPrice.toFixed(2)}).`,
    };
  } else {
    // BEARISH
    const highestPostBreakout = Math.max(...postBreakoutSamples.map((s) => s.price));
    if (highestPostBreakout > breakoutLevel + invalidationBuffer || currentPrice > breakoutLevel + invalidationBuffer) {
      return emptyResult(`Bearish breakdown below ${breakoutLevel.toFixed(2)} invalidated (spiked to ${highestPostBreakout.toFixed(2)}).`);
    }

    // Check if price reached an initial trough and subsequently bounced toward the retest zone
    let initialTrough = postBreakoutSamples[0].price;
    let hadPullback = false;
    let bouncePrice = -Infinity;

    for (let i = 0; i < postBreakoutSamples.length; i++) {
      const p = postBreakoutSamples[i].price;
      if (p < initialTrough && !hadPullback) {
        initialTrough = p;
      }
      if (p >= retestLow) {
        hadPullback = true;
        if (p > bouncePrice) {
          bouncePrice = p;
        }
      }
    }

    if (!hadPullback) {
      return {
        state: "BREAKOUT_DETECTED",
        direction: "BEARISH",
        breakoutLevel,
        retestLow,
        retestHigh,
        retestConfirmed: false,
        resumptionConfirmed: false,
        breakoutAgeSeconds,
        reason: `Bearish breakdown active below ${breakoutLevel.toFixed(2)} (trough: ${initialTrough.toFixed(2)}; awaiting pullback).`,
      };
    }

    const heldRetestZone = bouncePrice <= breakoutLevel + invalidationBuffer && currentPrice <= retestHigh;

    if (!heldRetestZone) {
      return emptyResult(`Bearish retest failed at ${breakoutLevel.toFixed(2)}.`);
    }

    const resumedDownward = currentPrice <= bouncePrice - resumptionBuffer && currentPrice < breakoutLevel;

    if (resumedDownward) {
      return {
        state: "RESUMPTION_CONFIRMED",
        direction: "BEARISH",
        breakoutLevel,
        retestLow,
        retestHigh,
        retestConfirmed: true,
        resumptionConfirmed: true,
        breakoutAgeSeconds,
        reason: `Bearish resumption confirmed: retested ${breakoutLevel.toFixed(2)} (bounce: ${bouncePrice.toFixed(2)}) and resumed downward to ${currentPrice.toFixed(2)}.`,
      };
    }

    if (currentPrice <= breakoutLevel) {
      return {
        state: "RETEST_CONFIRMED",
        direction: "BEARISH",
        breakoutLevel,
        retestLow,
        retestHigh,
        retestConfirmed: true,
        resumptionConfirmed: false,
        breakoutAgeSeconds,
        reason: `Bearish retest confirmed: level ${breakoutLevel.toFixed(2)} rejected upward push (current: ${currentPrice.toFixed(2)}).`,
      };
    }

    return {
      state: "PULLBACK",
      direction: "BEARISH",
      breakoutLevel,
      retestLow,
      retestHigh,
      retestConfirmed: false,
      resumptionConfirmed: false,
      breakoutAgeSeconds,
      reason: `Bearish pullback/bounce in progress toward retest zone [${retestLow.toFixed(2)} - ${retestHigh.toFixed(2)}] (current: ${currentPrice.toFixed(2)}).`,
    };
  }
}
