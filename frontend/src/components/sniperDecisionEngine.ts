import type { DualVwapConfirmation, StraddleMonitor } from "../types";
import type { AgreementState, SniperAgreementResult, LiquidityAssessment } from "./sniperAgreementEngine";
import type {
  SniperQualityResult,
} from "./sniperQualityEngine";
import type { SniperExecutionResult } from "./sniperExecutionEngine";
import type { OptionExecutionResult } from "./optionExecutionEngine";

import {
  SniperTriggerResult,
  type TriggerType,
} from "./sniperTriggerEngine";

export type SniperDecisionState =
  | "TRADE_READY"
  | "WAIT"
  | "AVOID"
  | "DATA_NOT_READY";

export type SniperDecisionDirection =
  | "LONG"
  | "SHORT"
  | null;

export const EARLY_MOMENTUM_CONFIG = {
  /** Allow SNIPER_ARMED + triggerReady entries even when Spot regime is still SIDEWAYS. */
  DUAL_VWAP_SIDEWAYS_BYPASS_ENABLED: true,
  /** Minimum quality score required to bypass the Dual-VWAP SIDEWAYS chop filter. */
  MIN_QUALITY_SCORE: 85,
};

export function isEarlyMomentumSidewaysBypass(params: {
  dualVwap?: DualVwapConfirmation | null;
  agreementState?: AgreementState | null;
  qualityScore?: number | null;
  triggerReady?: boolean;
}): boolean {
  const { dualVwap: dv, agreementState, qualityScore, triggerReady } = params;
  return (
    EARLY_MOMENTUM_CONFIG.DUAL_VWAP_SIDEWAYS_BYPASS_ENABLED &&
    Boolean(dv) &&
    dv!.status !== "PASS" &&
    dv!.missingLeg === "SPOT" &&
    dv!.regime === "SIDEWAYS" &&
    dv!.optionConfirmed === true &&
    dv!.entryCutoffBlocked !== true &&
    agreementState === "SNIPER_ARMED" &&
    typeof qualityScore === "number" &&
    Number.isFinite(qualityScore) &&
    qualityScore >= EARLY_MOMENTUM_CONFIG.MIN_QUALITY_SCORE &&
    triggerReady === true
  );
}

export interface SniperDecisionInput {
  agreementState: AgreementState;

  quality: SniperQualityResult | null;

  trigger: SniperTriggerResult | null;

  executionPlan?: SniperExecutionResult | null;

  optionExecutionPlan?: OptionExecutionResult | null;

  dataReady: boolean;

  dangerousMarket?: boolean;

  reversalCooldown?: boolean;

  agreement?: SniperAgreementResult | null;

  liquidity?: LiquidityAssessment | null;

  dualVwapConfirmation?: DualVwapConfirmation | null;

  straddleMonitor?: StraddleMonitor | null;

  persistenceConfirmed?: boolean;

  requiredConfirmations?: number;

  entryCutoffBlocked?: boolean;
}

export interface SniperDecisionFactor {
  key: string;
  label: string;
  status: "PASS" | "FAIL" | "NEUTRAL" | "NOT_READY" | "WAITING";
  reason: string;
}

export interface SniperDecisionResult {
  state: SniperDecisionState;

  direction: SniperDecisionDirection;

  score: number;

  triggerReady: boolean;

  entryPrice: number | null;

  entryLow: number | null;

  entryHigh: number | null;

  stopLoss: number | null;

  target1: number | null;

  target2: number | null;

  risk: number;

  reward1: number;

  reward2: number;

  riskReward1: number;

  riskReward2: number;

  triggerType: TriggerType;

  reason: string;

  factors: SniperDecisionFactor[];

  agreement?: SniperAgreementResult | null;

  quality?: SniperQualityResult | null;

  trigger?: SniperTriggerResult | null;

  liquidity?: LiquidityAssessment | null;

  executionPlan?: SniperExecutionResult | null;

  optionExecutionPlan?: OptionExecutionResult | null;

  dualVwapConfirmation?: DualVwapConfirmation | null;

  straddleMonitor?: StraddleMonitor | null;

  persistenceConfirmed?: boolean;

  requiredConfirmations?: number;

  entryCutoffBlocked?: boolean;
}

function formatPersistenceRequirement(
  requiredConfirmations?: number
): string {
  const req =
    typeof requiredConfirmations === "number" &&
    Number.isFinite(requiredConfirmations) &&
    requiredConfirmations >= 1
      ? Math.round(requiredConfirmations)
      : 2;
  return `requires ${req} consecutive ${req === 1 ? "snapshot" : "snapshots"}`;
}

function enrichFactors(
  factors: SniperDecisionFactor[],
  input?: SniperDecisionInput
): SniperDecisionFactor[] {
  const result = [...factors];

  if (
    input?.dualVwapConfirmation &&
    !result.some((f) => f.key === "DUAL_VWAP")
  ) {
    result.push({
      key: "DUAL_VWAP",
      label: "Dual-VWAP confirmation",
      status: input.dualVwapConfirmation.status,
      reason: input.dualVwapConfirmation.reason,
    });
  }

  if (
    input?.straddleMonitor &&
    !result.some((f) => f.key === "STRADDLE_DECAY")
  ) {
    const sm = input.straddleMonitor;
    const status: SniperDecisionFactor["status"] = sm.isBlocked
      ? "FAIL"
      : sm.straddleState === "WARMING_UP"
        ? "NOT_READY"
        : sm.straddleState === "NEUTRAL"
          ? "NEUTRAL"
          : "PASS";
    result.push({
      key: "STRADDLE_DECAY",
      label: "ATM Straddle chop filter",
      status,
      reason: sm.reason,
    });
  }

  if (
    typeof input?.persistenceConfirmed === "boolean" &&
    !result.some((f) => f.key === "SIGNAL_PERSISTENCE")
  ) {
    result.push({
      key: "SIGNAL_PERSISTENCE",
      label: "Signal persistence",
      status: input.persistenceConfirmed ? "PASS" : "WAITING",
      reason: input.persistenceConfirmed
        ? "Directional signal persisted across consecutive snapshots."
        : `Confirming signal persistence (${formatPersistenceRequirement(input.requiredConfirmations)}).`,
    });
  }

  if (
    typeof input?.entryCutoffBlocked === "boolean" &&
    !result.some((f) => f.key === "SESSION_CUTOFF")
  ) {
    result.push({
      key: "SESSION_CUTOFF",
      label: "Session window",
      status: input.entryCutoffBlocked ? "FAIL" : "PASS",
      reason: input.entryCutoffBlocked
        ? "Closed after 15:10 IST — new entries blocked."
        : "Within active entry window (before 15:10 IST).",
    });
  }

  return result;
}

function formatBlockingReason(
  baseReason: string,
  input?: SniperDecisionInput,
  dualVwapBypassed = false
): string {
  const baseLower = baseReason.toLowerCase();
  const additions: string[] = [];
  const dv = input?.dualVwapConfirmation;
  if (
    dv &&
    dv.status !== "PASS" &&
    !dualVwapBypassed &&
    !baseLower.includes("missing spot") &&
    !baseLower.includes("missing option vwap") &&
    !baseLower.includes("orb range")
  ) {
    if (dv.orbBlocked || dv.missingLeg === "ORB") {
      additions.push("Spot inside 09:15–09:30 ORB range (awaiting breakout or writer squeeze)");
    } else if (dv.missingLeg === "SPOT") {
      additions.push(`Missing Spot confirmation (${dv.spotReason})`);
    } else if (dv.missingLeg === "OPTION") {
      additions.push(`Missing Option VWAP confirmation (${dv.optionReason})`);
    } else {
      additions.push(`Missing Spot (${dv.spotReason}) and Option VWAP (${dv.optionReason})`);
    }
  }

  const sm = input?.straddleMonitor;
  if (
    sm?.isBlocked &&
    !baseLower.includes("straddle is decaying") &&
    !baseLower.includes("straddle decaying")
  ) {
    additions.push(`ATM Straddle DECAYING (${sm.reason})`);
  }

  if (
    input?.persistenceConfirmed === false &&
    !baseLower.includes("persistence")
  ) {
    additions.push(
      `Signal persistence confirming (${formatPersistenceRequirement(input.requiredConfirmations)})`
    );
  }

  if (
    input?.entryCutoffBlocked &&
    !baseLower.includes("15:10 ist") &&
    !baseLower.includes("late-session cutoff")
  ) {
    additions.push("Late-session entry cutoff active (after 15:10 IST)");
  }

  if (additions.length === 0) {
    return baseReason;
  }

  return `${baseReason} | Blocked: ${additions.join("; ")}`;
}

function waitResult(
  direction: SniperDecisionDirection,
  reason: string,
  factors: SniperDecisionFactor[] = [],
  input?: SniperDecisionInput,
  dualVwapBypassed = false
): SniperDecisionResult {
  const trigger = input?.trigger;
  const quality = input?.quality;
  const agreement = input?.agreement;
  const liquidity = agreement?.liquidity ?? input?.liquidity ?? null;
  const executionPlan = input?.executionPlan ?? null;
  const optionExecutionPlan = input?.optionExecutionPlan ?? null;

  return {
    state: "WAIT",
    direction,
    score: quality?.score ?? 0,

    triggerReady: false,

    entryPrice: executionPlan?.entryPrice ?? null,
    entryLow: executionPlan?.entryLow ?? null,
    entryHigh: executionPlan?.entryHigh ?? null,
    stopLoss: executionPlan?.stopLoss ?? null,
    target1: executionPlan?.target1 ?? null,
    target2: executionPlan?.target2 ?? null,

    risk: executionPlan?.risk ?? 0,
    reward1: executionPlan?.reward1 ?? 0,
    reward2: executionPlan?.reward2 ?? 0,

    riskReward1: executionPlan?.riskReward1 ?? 0,
    riskReward2: executionPlan?.riskReward2 ?? 0,

    triggerType: trigger?.triggerType ?? "NONE",

    reason: formatBlockingReason(reason, input, dualVwapBypassed),
    factors: enrichFactors(factors, input),

    agreement: agreement ?? null,
    quality: quality ?? null,
    trigger: trigger ?? null,
    liquidity: liquidity,
    executionPlan,
    optionExecutionPlan,
    dualVwapConfirmation: input?.dualVwapConfirmation ?? null,
    straddleMonitor: input?.straddleMonitor ?? null,
    persistenceConfirmed: input?.persistenceConfirmed,
    entryCutoffBlocked: input?.entryCutoffBlocked,
  };
}

function avoidResult(
  direction: SniperDecisionDirection,
  reason: string,
  factors: SniperDecisionFactor[] = [],
  input?: SniperDecisionInput
): SniperDecisionResult {
  return {
    ...waitResult(direction, reason, factors, input),
    state: "AVOID",
  };
}

function dataNotReadyResult(
  direction: SniperDecisionDirection,
  reason: string,
  factors: SniperDecisionFactor[] = [],
  input?: SniperDecisionInput
): SniperDecisionResult {
  return {
    ...waitResult(direction, reason, factors, input),
    state: "DATA_NOT_READY",
  };
}

function getDirection(
  quality: SniperQualityResult | null,
  trigger: SniperTriggerResult | null
): SniperDecisionDirection {
  if (trigger?.direction === "LONG" || trigger?.direction === "SHORT") {
    return trigger.direction;
  }

  if (quality?.direction === "LONG" || quality?.direction === "SHORT") {
    return quality.direction;
  }

  return null;
}

export function calculateSniperDecision(
  input: SniperDecisionInput
): SniperDecisionResult {
  const direction = getDirection(input.quality, input.trigger);

  const factors: SniperDecisionFactor[] = [];

  /*
   * ---------------------------------------------------------
   * 1. DATA READINESS — HARD VETO
   * ---------------------------------------------------------
   */

  if (!input.dataReady) {
    factors.push({
      key: "DATA_READY",
      label: "Data readiness",
      status: "NOT_READY",
      reason: "Required live market data is not ready.",
    });

    return dataNotReadyResult(
      direction,
      "WAIT — live data is not ready.",
      factors,
      input
    );
  }

  factors.push({
    key: "DATA_READY",
    label: "Data readiness",
    status: "PASS",
    reason: "Required live market data is ready.",
  });

  /*
   * ---------------------------------------------------------
   * 2. DANGEROUS MARKET — HARD VETO
   * ---------------------------------------------------------
   */

  if (input.dangerousMarket) {
    factors.push({
      key: "DANGEROUS_MARKET",
      label: "Market safety",
      status: "FAIL",
      reason: "Dangerous market conditions detected.",
    });

    return avoidResult(
      direction,
      "AVOID — dangerous market conditions.",
      factors,
      input
    );
  }

  factors.push({
    key: "DANGEROUS_MARKET",
    label: "Market safety",
    status: "PASS",
    reason: "No dangerous-market veto is active.",
  });

  /*
   * ---------------------------------------------------------
   * 3. REVERSAL COOLDOWN — HARD VETO
   * ---------------------------------------------------------
   */

  if (input.reversalCooldown) {
    factors.push({
      key: "REVERSAL_COOLDOWN",
      label: "Reversal cooldown",
      status: "FAIL",
      reason: "Reversal cooldown is active.",
    });

    return avoidResult(
      direction,
      "AVOID — reversal cooldown is active.",
      factors,
      input
    );
  }

  factors.push({
    key: "REVERSAL_COOLDOWN",
    label: "Reversal cooldown",
    status: "PASS",
    reason: "No reversal cooldown is active.",
  });

  /*
   * ---------------------------------------------------------
   * 4. AGREEMENT ENGINE
   * ---------------------------------------------------------
   */

  if (input.agreementState === "AVOID") {
    factors.push({
      key: "AGREEMENT",
      label: "Sniper agreement",
      status: "FAIL",
      reason: "Agreement engine returned AVOID.",
    });

    return avoidResult(
      direction,
      "AVOID — sniper agreement veto.",
      factors,
      input
    );
  }

  if (input.agreementState === "DATA_NOT_READY") {
    factors.push({
      key: "AGREEMENT",
      label: "Sniper agreement",
      status: "NOT_READY",
      reason: "Agreement engine does not have enough data.",
    });

    return dataNotReadyResult(
      direction,
      "DATA_NOT_READY — sniper agreement unavailable.",
      factors,
      input
    );
  }

  if (input.agreementState !== "SNIPER_ARMED") {
    factors.push({
      key: "AGREEMENT",
      label: "Sniper agreement",
      status: "NEUTRAL",
      reason: "Sniper agreement is not armed.",
    });

    return waitResult(
      direction,
      "WAIT — sniper agreement is not armed.",
      factors,
      input
    );
  }

  factors.push({
    key: "AGREEMENT",
    label: "Sniper agreement",
    status: "PASS",
    reason: "Sniper agreement is armed.",
  });

  /*
   * ---------------------------------------------------------
   * 5. QUALITY ENGINE
   * ---------------------------------------------------------
   */

  if (!input.quality) {
    factors.push({
      key: "QUALITY",
      label: "Setup quality",
      status: "NOT_READY",
      reason: "Quality result is unavailable.",
    });

    return waitResult(
      direction,
      "WAIT — quality result is unavailable.",
      factors,
      input
    );
  }

  if (input.quality.state === "AVOID") {
    factors.push({
      key: "QUALITY",
      label: "Setup quality",
      status: "FAIL",
      reason: "Quality engine returned AVOID.",
    });

    return avoidResult(
      direction,
      "AVOID — quality engine veto.",
      factors,
      input
    );
  }

  if (input.quality.state === "DATA_NOT_READY") {
    factors.push({
      key: "QUALITY",
      label: "Setup quality",
      status: "NOT_READY",
      reason: "Quality engine data is not ready.",
    });

    return dataNotReadyResult(
      direction,
      "DATA_NOT_READY — quality engine unavailable.",
      factors,
      input
    );
  }

  if (input.quality.state !== "QUALIFIED") {
    factors.push({
      key: "QUALITY",
      label: "Setup quality",
      status: "NEUTRAL",
      reason: "Setup has not reached QUALIFIED quality.",
    });

    return waitResult(
      direction,
      "WAIT — setup quality is not qualified.",
      factors,
      input
    );
  }

  factors.push({
    key: "QUALITY",
    label: "Setup quality",
    status: "PASS",
    reason: `Quality is qualified with score ${input.quality.score}/100.`,
  });

  /*
   * ---------------------------------------------------------
   * 6. TRIGGER ENGINE
   * ---------------------------------------------------------
   */

  if (!input.trigger) {
    factors.push({
      key: "TRIGGER",
      label: "Entry trigger",
      status: "NOT_READY",
      reason: "Trigger result is unavailable.",
    });

    return waitResult(
      direction,
      "WAIT — trigger result is unavailable.",
      factors,
      input
    );
  }

  if (input.trigger.state === "AVOID") {
    factors.push({
      key: "TRIGGER",
      label: "Entry trigger",
      status: "FAIL",
      reason: "Trigger engine returned AVOID.",
    });

    return avoidResult(
      direction,
      "AVOID — trigger engine veto.",
      factors,
      input
    );
  }

  if (input.trigger.state === "DATA_NOT_READY") {
    factors.push({
      key: "TRIGGER",
      label: "Entry trigger",
      status: "NOT_READY",
      reason: "Trigger engine data is not ready.",
    });

    return dataNotReadyResult(
      direction,
      "DATA_NOT_READY — trigger engine unavailable.",
      factors,
      input
    );
  }

  if (
    input.trigger.state !== "ENTRY_READY" ||
    !input.trigger.triggerReady
  ) {
    factors.push({
      key: "TRIGGER",
      label: "Entry trigger",
      status: "NEUTRAL",
      reason: "No valid entry trigger is ready.",
    });

    return waitResult(
      direction,
      "WAIT — entry trigger is not ready.",
      factors,
      input
    );
  }

  factors.push({
    key: "TRIGGER",
    label: "Entry trigger",
    status: "PASS",
    reason: `Entry trigger confirmed via ${input.trigger.triggerType}.`,
  });

  /*
   * ---------------------------------------------------------
   * 6B. DUAL-VWAP & ATM STRADDLE DECAY GATES
   * ---------------------------------------------------------
   */

  const dv = input.dualVwapConfirmation;
  const earlyMomentumSidewaysBypass = isEarlyMomentumSidewaysBypass({
    dualVwap: dv,
    agreementState: input.agreementState,
    qualityScore: input.quality.score,
    triggerReady: input.trigger.triggerReady,
  });

  if (dv && dv.status !== "PASS" && !earlyMomentumSidewaysBypass) {
    return waitResult(
      direction,
      "WAIT — Dual-VWAP confirmation is incomplete.",
      factors,
      input
    );
  }

  if (earlyMomentumSidewaysBypass) {
    factors.push({
      key: "DUAL_VWAP",
      label: "Dual-VWAP confirmation",
      status: "PASS",
      reason: `EARLY_MOMENTUM bypass active: quality ${input.quality.score}/100 >= ${EARLY_MOMENTUM_CONFIG.MIN_QUALITY_SCORE}, SNIPER_ARMED & triggerReady while Spot regime is SIDEWAYS (Option VWAP confirmed).`,
    });
  }

  if (input.straddleMonitor?.isBlocked) {
    return waitResult(
      direction,
      "WAIT — ATM Straddle is DECAYING (chop filter active).",
      factors,
      input,
      earlyMomentumSidewaysBypass
    );
  }

  if (input.entryCutoffBlocked) {
    return waitResult(
      direction,
      "WAIT — late-session cutoff after 15:10 IST (new entries blocked).",
      factors,
      input,
      earlyMomentumSidewaysBypass
    );
  }

  if (input.executionPlan && input.executionPlan.isExecutable !== true) {
    const planDetail = input.executionPlan.reason
      ? ` — ${input.executionPlan.reason}`
      : "";
    return waitResult(
      direction,
      `WAIT — execution plan is not executable (${input.executionPlan.state})${planDetail}`,
      factors,
      input,
      earlyMomentumSidewaysBypass
    );
  }

  if (input.persistenceConfirmed !== true) {
    return waitResult(
      direction,
      `WAIT — confirming signal persistence (${formatPersistenceRequirement(input.requiredConfirmations)}).`,
      factors,
      input,
      earlyMomentumSidewaysBypass
    );
  }

  if (input.optionExecutionPlan?.isExecutable === false) {
    return waitResult(
      direction,
      `WAIT — option execution plan is not executable (${input.optionExecutionPlan.state}).`,
      factors,
      input,
      earlyMomentumSidewaysBypass
    );
  }

  /*
   * ---------------------------------------------------------
   * 7. FINAL TRADE READY
   * ---------------------------------------------------------
   */

  const finalDirection =
    input.trigger.direction ??
    input.quality.direction ??
    null;

  const executionPlan = input.executionPlan ?? null;

  return {
    state: "TRADE_READY",

    direction: finalDirection,

    score: input.quality.score,

    triggerReady: true,

    entryPrice: executionPlan?.entryPrice ?? input.trigger.entryPrice,
    entryLow: executionPlan?.entryLow ?? input.trigger.entryLow ?? null,
    entryHigh: executionPlan?.entryHigh ?? input.trigger.entryHigh ?? null,
    stopLoss: executionPlan?.stopLoss ?? input.trigger.stopLoss,
    target1: executionPlan?.target1 ?? input.trigger.target1,
    target2: executionPlan?.target2 ?? input.trigger.target2,

    risk: executionPlan?.risk ?? input.trigger.risk,
    reward1: executionPlan?.reward1 ?? input.trigger.reward1,
    reward2: executionPlan?.reward2 ?? input.trigger.reward2,

    riskReward1: executionPlan?.riskReward1 ?? input.trigger.riskReward1,
    riskReward2: executionPlan?.riskReward2 ?? input.trigger.riskReward2,

    triggerType: input.trigger.triggerType,

    reason:
      finalDirection === "LONG"
        ? "TRADE READY — qualified LONG setup with confirmed entry trigger."
        : finalDirection === "SHORT"
          ? "TRADE READY — qualified SHORT setup with confirmed entry trigger."
          : "TRADE READY — confirmed setup.",

    factors: enrichFactors(factors, input),

    agreement: input.agreement ?? null,
    quality: input.quality ?? null,
    trigger: input.trigger ?? null,
    liquidity: input.agreement?.liquidity ?? input.liquidity ?? null,
    executionPlan,
    optionExecutionPlan: input.optionExecutionPlan ?? null,
    dualVwapConfirmation: input.dualVwapConfirmation ?? null,
    straddleMonitor: input.straddleMonitor ?? null,
    persistenceConfirmed: input.persistenceConfirmed,
    entryCutoffBlocked: input.entryCutoffBlocked,
  };
}
