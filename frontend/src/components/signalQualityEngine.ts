// PAVAN AI — SIGNAL QUALITY & SNIPER ENTRY QUALIFICATION ENGINE (STEP 37)
// Analysis only: evaluates signal quality and entry timing without placing trades or overriding Step 36.
// Hierarchy: Step 36 MTF Price Action + OI Bias + Breakout + 4-Leg Core Synchronization.

import type {
  PriceActionResult,
  PriceActionBias,
  PriceActionMarketRegime,
  TimeframeAlignment,
} from "./priceActionEngine";

import type { FourLegConfirmationResult } from "./fourLegConfirmationEngine";
import type { FourLegTransitionResult } from "./fourLegTransitionEngine";
import type { DualVwapConfirmation, OiRow, StraddleMonitor } from "../types";

export type SignalGrade = "A+" | "A" | "B" | "C" | "WAIT";

export type SignalQualityStatus =
  | "SNIPER_READY"
  | "QUALIFIED"
  | "MONITORING"
  | "WAIT";

export type SignalQualityBias = "BULLISH" | "BEARISH" | "NEUTRAL";

export type SignalQualityInput = {
  // Overall NIFTY OI Bias
  overallBias: PriceActionBias;
  confidence: number;
  marketState?: string | null;
  activeContracts?: number;

  // Step 36 Price Action Result (Required)
  priceAction: PriceActionResult;

  // Four-Leg Core Confirmation (Optional / Available)
  fourLegConfirmation?: FourLegConfirmationResult | null;

  // Four-Leg Transition (Optional / Available)
  fourLegTransition?: FourLegTransitionResult | null;

  // Market Session (Optional / Available)
  marketSession?: {
    session: "CLOSED" | "PRE_OPEN" | "LIVE" | "POST_MARKET";
    isLive: boolean;
  } | null;

  // Raw option chain rows (Optional / Available)
  rows?: OiRow[];
  atmStrike?: number | null;

  // Dual-VWAP & Straddle Decay gates (Optional / Available)
  dualVwapConfirmation?: DualVwapConfirmation | null;
  straddleMonitor?: StraddleMonitor | null;
};

export type SignalQualityResult = {
  status: SignalQualityStatus;
  grade: SignalGrade;
  score: number;
  bias: SignalQualityBias;
  reason: string;
  hardBlockReason: string | null;
  timeframeAlignment: TimeframeAlignment;
  marketRegime: PriceActionMarketRegime;
  breakout: boolean;
  breakdown: boolean;
  isSniperReady: boolean;
  is1MPullback: boolean;
  scoreBreakdown: {
    base: number;
    timeframeAlignment: number;
    oiConfidence: number;
    breakout: number;
    fourLeg: number;
    total: number;
  };
  confirmations: {
    hardGatesPassed: boolean;
    oiConfirmed: boolean;
    mtfStrong: boolean;
    breakoutConfirmed: boolean;
    fourLegConfirmed: boolean;
  };
};

// ============================================================
// SCORING CONFIGURATION
// ============================================================

export const SIGNAL_QUALITY_CONFIG = {
  BASE_CONFIRMED_SCORE: 50,

  // MTF weights (max 20)
  MTF_STRONG_ALIGNMENT: 20,
  MTF_NEUTRAL_1M_ALIGNMENT: 14,
  MTF_PULLBACK_1M_ALIGNMENT: 10,

  // OI Confidence weights (max 15)
  OI_HIGH_CONFIDENCE_WITH_STATE: 15,
  OI_HIGH_CONFIDENCE: 12,
  OI_MODERATE_CONFIDENCE: 8,
  OI_MINIMUM_CONFIDENCE: 5,

  // Breakout weights (max 10)
  BREAKOUT_CONFIRMED: 10,

  // Four-Leg weights (max 5)
  FOUR_LEG_ALL_CONFIRMED: 5,

  // Grade thresholds
  GRADE_A_PLUS_MIN_SCORE: 90,
  GRADE_A_MIN_SCORE: 80,
  GRADE_B_MIN_SCORE: 65,
  GRADE_C_MIN_SCORE: 50,
};

// ============================================================
// MAIN SIGNAL QUALITY ENGINE
// ============================================================

export function calculateSignalQuality(
  input: SignalQualityInput
): SignalQualityResult {
  const {
    overallBias,
    confidence,
    marketState,
    priceAction,
    fourLegConfirmation,
    marketSession,
  } = input;

  const defaultResult = (
    hardBlockReason: string,
    reason: string
  ): SignalQualityResult => ({
    status: "WAIT",
    grade: "WAIT",
    score: 0,
    bias: "NEUTRAL",
    reason,
    hardBlockReason,
    timeframeAlignment: priceAction?.timeframeAlignment ?? "NEUTRAL",
    marketRegime: priceAction?.marketRegime ?? "WARMING_UP",
    breakout: priceAction?.breakout ?? false,
    breakdown: priceAction?.breakdown ?? false,
    isSniperReady: false,
    is1MPullback: false,
    scoreBreakdown: {
      base: 0,
      timeframeAlignment: 0,
      oiConfidence: 0,
      breakout: 0,
      fourLeg: 0,
      total: 0,
    },
    confirmations: {
      hardGatesPassed: false,
      oiConfirmed: false,
      mtfStrong: false,
      breakoutConfirmed: false,
      fourLegConfirmed: false,
    },
  });

  // ----------------------------------------------------------
  // HARD SAFETY GATE #1: Market Session Check
  // ----------------------------------------------------------
  if (marketSession && !marketSession.isLive) {
    return defaultResult(
      `WAIT — Market session is not live (${marketSession.session}).`,
      `WAIT — Market is currently ${marketSession.session.toLowerCase().replace("_", " ")}.`
    );
  }

  // ----------------------------------------------------------
  // HARD SAFETY GATE #2: Directional OI Bias Check
  // ----------------------------------------------------------
  if (overallBias === "NEUTRAL") {
    return defaultResult(
      "WAIT — No directional OI bias.",
      "WAIT — Neutral OI bias provides no directional conviction."
    );
  }

  // ----------------------------------------------------------
  // HARD SAFETY GATE #3: Price Action Confirmation Check
  // ----------------------------------------------------------
  if (!priceAction || priceAction.status !== "CONFIRMED" || priceAction.bias !== overallBias) {
    const detail = priceAction?.reason?.startsWith("WAIT")
      ? priceAction.reason
      : `Price action is ${priceAction?.status ?? "UNAVAILABLE"} (${priceAction?.bias ?? "NONE"})`;
    return defaultResult(
      `WAIT — Price action not confirmed: ${detail}`,
      `WAIT — ${detail}`
    );
  }

  // ----------------------------------------------------------
  // HARD SAFETY GATE #4: Market Regime Check
  // ----------------------------------------------------------
  if (priceAction.marketRegime === "SIDEWAYS") {
    return defaultResult(
      "WAIT — Market regime is sideways/choppy.",
      `WAIT — Sideways market regime (${priceAction.rangeSize ? `${priceAction.rangeSize.toFixed(1)} pt range` : "chop"}).`
    );
  }

  // ----------------------------------------------------------
  // HARD SAFETY GATE #5: Timeframe Conflict Check
  // ----------------------------------------------------------
  if (priceAction.timeframeAlignment === "TIMEFRAME_CONFLICT") {
    return defaultResult(
      "WAIT — Timeframe conflict between 15M context and 5M momentum.",
      "WAIT — 15M directional context and 5M momentum disagree."
    );
  }

  // ----------------------------------------------------------
  // HARD SAFETY GATE #6: Reversal Cooldown Check
  // ----------------------------------------------------------
  if (priceAction.cooldownRemainingSeconds > 0) {
    const minutesLeft = Math.ceil(priceAction.cooldownRemainingSeconds / 60);
    return defaultResult(
      `WAIT — Reversal cooldown active (${minutesLeft}m remaining).`,
      `WAIT — Opposite directional flip cooldown active for ${minutesLeft} more minute(s).`
    );
  }

  // ==========================================================
  // HARD SAFETY GATES PASSED — CALCULATE SIGNAL QUALITY SCORE
  // ==========================================================

  let mtfScore = 0;
  const is1MPullback =
    (overallBias === "BULLISH" && priceAction.oneMinDirection === "BEARISH") ||
    (overallBias === "BEARISH" && priceAction.oneMinDirection === "BULLISH");

  const mtfStrong =
    (overallBias === "BULLISH" && priceAction.timeframeAlignment === "STRONG_BULLISH") ||
    (overallBias === "BEARISH" && priceAction.timeframeAlignment === "STRONG_BEARISH");

  if (mtfStrong) {
    mtfScore = SIGNAL_QUALITY_CONFIG.MTF_STRONG_ALIGNMENT; // 20
  } else if (priceAction.oneMinDirection === "NEUTRAL") {
    mtfScore = SIGNAL_QUALITY_CONFIG.MTF_NEUTRAL_1M_ALIGNMENT; // 14
  } else if (is1MPullback) {
    mtfScore = SIGNAL_QUALITY_CONFIG.MTF_PULLBACK_1M_ALIGNMENT; // 10
  }

  // OI Confidence & Market State Score (up to 15)
  let oiScore = 0;
  const isStateAligned =
    (overallBias === "BULLISH" && marketState === "STRONG_BULLISH") ||
    (overallBias === "BEARISH" && marketState === "STRONG_BEARISH");

  if (confidence >= 70 && isStateAligned) {
    oiScore = SIGNAL_QUALITY_CONFIG.OI_HIGH_CONFIDENCE_WITH_STATE; // 15
  } else if (confidence >= 70) {
    oiScore = SIGNAL_QUALITY_CONFIG.OI_HIGH_CONFIDENCE; // 12
  } else if (confidence >= 50) {
    oiScore = SIGNAL_QUALITY_CONFIG.OI_MODERATE_CONFIDENCE; // 8
  } else if (confidence >= 35) {
    oiScore = SIGNAL_QUALITY_CONFIG.OI_MINIMUM_CONFIDENCE; // 5
  }

  // Breakout / Breakdown Score (up to 10)
  let breakoutScore = 0;
  const breakoutConfirmed =
    (overallBias === "BULLISH" && priceAction.breakout) ||
    (overallBias === "BEARISH" && priceAction.breakdown);

  if (breakoutConfirmed) {
    breakoutScore = SIGNAL_QUALITY_CONFIG.BREAKOUT_CONFIRMED; // 10
  }

  // Four-Leg Confirmation Score (up to 5)
  let fourLegScore = 0;
  const fourLegConfirmed =
    fourLegConfirmation !== null &&
    fourLegConfirmation !== undefined &&
    fourLegConfirmation.direction === overallBias &&
    fourLegConfirmation.availableLegs === 4;

  if (fourLegConfirmed) {
    fourLegScore = SIGNAL_QUALITY_CONFIG.FOUR_LEG_ALL_CONFIRMED; // 5
  }

  const baseScore = SIGNAL_QUALITY_CONFIG.BASE_CONFIRMED_SCORE; // 50
  const totalScore = Math.min(
    100,
    Math.max(0, baseScore + mtfScore + oiScore + breakoutScore + fourLegScore)
  );

  // Determine Grade and Status
  let grade: SignalGrade = "C";
  let status: SignalQualityStatus = "MONITORING";
  let isSniperReady = false;

  if (totalScore >= SIGNAL_QUALITY_CONFIG.GRADE_A_PLUS_MIN_SCORE) {
    grade = "A+";
    status = "SNIPER_READY";
    isSniperReady = true;
  } else if (totalScore >= SIGNAL_QUALITY_CONFIG.GRADE_A_MIN_SCORE) {
    grade = "A";
    status = "QUALIFIED";
    if (mtfStrong && confidence >= 60) {
      status = "SNIPER_READY";
      isSniperReady = true;
    }
  } else if (totalScore >= SIGNAL_QUALITY_CONFIG.GRADE_B_MIN_SCORE) {
    grade = "B";
    status = is1MPullback ? "MONITORING" : "QUALIFIED";
  } else {
    grade = "C";
    status = "MONITORING";
  }

  // Construct comprehensive explainable reason
  let reason = "";
  const dualVwapBlocked =
    input.dualVwapConfirmation !== undefined &&
    input.dualVwapConfirmation !== null &&
    input.dualVwapConfirmation.status !== "PASS";
  const straddleBlocked = Boolean(input.straddleMonitor?.isBlocked);

  if (isSniperReady && (dualVwapBlocked || straddleBlocked)) {
    isSniperReady = false;
    status = "QUALIFIED";
  }

  if (isSniperReady) {
    reason = `${overallBias} (Grade ${grade}, Score ${totalScore}) — Flawless alignment across OI (${confidence}%), 15M context, 5M momentum and 1M flow${breakoutConfirmed ? " with range breakout confirmation" : ""}.`;
  } else if (dualVwapBlocked || straddleBlocked) {
    const blocks: string[] = [];
    if (dualVwapBlocked && input.dualVwapConfirmation) {
      blocks.push(input.dualVwapConfirmation.reason);
    }
    if (straddleBlocked && input.straddleMonitor) {
      blocks.push(input.straddleMonitor.reason);
    }
    reason = `${overallBias} (Grade ${grade}, Score ${totalScore}) — Sniper Ready gated: ${blocks.join(" | ")}`;
  } else if (is1MPullback) {
    reason = `${overallBias} (Grade ${grade}, Score ${totalScore}) — Higher-timeframe 15M+5M aligned; 1M pullback in progress. Monitor for 1M trigger alignment.`;
  } else if (grade === "A" || grade === "B") {
    reason = `${overallBias} (Grade ${grade}, Score ${totalScore}) — Strong ${overallBias.toLowerCase()} structure; qualified setup with solid timeframe support.`;
  } else {
    reason = `${overallBias} (Grade ${grade}, Score ${totalScore}) — Base confirmation met; waiting for stronger momentum or breakout catalysts.`;
  }

  return {
    status,
    grade,
    score: totalScore,
    bias: overallBias,
    reason,
    hardBlockReason: null,
    timeframeAlignment: priceAction.timeframeAlignment,
    marketRegime: priceAction.marketRegime,
    breakout: priceAction.breakout,
    breakdown: priceAction.breakdown,
    isSniperReady,
    is1MPullback,
    scoreBreakdown: {
      base: baseScore,
      timeframeAlignment: mtfScore,
      oiConfidence: oiScore,
      breakout: breakoutScore,
      fourLeg: fourLegScore,
      total: totalScore,
    },
    confirmations: {
      hardGatesPassed: true,
      oiConfirmed: confidence >= 50,
      mtfStrong,
      breakoutConfirmed,
      fourLegConfirmed,
    },
  };
}
