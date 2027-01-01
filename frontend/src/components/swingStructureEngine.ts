// PAVAN AI — 5M SWING STRUCTURE ENGINE (STEP 47D)
// Pure deterministic structure provider: derives confirmed 5M fractal swing highs/lows,
// structural stop loss reference, volatility-aware invalidation level, and structural target reference
// strictly from completed underlying candle structure.
// This is a STRUCTURE PROVIDER, not a trade signal generator.

import type { PriceSample, SpotBar, PriceActionMarketRegime } from "./priceActionEngine";
import type { BreakoutRetestResult } from "./breakoutRetestEngine";

export type SwingType = "SWING_HIGH" | "SWING_LOW";

export type SwingValidityStatus =
  | "VALID"
  | "TOO_CLOSE"
  | "TOO_FAR"
  | "WRONG_SIDE"
  | "INSUFFICIENT_REWARD"
  | "EXPIRED"
  | "INVALIDATED"
  | "NONE";

export interface ConfirmedSwing {
  type: SwingType;
  price: number;              // Exact observed market price (NEVER CLAMPED)
  timestamp: number;          // Timestamp of the peak/valley bar
  barIndex: number;
  timeframe: "5M";
  displacement: number;       // Observed point displacement from neighbors
  ageSeconds: number;
  isConfirmed: boolean;       // True only after 2 right-side bars have completed
}

export interface SwingStructureInput {
  history: PriceSample[];
  currentPrice: number | null;
  direction: "LONG" | "SHORT" | null;
  entryPrice?: number | null;
  atr?: number | null;
  marketRegime?: PriceActionMarketRegime;
  breakoutRetest?: BreakoutRetestResult | null;
  evaluationTime?: number | null;
  timeframeAlignment?: string | null;
  qualityScore?: number | null;
  agreementState?: string | null;
}

export interface SwingStructureResult {
  status: "CONFIRMED" | "INSUFFICIENT_HISTORY" | "WAIT" | "INVALIDATED";
  direction: "LONG" | "SHORT" | "NEUTRAL";
  primaryTimeframe: "5M";

  // Actual Observed Market Pivots (NEVER Altered)
  activeSwingHigh: ConfirmedSwing | null;
  activeSwingLow: ConfirmedSwing | null;

  // Structural Stop Loss Reference & Invalidation Level
  stopReferencePrice: number | null;        // Exact Swing Low for Long, Swing High for Short
  invalidationLevel: number | null;         // StopReference - Buffer for Long, + Buffer for Short
  stopValidity: SwingValidityStatus;
  stopRejectionReason: string | null;

  // Structural Target Reference
  targetReferencePrice: number | null;      // Nearest overhead swing high for Long, downside swing low for Short
  targetValidity: SwingValidityStatus;
  targetRejectionReason: string | null;

  // Structural Risk / Reward in Spot Points
  structuralRisk: number | null;            // |EntryPrice - invalidationLevel|
  structuralReward: number | null;          // |targetReferencePrice - EntryPrice|

  isStructurallyExecutable: boolean;
  reason: string;
}

export const MAX_SWING_AGE_SECONDS = 1800; // 30 minutes (L=2, R=2 confirmation already consumes 600s)

export const SWING_STRUCTURE_CONFIG = {
  MAX_RISK_CAP: 60.0,
  MAX_RISK_ATR_MULT: 6.0,
  /** Higher structural risk allowance when SNIPER_ARMED setup has high quality score. */
  EARLY_MOMENTUM_MIN_QUALITY: 85,
  EARLY_MOMENTUM_MAX_RISK_CAP: 100.0,
  EARLY_MOMENTUM_MAX_RISK_ATR_MULT: 10.0,
};

function clamp(val: number, min: number, max: number): number {
  return Math.min(Math.max(val, min), max);
}

function roundPrice(val: number): number {
  return Math.round(val * 100) / 100;
}

function isFinitePositive(val: unknown): val is number {
  return typeof val === "number" && Number.isFinite(val) && val > 0;
}

/**
 * Builds COMPLETED 5-Minute OHLC bars from raw PriceSamples.
 * The currently forming / active 5M bar is strictly excluded from completed bars.
 */
export function buildFiveMinuteBars(
  history: PriceSample[],
  evaluationTimestamp?: number | null
): { completedBars: SpotBar[]; formingBar: SpotBar | null } {
  if (!history || history.length === 0) {
    return { completedBars: [], formingBar: null };
  }

  const valid = history
    .filter((s) => Number.isFinite(s.timestamp) && Number.isFinite(s.price))
    .sort((a, b) => a.timestamp - b.timestamp);

  if (valid.length === 0) {
    return { completedBars: [], formingBar: null };
  }

  const evalTime = evaluationTimestamp ?? valid[valid.length - 1].timestamp;
  const currentBucket = Math.floor(evalTime / 300) * 300;

  const buckets = new Map<number, PriceSample[]>();
  for (const sample of valid) {
    const bucket = Math.floor(sample.timestamp / 300) * 300;
    const existing = buckets.get(bucket);
    if (existing) {
      existing.push(sample);
    } else {
      buckets.set(bucket, [sample]);
    }
  }

  const sortedBuckets = Array.from(buckets.keys()).sort((a, b) => a - b);
  const completedBars: SpotBar[] = [];
  let formingBar: SpotBar | null = null;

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

    const bar: SpotBar = { timestamp: bucket, open, high, low, close };

    // If this bucket is the currently forming interval (bucket >= currentBucket), it is the forming bar
    if (bucket >= currentBucket) {
      formingBar = bar;
    } else {
      completedBars.push(bar);
    }
  }

  return { completedBars, formingBar };
}

/**
 * Finds all confirmed 5M Swing Highs and Swing Lows using L=2, R=2 completed bars.
 */
export function detectConfirmedSwings(
  bars: SpotBar[],
  atr: number,
  evaluationTime: number
): { swingHighs: ConfirmedSwing[]; swingLows: ConfirmedSwing[] } {
  const swingHighs: ConfirmedSwing[] = [];
  const swingLows: ConfirmedSwing[] = [];

  if (bars.length < 5) {
    return { swingHighs, swingLows };
  }

  const minDisplacement = clamp(0.25 * atr, 1.5, 5.0);

  // A bar at index i requires i >= 2 and i + 2 < bars.length (L=2, R=2 completed bars)
  for (let i = 2; i <= bars.length - 3; i++) {
    const bar = bars[i];
    const prev1 = bars[i - 1];
    const prev2 = bars[i - 2];
    const next1 = bars[i + 1];
    const next2 = bars[i + 2];

    // 1. Check Swing High Peak
    if (
      bar.high > prev1.high &&
      bar.high > prev2.high &&
      bar.high > next1.high &&
      bar.high > next2.high
    ) {
      const highDisp = bar.high - Math.max(prev1.close, next1.close);
      if (highDisp >= minDisplacement) {
        const ageSeconds = Math.max(0, evaluationTime - (bar.timestamp + 300));
        swingHighs.push({
          type: "SWING_HIGH",
          price: bar.high,
          timestamp: bar.timestamp,
          barIndex: i,
          timeframe: "5M",
          displacement: roundPrice(highDisp),
          ageSeconds,
          isConfirmed: true,
        });
      }
    }

    // 2. Check Swing Low Valley
    if (
      bar.low < prev1.low &&
      bar.low < prev2.low &&
      bar.low < next1.low &&
      bar.low < next2.low
    ) {
      const lowDisp = Math.min(prev1.close, next1.close) - bar.low;
      if (lowDisp >= minDisplacement) {
        const ageSeconds = Math.max(0, evaluationTime - (bar.timestamp + 300));
        swingLows.push({
          type: "SWING_LOW",
          price: bar.low,
          timestamp: bar.timestamp,
          barIndex: i,
          timeframe: "5M",
          displacement: roundPrice(lowDisp),
          ageSeconds,
          isConfirmed: true,
        });
      }
    }
  }

  return { swingHighs, swingLows };
}

/**
 * Pure deterministic 5M Swing Structure Engine.
 */
export function calculateSwingStructure(
  input: SwingStructureInput
): SwingStructureResult {
  const baseResult: SwingStructureResult = {
    status: "WAIT",
    direction: "NEUTRAL",
    primaryTimeframe: "5M",
    activeSwingHigh: null,
    activeSwingLow: null,
    stopReferencePrice: null,
    invalidationLevel: null,
    stopValidity: "NONE",
    stopRejectionReason: null,
    targetReferencePrice: null,
    targetValidity: "NONE",
    targetRejectionReason: null,
    structuralRisk: null,
    structuralReward: null,
    isStructurallyExecutable: false,
    reason: "Awaiting structural evaluation.",
  };

  const validSamples = (input.history || []).filter(
    (s) => Number.isFinite(s.timestamp) && Number.isFinite(s.price)
  );

  if (validSamples.length === 0 || !isFinitePositive(input.currentPrice)) {
    return {
      ...baseResult,
      status: "INSUFFICIENT_HISTORY",
      reason: "Price history or current price is unavailable.",
    };
  }

  const evaluationTime =
    input.evaluationTime ??
    validSamples[validSamples.length - 1].timestamp;

  const currentPrice = input.currentPrice;
  const entryPrice = isFinitePositive(input.entryPrice)
    ? input.entryPrice
    : currentPrice;

  const atr = isFinitePositive(input.atr) ? input.atr : 10.0;

  // 1. Build completed 5M bars
  const { completedBars } = buildFiveMinuteBars(validSamples, evaluationTime);

  if (completedBars.length < 5) {
    return {
      ...baseResult,
      status: "INSUFFICIENT_HISTORY",
      reason: `Insufficient completed 5M bars (${completedBars.length}/5 required).`,
    };
  }

  // 2. Detect confirmed 5M swings
  const { swingHighs, swingLows } = detectConfirmedSwings(
    completedBars,
    atr,
    evaluationTime
  );

  const activeSwingHigh =
    swingHighs.length > 0 ? swingHighs[swingHighs.length - 1] : null;
  const activeSwingLow =
    swingLows.length > 0 ? swingLows[swingLows.length - 1] : null;

  // 3. Direction & Regime Guards
  const direction = input.direction;
  const isSideways = input.marketRegime === "SIDEWAYS";
  const isTimeframeConflict = input.timeframeAlignment === "TIMEFRAME_CONFLICT";

  // Step 41 conflict check: if breakout direction is explicitly opposing
  const br = input.breakoutRetest;
  const isBreakoutConflict =
    (direction === "LONG" && br?.direction === "BEARISH") ||
    (direction === "SHORT" && br?.direction === "BULLISH");

  if (!direction || direction === null) {
    return {
      ...baseResult,
      status: "WAIT",
      activeSwingHigh,
      activeSwingLow,
      reason: "Underlying direction is neutral / unconfirmed.",
    };
  }

  const buffer = roundPrice(clamp(0.30 * atr, 2.0, 6.0));
  const minRisk = Math.max(4.0, 0.50 * atr);
  // atr is 1M ATR14 (~8-12 pts on NIFTY 50); 5M ATR scales ~sqrt(5)x (~2.24x).
  // 6.0 * 1M ATR ≈ 2.7 * 5M ATR, capped at 60 pts by default.
  // Allow relaxed structural risk when SNIPER_ARMED with high quality (>= 85).
  const isEarlyMomentumHighQuality =
    input.agreementState === "SNIPER_ARMED" &&
    typeof input.qualityScore === "number" &&
    input.qualityScore >= SWING_STRUCTURE_CONFIG.EARLY_MOMENTUM_MIN_QUALITY;
  const maxRiskCap = isEarlyMomentumHighQuality
    ? SWING_STRUCTURE_CONFIG.EARLY_MOMENTUM_MAX_RISK_CAP
    : SWING_STRUCTURE_CONFIG.MAX_RISK_CAP;
  const maxRiskMult = isEarlyMomentumHighQuality
    ? SWING_STRUCTURE_CONFIG.EARLY_MOMENTUM_MAX_RISK_ATR_MULT
    : SWING_STRUCTURE_CONFIG.MAX_RISK_ATR_MULT;
  const maxRisk = Math.min(maxRiskCap, maxRiskMult * atr);

  // ==========================================================
  // LONG / BUY STRUCTURE EVALUATION
  // ==========================================================
  if (direction === "LONG") {
    // A. Stop Loss Reference: Most recent confirmed swing low strictly below entryPrice
    const candidateLows = swingLows.filter((s) => s.price < entryPrice);
    const stopSwing = candidateLows.length > 0 ? candidateLows[candidateLows.length - 1] : null;

    let stopReferencePrice: number | null = null;
    let invalidationLevel: number | null = null;
    let structuralRisk: number | null = null;
    let stopValidity: SwingValidityStatus = "NONE";
    let stopRejectionReason: string | null = null;

    if (!stopSwing) {
      stopValidity = "NONE";
      stopRejectionReason = "No confirmed 5M swing low found below entry price.";
    } else if (stopSwing.ageSeconds > MAX_SWING_AGE_SECONDS) {
      stopReferencePrice = stopSwing.price;
      stopValidity = "EXPIRED";
      stopRejectionReason = `Swing low is stale (${stopSwing.ageSeconds}s > ${MAX_SWING_AGE_SECONDS}s).`;
    } else {
      stopReferencePrice = stopSwing.price;
      invalidationLevel = roundPrice(stopSwing.price - buffer);
      structuralRisk = roundPrice(entryPrice - invalidationLevel);

      // Check if price already closed at or below invalidation level in completed bars after swing
      const barsAfterSwing = completedBars.slice(stopSwing.barIndex + 1);
      const isBreached = barsAfterSwing.some((b) => b.close <= invalidationLevel!);

      if (isBreached || currentPrice <= invalidationLevel) {
        stopValidity = "INVALIDATED";
        stopRejectionReason = "Price breached structural invalidation level.";
      } else if (structuralRisk < minRisk) {
        stopValidity = "TOO_CLOSE";
        stopRejectionReason = `Structural risk (${structuralRisk.toFixed(2)} pts) below minimum (${minRisk.toFixed(2)} pts).`;
      } else if (structuralRisk > maxRisk) {
        stopValidity = "TOO_FAR";
        stopRejectionReason = `Structural risk (${structuralRisk.toFixed(2)} pts) exceeds maximum allowance (${maxRisk.toFixed(2)} pts).`;
      } else {
        stopValidity = "VALID";
      }
    }

    // B. Target Reference: NEAREST confirmed swing high strictly above entryPrice (min H where H > entryPrice)
    const candidateHighs = swingHighs.filter((s) => s.price > entryPrice);
    let targetSwing: ConfirmedSwing | null = null;
    if (candidateHighs.length > 0) {
      targetSwing = candidateHighs.reduce((min, cur) => (cur.price < min.price ? cur : min));
    }

    let targetReferencePrice: number | null = null;
    let structuralReward: number | null = null;
    let targetValidity: SwingValidityStatus = "NONE";
    let targetRejectionReason: string | null = null;

    if (!targetSwing) {
      targetValidity = "NONE";
      targetRejectionReason = "No confirmed 5M overhead swing high found above entry.";
    } else if (targetSwing.ageSeconds > MAX_SWING_AGE_SECONDS) {
      targetReferencePrice = targetSwing.price;
      targetValidity = "EXPIRED";
      targetRejectionReason = `Overhead swing high is stale (${targetSwing.ageSeconds}s > ${MAX_SWING_AGE_SECONDS}s).`;
    } else {
      targetReferencePrice = targetSwing.price;
      structuralReward = roundPrice(targetSwing.price - entryPrice);

      if (structuralReward <= 0) {
        targetValidity = "WRONG_SIDE";
        targetRejectionReason = "Target is on or below entry price.";
      } else if (structuralRisk !== null && structuralReward < 1.0 * structuralRisk) {
        targetValidity = "INSUFFICIENT_REWARD";
        targetRejectionReason = `Structural reward (${structuralReward.toFixed(2)} pts) < 1.0R risk (${structuralRisk.toFixed(2)} pts).`;
      } else {
        targetValidity = "VALID";
      }
    }

    const isStructurallyExecutable =
      stopValidity === "VALID" &&
      !isSideways &&
      !isTimeframeConflict &&
      !isBreakoutConflict;

    let status: SwingStructureResult["status"] = "CONFIRMED";
    let reason = "";

    if (isSideways) {
      status = "WAIT";
      reason = "WAIT — market regime is SIDEWAYS. Structural trade execution blocked.";
    } else if (isTimeframeConflict || isBreakoutConflict) {
      status = "WAIT";
      reason = "WAIT — directional conflict with higher timeframe or Step 41 breakout.";
    } else if (stopValidity === "INVALIDATED") {
      status = "INVALIDATED";
      reason = "INVALIDATED — price closed below structural invalidation boundary.";
    } else if (isStructurallyExecutable) {
      status = "CONFIRMED";
      reason = `LONG structure confirmed. SL Ref: ${stopReferencePrice?.toFixed(2)} (Inval: ${invalidationLevel?.toFixed(2)}), Target: ${targetReferencePrice?.toFixed(2) ?? "1.5R/2.5R Fallback"}.`;
    } else {
      status = "WAIT";
      reason = `WAIT — structural setup not executable (${stopRejectionReason ?? "Awaiting valid structure"}).`;
    }

    return {
      status,
      direction: "LONG",
      primaryTimeframe: "5M",
      activeSwingHigh,
      activeSwingLow,
      stopReferencePrice,
      invalidationLevel,
      stopValidity,
      stopRejectionReason,
      targetReferencePrice,
      targetValidity,
      targetRejectionReason,
      structuralRisk: stopValidity === "VALID" ? structuralRisk : null,
      structuralReward: targetValidity === "VALID" ? structuralReward : null,
      isStructurallyExecutable,
      reason,
    };
  }

  // ==========================================================
  // SHORT / SELL STRUCTURE EVALUATION
  // ==========================================================
  if (direction === "SHORT") {
    // A. Stop Loss Reference: Most recent confirmed swing high strictly above entryPrice
    const candidateHighs = swingHighs.filter((s) => s.price > entryPrice);
    const stopSwing = candidateHighs.length > 0 ? candidateHighs[candidateHighs.length - 1] : null;

    let stopReferencePrice: number | null = null;
    let invalidationLevel: number | null = null;
    let structuralRisk: number | null = null;
    let stopValidity: SwingValidityStatus = "NONE";
    let stopRejectionReason: string | null = null;

    if (!stopSwing) {
      stopValidity = "NONE";
      stopRejectionReason = "No confirmed 5M swing high found above entry price.";
    } else if (stopSwing.ageSeconds > MAX_SWING_AGE_SECONDS) {
      stopReferencePrice = stopSwing.price;
      stopValidity = "EXPIRED";
      stopRejectionReason = `Swing high is stale (${stopSwing.ageSeconds}s > ${MAX_SWING_AGE_SECONDS}s).`;
    } else {
      stopReferencePrice = stopSwing.price;
      invalidationLevel = roundPrice(stopSwing.price + buffer);
      structuralRisk = roundPrice(invalidationLevel - entryPrice);

      // Check if price closed at or above invalidation level in completed bars after swing
      const barsAfterSwing = completedBars.slice(stopSwing.barIndex + 1);
      const isBreached = barsAfterSwing.some((b) => b.close >= invalidationLevel!);

      if (isBreached || currentPrice >= invalidationLevel) {
        stopValidity = "INVALIDATED";
        stopRejectionReason = "Price breached structural invalidation level.";
      } else if (structuralRisk < minRisk) {
        stopValidity = "TOO_CLOSE";
        stopRejectionReason = `Structural risk (${structuralRisk.toFixed(2)} pts) below minimum (${minRisk.toFixed(2)} pts).`;
      } else if (structuralRisk > maxRisk) {
        stopValidity = "TOO_FAR";
        stopRejectionReason = `Structural risk (${structuralRisk.toFixed(2)} pts) exceeds maximum allowance (${maxRisk.toFixed(2)} pts).`;
      } else {
        stopValidity = "VALID";
      }
    }

    // B. Target Reference: NEAREST confirmed swing low strictly below entryPrice (max L where L < entryPrice)
    const candidateLows = swingLows.filter((s) => s.price < entryPrice);
    let targetSwing: ConfirmedSwing | null = null;
    if (candidateLows.length > 0) {
      targetSwing = candidateLows.reduce((max, cur) => (cur.price > max.price ? cur : max));
    }

    let targetReferencePrice: number | null = null;
    let structuralReward: number | null = null;
    let targetValidity: SwingValidityStatus = "NONE";
    let targetRejectionReason: string | null = null;

    if (!targetSwing) {
      targetValidity = "NONE";
      targetRejectionReason = "No confirmed 5M downside swing low found below entry.";
    } else if (targetSwing.ageSeconds > MAX_SWING_AGE_SECONDS) {
      targetReferencePrice = targetSwing.price;
      targetValidity = "EXPIRED";
      targetRejectionReason = `Downside swing low is stale (${targetSwing.ageSeconds}s > ${MAX_SWING_AGE_SECONDS}s).`;
    } else {
      targetReferencePrice = targetSwing.price;
      structuralReward = roundPrice(entryPrice - targetSwing.price);

      if (structuralReward <= 0) {
        targetValidity = "WRONG_SIDE";
        targetRejectionReason = "Target is on or above entry price.";
      } else if (structuralRisk !== null && structuralReward < 1.0 * structuralRisk) {
        targetValidity = "INSUFFICIENT_REWARD";
        targetRejectionReason = `Structural reward (${structuralReward.toFixed(2)} pts) < 1.0R risk (${structuralRisk.toFixed(2)} pts).`;
      } else {
        targetValidity = "VALID";
      }
    }

    const isStructurallyExecutable =
      stopValidity === "VALID" &&
      !isSideways &&
      !isTimeframeConflict &&
      !isBreakoutConflict;

    let status: SwingStructureResult["status"] = "CONFIRMED";
    let reason = "";

    if (isSideways) {
      status = "WAIT";
      reason = "WAIT — market regime is SIDEWAYS. Structural trade execution blocked.";
    } else if (isTimeframeConflict || isBreakoutConflict) {
      status = "WAIT";
      reason = "WAIT — directional conflict with higher timeframe or Step 41 breakout.";
    } else if (stopValidity === "INVALIDATED") {
      status = "INVALIDATED";
      reason = "INVALIDATED — price closed above structural invalidation boundary.";
    } else if (isStructurallyExecutable) {
      status = "CONFIRMED";
      reason = `SHORT structure confirmed. SL Ref: ${stopReferencePrice?.toFixed(2)} (Inval: ${invalidationLevel?.toFixed(2)}), Target: ${targetReferencePrice?.toFixed(2) ?? "1.5R/2.5R Fallback"}.`;
    } else {
      status = "WAIT";
      reason = `WAIT — structural setup not executable (${stopRejectionReason ?? "Awaiting valid structure"}).`;
    }

    return {
      status,
      direction: "SHORT",
      primaryTimeframe: "5M",
      activeSwingHigh,
      activeSwingLow,
      stopReferencePrice,
      invalidationLevel,
      stopValidity,
      stopRejectionReason,
      targetReferencePrice,
      targetValidity,
      targetRejectionReason,
      structuralRisk: stopValidity === "VALID" ? structuralRisk : null,
      structuralReward: targetValidity === "VALID" ? structuralReward : null,
      isStructurallyExecutable,
      reason,
    };
  }

  return baseResult;
}
