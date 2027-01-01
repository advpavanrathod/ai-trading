// PAVAN AI — SNIPER EXECUTION & STRUCTURAL INVALIDATION ENGINE (STEP 44 & 47D-B)
// Pure execution planner: integrates 5M Swing Structure Engine with retest triggers,
// dynamic volatility-aware invalidation, and structural target references.
// NO-FALLBACK RULE: Valid 5M Swing Structure is mandatory for trade execution.

import type { AgreementDirection, AgreementState } from "./sniperAgreementEngine";
import type { BreakoutRetestResult } from "./breakoutRetestEngine";
import type { SniperTriggerResult } from "./sniperTriggerEngine";
import type { FreshnessEvaluation } from "./signalPersistenceEngine";
import type { SwingStructureResult } from "./swingStructureEngine";
import { isEarlyMomentumSidewaysBypass } from "./sniperDecisionEngine";
import type { DualVwapConfirmation, StraddleMonitor } from "../types";

export type ExecutionState =
  | "WAITING_FOR_RETEST"
  | "RETEST_CONFIRMED"
  | "READY_FOR_RESUMPTION"
  | "WAITING_FOR_STRUCTURE"
  | "EXECUTION_READY"
  | "INVALIDATED"
  | "WAIT";

export interface SniperExecutionInput {
  direction: AgreementDirection;
  currentPrice: number | null;
  atr: number | null;
  breakoutRetest?: BreakoutRetestResult | null;
  trigger?: SniperTriggerResult | null;
  freshness?: FreshnessEvaluation | null;
  explicitInvalidation?: number | null;
  hasHardInvalidation?: boolean;
  swingStructure?: SwingStructureResult | null;
  agreementState?: AgreementState | null;
  qualityScore?: number | null;
  dualVwap?: DualVwapConfirmation | null;
  straddle?: StraddleMonitor | null;
}

export interface SniperExecutionResult {
  state: ExecutionState;
  isExecutable: boolean;
  direction: AgreementDirection;
  structuralLevel: number | null;
  stopReferencePrice?: number | null;
  invalidationPrice: number | null;
  entryPrice: number | null;
  entryLow: number | null;
  entryHigh: number | null;
  stopLoss: number | null;
  risk: number;
  target1: number | null;
  target2: number | null;
  structuralTarget?: number | null;
  reward1: number;
  reward2: number;
  riskReward1: number;
  riskReward2: number;
  structureStatus?: string;
  structureValidity?: string;
  reason: string;
}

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
 * Pure deterministic execution planner.
 */
export function calculateExecutionPlan(
  input: SniperExecutionInput
): SniperExecutionResult {
  const baseResult: SniperExecutionResult = {
    state: "WAIT",
    isExecutable: false,
    direction: input.direction,
    structuralLevel: null,
    stopReferencePrice: null,
    invalidationPrice: null,
    entryPrice: null,
    entryLow: null,
    entryHigh: null,
    stopLoss: null,
    risk: 0,
    target1: null,
    target2: null,
    structuralTarget: null,
    reward1: 0,
    reward2: 0,
    riskReward1: 0,
    riskReward2: 0,
    structureStatus: "NONE",
    structureValidity: "NONE",
    reason: "Awaiting valid execution setup.",
  };

  // 1. Critical Staleness / Invalidation Check
  if (input.hasHardInvalidation || input.freshness?.status === "STALE") {
    return {
      ...baseResult,
      state: "INVALIDATED",
      reason: input.freshness?.status === "STALE"
        ? "Execution plan halted: critical market data is STALE."
        : "Execution plan invalidated by safety-critical gate.",
    };
  }

  // 2. Validate current price & ATR
  if (!isFinitePositive(input.currentPrice)) {
    return {
      ...baseResult,
      state: "WAIT",
      reason: "Current price is unavailable.",
    };
  }

  const currentPrice = input.currentPrice;
  const atr = isFinitePositive(input.atr) ? input.atr : 10.0;

  // 3. Structural Level & Zone Derivation
  const br = input.breakoutRetest;
  const structuralLevel = isFinitePositive(br?.breakoutLevel)
    ? br!.breakoutLevel
    : isFinitePositive(input.trigger?.entryPrice)
      ? input.trigger!.entryPrice
      : currentPrice;

  // Retest tolerance: clamp(0.25 * ATR, 2.0, 6.0)
  const retestTol = clamp(atr * 0.25, 2.0, 6.0);
  const entryLow = roundPrice(structuralLevel - retestTol);
  const entryHigh = roundPrice(structuralLevel + retestTol);

  // Ideal Entry: current price bounded to the retest entry zone
  const entryPrice = roundPrice(clamp(currentPrice, entryLow, entryHigh));

  // 4. 5M Swing Structure Evaluation & Validation
  const ss = input.swingStructure;
  const structureStatus = ss?.status ?? "NONE";
  const structureValidity = ss?.stopValidity ?? "NONE";

  const hasValidStructure =
    Boolean(ss) &&
    ss!.direction === input.direction &&
    ss!.stopValidity === "VALID" &&
    ss!.isStructurallyExecutable === true &&
    isFinitePositive(ss!.invalidationLevel) &&
    isFinitePositive(ss!.structuralRisk);

  let stopReferencePrice: number | null = ss?.stopReferencePrice ?? null;
  let invalidationPrice: number | null = null;
  let structuralTarget: number | null = ss?.targetReferencePrice ?? null;
  let risk = 0;
  let target1: number | null = null;
  let target2: number | null = null;
  let reward1 = 0;
  let reward2 = 0;
  let riskReward1 = 0;
  let riskReward2 = 0;

  if (hasValidStructure) {
    // Exact structural values from Swing Structure Engine (NEVER CLAMPED)
    stopReferencePrice = ss!.stopReferencePrice;
    invalidationPrice = ss!.invalidationLevel;
    structuralTarget = ss!.targetReferencePrice;
    risk = ss!.structuralRisk!;

    target1 = structuralTarget; // Primary structural target
    target2 = roundPrice(
      input.direction === "LONG" ? entryPrice + risk * 2.5 : entryPrice - risk * 2.5
    );

    if (target1 !== null && Number.isFinite(target1) && target1 > 0) {
      reward1 = roundPrice(Math.abs(target1 - entryPrice));
      riskReward1 = Number((reward1 / risk).toFixed(2));
    }
    reward2 = roundPrice(Math.abs(target2! - entryPrice));
    riskReward2 = Number((reward2 / risk).toFixed(2));
  } else {
    // Diagnostic-only fallback levels (NEVER used to create executable trade without valid structure)
    const invBuffer = clamp(atr * 0.60, 4.0, 15.0);
    if (isFinitePositive(input.explicitInvalidation)) {
      invalidationPrice = input.explicitInvalidation;
    } else if (input.direction === "LONG") {
      invalidationPrice = roundPrice(structuralLevel - invBuffer);
    } else {
      invalidationPrice = roundPrice(structuralLevel + invBuffer);
    }

    if (input.direction === "LONG" && invalidationPrice < entryPrice) {
      risk = roundPrice(entryPrice - invalidationPrice);
    } else if (input.direction === "SHORT" && invalidationPrice > entryPrice) {
      risk = roundPrice(invalidationPrice - entryPrice);
    }

    if (risk > 0) {
      target1 = roundPrice(input.direction === "LONG" ? entryPrice + risk * 1.5 : entryPrice - risk * 1.5);
      target2 = roundPrice(input.direction === "LONG" ? entryPrice + risk * 2.5 : entryPrice - risk * 2.5);
      reward1 = roundPrice(Math.abs(target1 - entryPrice));
      reward2 = roundPrice(Math.abs(target2 - entryPrice));
      riskReward1 = 1.5;
      riskReward2 = 2.5;
    }
  }

  // 5. Execution State Mapping & Strict No-Fallback Rule
  let state: ExecutionState = "WAIT";
  let reason = "";

  const brState = br?.state ?? "NO_BREAKOUT";
  const triggerReady = input.trigger?.triggerReady === true && input.trigger?.state === "ENTRY_READY";
  const isMomentumBreakout = input.trigger?.triggerType === "MOMENTUM_BREAKOUT";
  const earlyMomentumSidewaysBypass = isEarlyMomentumSidewaysBypass({
    dualVwap: input.dualVwap,
    agreementState: input.agreementState,
    qualityScore: input.qualityScore,
    triggerReady,
  });
  const isMomentumBreakoutEligible =
    isMomentumBreakout &&
    triggerReady &&
    input.straddle?.isBlocked === false &&
    (earlyMomentumSidewaysBypass ||
      (typeof input.qualityScore === "number" &&
        Number.isFinite(input.qualityScore) &&
        input.qualityScore >= 90 &&
        input.dualVwap?.status === "PASS"));

  if (
    (brState === "BREAKOUT_DETECTED" || brState === "PULLBACK") &&
    !isMomentumBreakoutEligible
  ) {
    state = "WAITING_FOR_RETEST";
    reason = "Breakout active: waiting for confirmed pullback/retest.";
  } else if (brState === "RETEST_CONFIRMED" && !triggerReady) {
    state = "RETEST_CONFIRMED";
    reason = "Retest confirmed: awaiting final trigger readiness.";
  } else if (brState === "RESUMPTION_CONFIRMED" && !triggerReady) {
    state = "READY_FOR_RESUMPTION";
    reason = "Resumption underway: awaiting final trigger readiness.";
  } else if (triggerReady) {
    if (isMomentumBreakout && !isMomentumBreakoutEligible) {
      state = "WAIT";
      reason = "Momentum breakout blocked: requires (qualityScore >= 90 & dualVwap PASS) or EARLY_MOMENTUM bypass (qualityScore >= 85, SNIPER_ARMED, optionConfirmed), and straddle unblocked.";
    } else if (hasValidStructure) {
      const momentumBypass =
        (brState === "BREAKOUT_DETECTED" || brState === "PULLBACK") &&
        isMomentumBreakoutEligible;
      state = "EXECUTION_READY";
      reason = momentumBypass
        ? `Execution ready (momentum breakout): confirmed ${input.direction} setup with structural SL at ${stopReferencePrice?.toFixed(2)} (Inval: ${invalidationPrice?.toFixed(2)}) and Target at ${target1?.toFixed(2)}.`
        : `Execution ready: confirmed ${input.direction} setup with structural SL at ${stopReferencePrice?.toFixed(2)} (Inval: ${invalidationPrice?.toFixed(2)}) and Target at ${target1?.toFixed(2)}.`;
    } else {
      // NON-NEGOTIABLE NO-FALLBACK RULE: Must remain WAITING_FOR_STRUCTURE / WAIT
      state = "WAITING_FOR_STRUCTURE";
      reason = ss
        ? `WAITING FOR 5M STRUCTURE — ${ss.reason}`
        : "WAITING FOR 5M STRUCTURE — No valid 5M swing structure available.";
    }
  } else {
    state = "WAIT";
    reason = "Awaiting structural breakout/retest confirmation.";
  }

  const isExecutable = state === "EXECUTION_READY" && hasValidStructure;

  return {
    state,
    isExecutable,
    direction: input.direction,
    structuralLevel,
    stopReferencePrice,
    invalidationPrice,
    entryPrice,
    entryLow,
    entryHigh,
    stopLoss: invalidationPrice,
    risk,
    target1,
    target2,
    structuralTarget,
    reward1,
    reward2,
    riskReward1,
    riskReward2,
    structureStatus,
    structureValidity,
    reason,
  };
}
