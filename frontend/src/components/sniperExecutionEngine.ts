// PAVAN AI — SNIPER EXECUTION & STRUCTURAL INVALIDATION ENGINE (STEP 44)
// Pure execution planner: derives structural entry zones, dynamic volatility-aware
// invalidation (stop loss), R-multiple targets (1.5R & 2.5R), and execution state
// from a single deterministic input snapshot.

import type { AgreementDirection } from "./sniperAgreementEngine";
import type { BreakoutRetestResult } from "./breakoutRetestEngine";
import type { SniperTriggerResult } from "./sniperTriggerEngine";
import type { FreshnessEvaluation } from "./signalPersistenceEngine";

export type ExecutionState =
  | "WAITING_FOR_RETEST"
  | "RETEST_CONFIRMED"
  | "READY_FOR_RESUMPTION"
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
}

export interface SniperExecutionResult {
  state: ExecutionState;
  isExecutable: boolean;
  direction: AgreementDirection;
  structuralLevel: number | null;
  entryPrice: number | null;
  entryLow: number | null;
  entryHigh: number | null;
  invalidationPrice: number | null;
  stopLoss: number | null;
  risk: number;
  target1: number | null; // 1.5R
  target2: number | null; // 2.5R
  reward1: number;
  reward2: number;
  riskReward1: number;
  riskReward2: number;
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
    entryPrice: null,
    entryLow: null,
    entryHigh: null,
    invalidationPrice: null,
    stopLoss: null,
    risk: 0,
    target1: null,
    target2: null,
    reward1: 0,
    reward2: 0,
    riskReward1: 0,
    riskReward2: 0,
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
  const atr = isFinitePositive(input.atr) ? input.atr : 10.0; // conservative default if missing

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

  // 4. Volatility-Aware Invalidation Formulation
  // Invalidation buffer: clamp(0.60 * ATR, 4.0, 15.0)
  const invBuffer = clamp(atr * 0.60, 4.0, 15.0);

  let invalidationPrice: number;
  if (isFinitePositive(input.explicitInvalidation)) {
    invalidationPrice = input.explicitInvalidation;
  } else if (input.direction === "LONG") {
    invalidationPrice = roundPrice(structuralLevel - invBuffer);
  } else {
    invalidationPrice = roundPrice(structuralLevel + invBuffer);
  }

  // 5. Direction-Specific Invalidation Placement & Risk Verification
  let risk = 0;
  if (input.direction === "LONG") {
    if (invalidationPrice >= entryPrice) {
      return {
        ...baseResult,
        structuralLevel,
        entryPrice,
        entryLow,
        entryHigh,
        invalidationPrice,
        stopLoss: invalidationPrice,
        state: "WAIT",
        reason: "Invalidation price must remain strictly below LONG entry.",
      };
    }
    risk = roundPrice(entryPrice - invalidationPrice);
  } else {
    if (invalidationPrice <= entryPrice) {
      return {
        ...baseResult,
        structuralLevel,
        entryPrice,
        entryLow,
        entryHigh,
        invalidationPrice,
        stopLoss: invalidationPrice,
        state: "WAIT",
        reason: "Invalidation price must remain strictly above SHORT entry.",
      };
    }
    risk = roundPrice(invalidationPrice - entryPrice);
  }

  if (risk <= 0) {
    return {
      ...baseResult,
      structuralLevel,
      entryPrice,
      entryLow,
      entryHigh,
      invalidationPrice,
      stopLoss: invalidationPrice,
      state: "WAIT",
      reason: "Calculated execution risk is non-positive.",
    };
  }

  // 6. R-Multiple Target Derivation (1.5R and 2.5R)
  const target1 = roundPrice(
    input.direction === "LONG" ? entryPrice + risk * 1.5 : entryPrice - risk * 1.5
  );
  const target2 = roundPrice(
    input.direction === "LONG" ? entryPrice + risk * 2.5 : entryPrice - risk * 2.5
  );

  const reward1 = roundPrice(Math.abs(target1 - entryPrice));
  const reward2 = roundPrice(Math.abs(target2 - entryPrice));

  const riskReward1 = Number((reward1 / risk).toFixed(2));
  const riskReward2 = Number((reward2 / risk).toFixed(2));

  // 7. Execution State Mapping
  let state: ExecutionState = "WAIT";
  let reason = "";

  const brState = br?.state ?? "NO_BREAKOUT";
  const triggerReady = input.trigger?.triggerReady === true && input.trigger?.state === "ENTRY_READY";

  if (brState === "BREAKOUT_DETECTED" || brState === "PULLBACK") {
    state = "WAITING_FOR_RETEST";
    reason = "Breakout active: waiting for confirmed pullback/retest.";
  } else if (brState === "RETEST_CONFIRMED" && !triggerReady) {
    state = "RETEST_CONFIRMED";
    reason = "Retest confirmed: awaiting final trigger readiness.";
  } else if (brState === "RESUMPTION_CONFIRMED" && !triggerReady) {
    state = "READY_FOR_RESUMPTION";
    reason = "Resumption underway: awaiting final trigger readiness.";
  } else if (triggerReady && (brState === "RETEST_CONFIRMED" || brState === "RESUMPTION_CONFIRMED" || input.trigger?.triggerType === "BREAKOUT_RETEST")) {
    state = "EXECUTION_READY";
    reason = `Execution ready: confirmed ${input.direction} setup with ${riskReward1} R:R (1.5R target).`;
  } else if (triggerReady) {
    state = "EXECUTION_READY";
    reason = `Execution ready: confirmed ${input.direction} trigger with ${riskReward1} R:R.`;
  } else {
    state = "WAIT";
    reason = "Awaiting structural breakout/retest confirmation.";
  }

  return {
    state,
    isExecutable: state === "EXECUTION_READY",
    direction: input.direction,
    structuralLevel,
    entryPrice,
    entryLow,
    entryHigh,
    invalidationPrice,
    stopLoss: invalidationPrice,
    risk,
    target1,
    target2,
    reward1,
    reward2,
    riskReward1,
    riskReward2,
    reason,
  };
}
