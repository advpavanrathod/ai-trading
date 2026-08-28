// PAVAN AI — SNIPER ENTRY TRIGGER & EXECUTION ENGINE (STEP 38)
// Analysis only: evaluates precise entry triggers and execution states without placing orders.
// Consumes the frozen outputs of Steps 32–37.

import type {
  PriceActionResult,
  PriceActionBias,
  PriceActionMarketRegime,
  TimeframeAlignment,
} from "./priceActionEngine";

import type {
  SignalQualityResult,
  SignalGrade,
  SignalQualityStatus,
} from "./signalQualityEngine";

import type { FourLegConfirmationResult } from "./fourLegConfirmationEngine";
import type { FourLegTransitionResult } from "./fourLegTransitionEngine";
import type { OiRow } from "../types";

export type SniperEntryStateEnum =
  | "ENTRY_TRIGGERED"
  | "ENTRY_ARMED"
  | "MONITORING"
  | "WAIT";

export type SniperEntryAction = "BUY_CE" | "BUY_PE" | "WAIT";

export type SniperEntryState = {
  lastTriggeredAt: number | null;
  lastTriggeredPrice: number | null;
  lastTriggeredDirection: "BULLISH" | "BEARISH" | null;
};

export type SniperEntryInput = {
  // Overall NIFTY OI Bias
  overallBias: PriceActionBias;
  confidence: number;
  marketState?: string | null;

  // Step 36 Price Action Result (Required)
  priceAction: PriceActionResult;

  // Step 37 Signal Quality Result (Required)
  signalQuality: SignalQualityResult;

  // Four-Leg Core Confirmation (Optional / Available)
  fourLegConfirmation?: FourLegConfirmationResult | null;

  // Four-Leg Transition (Optional / Available)
  fourLegTransition?: FourLegTransitionResult | null;

  // Market Session (Optional / Available)
  marketSession?: {
    session: "CLOSED" | "PRE_OPEN" | "LIVE" | "POST_MARKET";
    isLive: boolean;
  } | null;

  // Caller-owned state for duplicate-trigger protection
  entryStateMemory?: SniperEntryState | null;

  // Optional execution context
  timestamp?: number | null;
  currentPrice?: number | null;
  rows?: OiRow[];
  atmStrike?: number | null;
};

export type SniperEntryResult = {
  entryState: SniperEntryStateEnum;
  action: SniperEntryAction;
  direction: "BULLISH" | "BEARISH" | "NEUTRAL";
  trigger: string;
  entryQualification: string;
  reason: string;
  hardBlockReason: string | null;
  score: number;
  grade: SignalGrade;
  signalQualityStatus: SignalQualityStatus;
  breakout: boolean;
  breakdown: boolean;
  oneMinDirection: PriceActionBias;
  fiveMinDirection: PriceActionBias;
  fifteenMinDirection: PriceActionBias;
  timeframeAlignment: TimeframeAlignment;
  fourLegDirection: string;
  cooldownRemainingSeconds: number;
  isSniperReady: boolean;
  is1MPullback: boolean;
  isDuplicateTrigger: boolean;
  confirmations: {
    marketLive: boolean;
    oiConfirmed: boolean;
    priceActionConfirmed: boolean;
    regimeTrending: boolean;
    noCooldown: boolean;
    noTimeframeConflict: boolean;
    signalQualityQualified: boolean;
    fourLegAligned: boolean;
    oneMinExecutionTrigger: boolean;
    breakoutConfirmed: boolean;
  };
};

/**
 * Update caller-owned sniper entry memory state.
 */
export function getNextSniperEntryState(
  result: SniperEntryResult,
  currentState: SniperEntryState | null | undefined,
  timestamp: number,
  currentPrice: number | null
): SniperEntryState | null {
  if (result.entryState !== "ENTRY_TRIGGERED" || result.direction === "NEUTRAL") {
    return currentState ?? null;
  }
  return {
    lastTriggeredAt: timestamp,
    lastTriggeredPrice: currentPrice,
    lastTriggeredDirection: result.direction,
  };
}

/**
 * Main Step 38 Sniper Entry Engine
 */
export function calculateSniperEntry(
  input: SniperEntryInput
): SniperEntryResult {
  const {
    overallBias,
    confidence,
    priceAction,
    signalQuality,
    fourLegConfirmation,
    marketSession,
    entryStateMemory,
    timestamp,
  } = input;

  const fourLegDir = fourLegConfirmation?.direction ?? "NONE";

  const defaultResult = (
    hardBlockReason: string,
    reason: string
  ): SniperEntryResult => ({
    entryState: "WAIT",
    action: "WAIT",
    direction: "NEUTRAL",
    trigger: "NONE",
    entryQualification: "BLOCKED",
    reason,
    hardBlockReason,
    score: signalQuality?.score ?? 0,
    grade: signalQuality?.grade ?? "WAIT",
    signalQualityStatus: signalQuality?.status ?? "WAIT",
    breakout: priceAction?.breakout ?? false,
    breakdown: priceAction?.breakdown ?? false,
    oneMinDirection: priceAction?.oneMinDirection ?? "NEUTRAL",
    fiveMinDirection: priceAction?.fiveMinDirection ?? "NEUTRAL",
    fifteenMinDirection: priceAction?.fifteenMinDirection ?? "NEUTRAL",
    timeframeAlignment: priceAction?.timeframeAlignment ?? "NEUTRAL",
    fourLegDirection: fourLegDir,
    cooldownRemainingSeconds: priceAction?.cooldownRemainingSeconds ?? 0,
    isSniperReady: false,
    is1MPullback: signalQuality?.is1MPullback ?? false,
    isDuplicateTrigger: false,
    confirmations: {
      marketLive: marketSession?.isLive ?? true,
      oiConfirmed: overallBias !== "NEUTRAL",
      priceActionConfirmed: priceAction?.status === "CONFIRMED",
      regimeTrending: priceAction?.marketRegime === "TRENDING",
      noCooldown: (priceAction?.cooldownRemainingSeconds ?? 0) === 0,
      noTimeframeConflict: priceAction?.timeframeAlignment !== "TIMEFRAME_CONFLICT",
      signalQualityQualified: signalQuality?.grade !== "WAIT" && signalQuality?.status !== "WAIT",
      fourLegAligned: fourLegDir !== "NONE" && fourLegDir === overallBias,
      oneMinExecutionTrigger: false,
      breakoutConfirmed: (overallBias === "BULLISH" && !!priceAction?.breakout) || (overallBias === "BEARISH" && !!priceAction?.breakdown),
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
      "WAIT — Neutral OI bias cannot support a sniper entry."
    );
  }

  // ----------------------------------------------------------
  // HARD SAFETY GATE #3: Step 36 Price Action Confirmation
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

  // ----------------------------------------------------------
  // HARD SAFETY GATE #7: Step 37 Signal Quality Check
  // ----------------------------------------------------------
  if (!signalQuality || signalQuality.status === "WAIT" || signalQuality.grade === "WAIT") {
    return defaultResult(
      `WAIT — Signal quality blocked: ${signalQuality?.reason ?? "WAIT"}`,
      signalQuality?.reason ?? "WAIT — Signal quality qualification failed."
    );
  }

  // ----------------------------------------------------------
  // HARD SAFETY GATE #8: Four-Leg Core Disagreement Check
  // If four-leg confirmation exists and actively opposes the trade direction, block entry.
  // ----------------------------------------------------------
  if (
    fourLegConfirmation &&
    fourLegConfirmation.direction !== "NEUTRAL" &&
    fourLegConfirmation.direction !== "MIXED" &&
    fourLegConfirmation.direction !== "INSUFFICIENT" &&
    fourLegConfirmation.direction !== overallBias
  ) {
    return defaultResult(
      `WAIT — Four-leg core structure (${fourLegConfirmation.direction}) opposes ${overallBias} bias.`,
      `WAIT — Four core option legs point ${fourLegConfirmation.direction}, disagreeing with ${overallBias} setup.`
    );
  }

  // ==========================================================
  // HARD SAFETY GATES PASSED — EVALUATE SNIPER ENTRY STATE
  // ==========================================================

  const is1MPullback =
    (overallBias === "BULLISH" && priceAction.oneMinDirection === "BEARISH") ||
    (overallBias === "BEARISH" && priceAction.oneMinDirection === "BULLISH");

  const breakoutConfirmed =
    (overallBias === "BULLISH" && !!priceAction.breakout) ||
    (overallBias === "BEARISH" && !!priceAction.breakdown);

  const oneMinExecutionTrigger =
    (overallBias === "BULLISH" && priceAction.oneMinDirection === "BULLISH") ||
    (overallBias === "BEARISH" && priceAction.oneMinDirection === "BEARISH");

  const fourLegAligned =
    fourLegConfirmation !== null &&
    fourLegConfirmation !== undefined &&
    fourLegConfirmation.direction === overallBias &&
    fourLegConfirmation.availableLegs === 4;

  const action: SniperEntryAction = overallBias === "BULLISH" ? "BUY_CE" : "BUY_PE";

  const confirmations = {
    marketLive: true,
    oiConfirmed: true,
    priceActionConfirmed: true,
    regimeTrending: true,
    noCooldown: true,
    noTimeframeConflict: true,
    signalQualityQualified: signalQuality.grade !== "WAIT",
    fourLegAligned,
    oneMinExecutionTrigger,
    breakoutConfirmed,
  };

  // ----------------------------------------------------------
  // STATE 1: MONITORING (1M Pullback or Grade C)
  // ----------------------------------------------------------
  if (is1MPullback) {
    return {
      entryState: "MONITORING",
      action: "WAIT",
      direction: overallBias,
      trigger: "1M Pullback Active",
      entryQualification: "PULLBACK_ABSORPTION",
      reason: `${overallBias} (Grade ${signalQuality.grade}, Score ${signalQuality.score}) — 15M+5M trend intact; 1M pullback in progress. Waiting for 1M trigger reversal to arm sniper.`,
      hardBlockReason: null,
      score: signalQuality.score,
      grade: signalQuality.grade,
      signalQualityStatus: signalQuality.status,
      breakout: priceAction.breakout,
      breakdown: priceAction.breakdown,
      oneMinDirection: priceAction.oneMinDirection,
      fiveMinDirection: priceAction.fiveMinDirection,
      fifteenMinDirection: priceAction.fifteenMinDirection,
      timeframeAlignment: priceAction.timeframeAlignment,
      fourLegDirection: fourLegDir,
      cooldownRemainingSeconds: priceAction.cooldownRemainingSeconds,
      isSniperReady: false,
      is1MPullback: true,
      isDuplicateTrigger: false,
      confirmations,
    };
  }

  if (signalQuality.grade === "C" || signalQuality.score < 65) {
    return {
      entryState: "MONITORING",
      action: "WAIT",
      direction: overallBias,
      trigger: "Sub-Optimal Score",
      entryQualification: "MONITORING_SETUP",
      reason: `${overallBias} (Grade ${signalQuality.grade}, Score ${signalQuality.score}) — Base conditions met, but setup lacks strong momentum or breakout catalysts.`,
      hardBlockReason: null,
      score: signalQuality.score,
      grade: signalQuality.grade,
      signalQualityStatus: signalQuality.status,
      breakout: priceAction.breakout,
      breakdown: priceAction.breakdown,
      oneMinDirection: priceAction.oneMinDirection,
      fiveMinDirection: priceAction.fiveMinDirection,
      fifteenMinDirection: priceAction.fifteenMinDirection,
      timeframeAlignment: priceAction.timeframeAlignment,
      fourLegDirection: fourLegDir,
      cooldownRemainingSeconds: priceAction.cooldownRemainingSeconds,
      isSniperReady: false,
      is1MPullback: false,
      isDuplicateTrigger: false,
      confirmations,
    };
  }

  // ----------------------------------------------------------
  // STATE 2: ENTRY_ARMED (1M Neutral / Transition)
  // ----------------------------------------------------------
  if (!oneMinExecutionTrigger && !breakoutConfirmed) {
    return {
      entryState: "ENTRY_ARMED",
      action: "WAIT",
      direction: overallBias,
      trigger: "1M Execution Trigger Pending",
      entryQualification: "SETUP_ARMED",
      reason: `ARMED ${action} (Grade ${signalQuality.grade}, Score ${signalQuality.score}) — 15M context and 5M momentum are primed. Waiting for 1M directional thrust or breakout trigger.`,
      hardBlockReason: null,
      score: signalQuality.score,
      grade: signalQuality.grade,
      signalQualityStatus: signalQuality.status,
      breakout: priceAction.breakout,
      breakdown: priceAction.breakdown,
      oneMinDirection: priceAction.oneMinDirection,
      fiveMinDirection: priceAction.fiveMinDirection,
      fifteenMinDirection: priceAction.fifteenMinDirection,
      timeframeAlignment: priceAction.timeframeAlignment,
      fourLegDirection: fourLegDir,
      cooldownRemainingSeconds: priceAction.cooldownRemainingSeconds,
      isSniperReady: false,
      is1MPullback: false,
      isDuplicateTrigger: false,
      confirmations,
    };
  }

  // ----------------------------------------------------------
  // STATE 3: ENTRY_TRIGGERED (Execution Trigger Confirmed)
  // ----------------------------------------------------------
  const isDuplicateTrigger =
    !!entryStateMemory &&
    typeof timestamp === "number" &&
    entryStateMemory.lastTriggeredAt === timestamp &&
    entryStateMemory.lastTriggeredDirection === overallBias;

  const triggerType = breakoutConfirmed
    ? "Range Breakout Thrust"
    : "3-Way MTF Alignment (15M+5M+1M)";

  const triggerReason = `${action} TRIGGERED (Grade ${signalQuality.grade}, Score ${signalQuality.score}) — Confluence of OI (${confidence}%), 15M context, 5M momentum, and ${triggerType}.`;

  return {
    entryState: "ENTRY_TRIGGERED",
    action,
    direction: overallBias,
    trigger: triggerType,
    entryQualification: signalQuality.grade === "A+" ? "A+_SNIPER_EXECUTION" : "A_SNIPER_EXECUTION",
    reason: triggerReason,
    hardBlockReason: null,
    score: signalQuality.score,
    grade: signalQuality.grade,
    signalQualityStatus: signalQuality.status,
    breakout: priceAction.breakout,
    breakdown: priceAction.breakdown,
    oneMinDirection: priceAction.oneMinDirection,
    fiveMinDirection: priceAction.fiveMinDirection,
    fifteenMinDirection: priceAction.fifteenMinDirection,
    timeframeAlignment: priceAction.timeframeAlignment,
    fourLegDirection: fourLegDir,
    cooldownRemainingSeconds: priceAction.cooldownRemainingSeconds,
    isSniperReady: true,
    is1MPullback: false,
    isDuplicateTrigger,
    confirmations,
  };
}
