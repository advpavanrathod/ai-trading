// PAVAN AI — OPTION-BUYER EXECUTION ENGINE (STEP 47C)
// Pure deterministic engine: evaluates contract selection, entry premium,
// risk clamping, option stop loss, and R-multiple targets (1.5R & 2.5R)
// for long-premium option buyer positions (BUY CE / BUY PE).

import type { OiRow } from "../types";
import type { AgreementDirection } from "./sniperAgreementEngine";
import type { SniperExecutionResult, ExecutionState } from "./sniperExecutionEngine";
import type { FreshnessEvaluation } from "./signalPersistenceEngine";

export interface OptionExecutionInput {
  direction: AgreementDirection | null;
  spotPrice: number | null;
  atmStrike: number | null;
  recommendedContract?: {
    strike: number;
    option_type: "CE" | "PE";
  } | null;
  rows?: OiRow[] | null;
  spotExecutionPlan?: SniperExecutionResult | null;
  freshness?: FreshnessEvaluation | null;
  isTriggerReady?: boolean;
  hasHardInvalidation?: boolean;
}

export interface OptionExecutionResult {
  state: ExecutionState;
  isExecutable: boolean;
  contract: string | null;
  strike: number | null;
  optionType: "CE" | "PE" | null;
  token: string | null;
  optionLtp: number | null;
  optionEntry: number | null;
  optionStopLoss: number | null;
  optionRisk: number;
  target1: number | null; // 1.5R
  target2: number | null; // 2.5R
  reward1: number;
  reward2: number;
  riskReward1: number;
  riskReward2: number;
  volume: number;
  vwap10m: number | null;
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
 * Pure deterministic option execution planner.
 */
export function calculateOptionExecutionPlan(
  input: OptionExecutionInput
): OptionExecutionResult {
  const baseResult: OptionExecutionResult = {
    state: "WAIT",
    isExecutable: false,
    contract: null,
    strike: null,
    optionType: null,
    token: null,
    optionLtp: null,
    optionEntry: null,
    optionStopLoss: null,
    optionRisk: 0,
    target1: null,
    target2: null,
    reward1: 0,
    reward2: 0,
    riskReward1: 0,
    riskReward2: 0,
    volume: 0,
    vwap10m: null,
    reason: "Awaiting qualified option setup.",
  };

  // 1. Critical Staleness / Invalidation Guard
  if (input.hasHardInvalidation || input.freshness?.status === "STALE") {
    return {
      ...baseResult,
      state: "INVALIDATED",
      reason: input.freshness?.status === "STALE"
        ? "Option execution plan halted: market data is STALE."
        : "Option execution plan invalidated by safety gate.",
    };
  }

  // 2. Underlying Direction & Trigger Validation
  if (input.direction !== "LONG" && input.direction !== "SHORT") {
    return {
      ...baseResult,
      state: "WAIT",
      reason: "Underlying direction is neutral / unconfirmed.",
    };
  }

  const optionType: "CE" | "PE" = input.direction === "LONG" ? "CE" : "PE";

  // 3. Target Strike Selection (prefer backend recommended contract when valid & aligned)
  const rows = input.rows ?? [];
  const rec = input.recommendedContract;
  const preferredRow =
    rec &&
    rec.option_type === optionType &&
    isFinitePositive(rec.strike)
      ? rows.find(
          (r) =>
            r.strike === rec.strike &&
            r.optionType === optionType &&
            isFinitePositive(r.ltp)
        )
      : undefined;

  let targetStrike = input.atmStrike;
  if (preferredRow) {
    targetStrike = preferredRow.strike;
  } else if (!isFinitePositive(targetStrike) && isFinitePositive(input.spotPrice)) {
    targetStrike = Math.round(input.spotPrice / 50) * 50;
  }

  if (!isFinitePositive(targetStrike)) {
    return {
      ...baseResult,
      optionType,
      state: "WAIT",
      reason: "ATM strike could not be determined.",
    };
  }

  const selectedRow =
    preferredRow ??
    rows.find(
      (r) => r.strike === targetStrike && r.optionType === optionType
    );

  const contractLabel = `NIFTY ${targetStrike} ${optionType}`;

  if (!selectedRow) {
    return {
      ...baseResult,
      contract: contractLabel,
      strike: targetStrike,
      optionType,
      state: "WAIT",
      reason: `ATM option contract (${contractLabel}) not found in live snapshot.`,
    };
  }

  const optionLtp = selectedRow.ltp;
  const volume = typeof selectedRow.volume === "number" ? selectedRow.volume : 0;
  const vwap10m = selectedRow.vwap10m ?? null;

  // 4. Validate Option Liquidity & LTP
  if (!isFinitePositive(optionLtp)) {
    return {
      ...baseResult,
      contract: contractLabel,
      strike: targetStrike,
      optionType,
      token: selectedRow.token,
      volume,
      vwap10m,
      state: "WAIT",
      reason: `Option LTP is invalid or non-positive for ${contractLabel}.`,
    };
  }

  if (volume <= 0) {
    return {
      ...baseResult,
      contract: contractLabel,
      strike: targetStrike,
      optionType,
      token: selectedRow.token,
      optionLtp,
      volume,
      vwap10m,
      state: "WAIT",
      reason: `Option volume is zero for ${contractLabel}.`,
    };
  }

  // 5. Option Entry
  const optionEntry = roundPrice(optionLtp);

  // 6. Option Risk Formulation
  // BaseRisk = SpotRisk * 0.50
  const spotRisk = input.spotExecutionPlan?.risk ?? 12.0; // fallback 12 pts spot risk if missing
  const baseRisk = spotRisk * 0.50;

  // MinRisk = max(6.0, 0.08 * OptionEntry)
  const minRisk = Math.max(6.0, 0.08 * optionEntry);

  // MaxRisk = min(30.0, 0.35 * OptionEntry)
  const maxRisk = Math.min(30.0, 0.35 * optionEntry);

  // If minRisk > maxRisk (e.g. extremely low premium option < 18 pts), clamp safely
  const effectiveMax = Math.max(minRisk, maxRisk);
  const optionRisk = roundPrice(clamp(baseRisk, minRisk, effectiveMax));

  // 7. Option Stop Loss
  const optionStopLoss = roundPrice(optionEntry - optionRisk);

  if (optionStopLoss <= 0) {
    return {
      ...baseResult,
      contract: contractLabel,
      strike: targetStrike,
      optionType,
      token: selectedRow.token,
      optionLtp,
      optionEntry,
      optionStopLoss: null,
      optionRisk,
      volume,
      vwap10m,
      state: "WAIT",
      reason: `Calculated option Stop Loss (${optionStopLoss}) is non-positive. Premium too low for viable risk.`,
    };
  }

  // 8. Option Targets (1.5R & 2.5R)
  const target1 = roundPrice(optionEntry + 1.5 * optionRisk);
  const target2 = roundPrice(optionEntry + 2.5 * optionRisk);
  const reward1 = roundPrice(target1 - optionEntry);
  const reward2 = roundPrice(target2 - optionEntry);
  const riskReward1 = 1.5;
  const riskReward2 = 2.5;

  // 9. Synchronize Execution State with Underlying Plan
  const spotState = input.spotExecutionPlan?.state ?? "WAIT";
  const isTriggerReady = input.isTriggerReady ?? (spotState === "EXECUTION_READY");

  let state: ExecutionState = "WAIT";
  let isExecutable = false;

  if (spotState === "INVALIDATED") {
    state = "INVALIDATED";
    isExecutable = false;
  } else if (isTriggerReady && (spotState === "EXECUTION_READY" || spotState === "READY_FOR_RESUMPTION")) {
    state = "EXECUTION_READY";
    isExecutable = true;
  } else if (spotState === "WAITING_FOR_RETEST") {
    state = "WAITING_FOR_RETEST";
    isExecutable = false;
  } else if (spotState === "RETEST_CONFIRMED") {
    state = "RETEST_CONFIRMED";
    isExecutable = false;
  } else if (spotState === "READY_FOR_RESUMPTION") {
    state = "READY_FOR_RESUMPTION";
    isExecutable = false;
  } else {
    state = "WAIT";
    isExecutable = false;
  }

  let reason = "";
  if (isExecutable) {
    reason = `EXECUTION READY — BUY ${contractLabel} at ₹${optionEntry.toFixed(2)}, SL: ₹${optionStopLoss.toFixed(2)}, T1: ₹${target1.toFixed(2)}, T2: ₹${target2.toFixed(2)}.`;
  } else if (state === "WAITING_FOR_RETEST") {
    reason = `WAITING FOR RETEST — ${contractLabel} monitoring (LTP: ₹${optionEntry.toFixed(2)}).`;
  } else if (state === "RETEST_CONFIRMED") {
    reason = `RETEST CONFIRMED — ${contractLabel} awaiting trigger readiness (LTP: ₹${optionEntry.toFixed(2)}).`;
  } else {
    reason = `WAIT — underlying setup not executable (${spotState}).`;
  }

  return {
    state,
    isExecutable,
    contract: contractLabel,
    strike: targetStrike,
    optionType,
    token: selectedRow.token,
    optionLtp,
    optionEntry,
    optionStopLoss,
    optionRisk,
    target1,
    target2,
    reward1,
    reward2,
    riskReward1,
    riskReward2,
    volume,
    vwap10m,
    reason,
  };
}
