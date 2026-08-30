import type { AgreementState } from "./sniperAgreementEngine";
import type {
  SniperQualityResult,
} from "./sniperQualityEngine";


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

export interface SniperDecisionInput {
  agreementState: AgreementState;

  quality: SniperQualityResult | null;

  trigger: SniperTriggerResult | null;

  dataReady: boolean;

  dangerousMarket?: boolean;

  reversalCooldown?: boolean;
}

export interface SniperDecisionFactor {
  key: string;
  label: string;
  status: "PASS" | "FAIL" | "NEUTRAL" | "NOT_READY";
  reason: string;
}

export interface SniperDecisionResult {
  state: SniperDecisionState;

  direction: SniperDecisionDirection;

  score: number;

  triggerReady: boolean;

  entryPrice: number | null;

  stopLoss: number | null;

  target1: number | null;

  target2: number | null;

  risk: number;

  reward1: number;

  reward2: number;

  riskReward1: number;

  riskReward2: number;

  triggerType:TriggerType;

  reason: string;

  factors: SniperDecisionFactor[];
}

function waitResult(
  direction: SniperDecisionDirection,
  reason: string,
  factors: SniperDecisionFactor[] = []
): SniperDecisionResult {
  return {
    state: "WAIT",
    direction,
    score: 0,

    triggerReady: false,

    entryPrice: null,
    stopLoss: null,
    target1: null,
    target2: null,

    risk: 0,
    reward1: 0,
    reward2: 0,

    riskReward1: 0,
    riskReward2: 0,

    triggerType: "NONE",

    reason,
    factors,
  };
}

function avoidResult(
  direction: SniperDecisionDirection,
  reason: string,
  factors: SniperDecisionFactor[] = []
): SniperDecisionResult {
  return {
    ...waitResult(direction, reason, factors),
    state: "AVOID",
  };
}

function dataNotReadyResult(
  direction: SniperDecisionDirection,
  reason: string,
  factors: SniperDecisionFactor[] = []
): SniperDecisionResult {
  return {
    ...waitResult(direction, reason, factors),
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
      factors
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
      factors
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
      factors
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
      factors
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
      factors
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
      factors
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
      factors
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
      factors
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
      factors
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
      factors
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
      factors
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
      factors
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
      factors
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
      factors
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
   * 7. FINAL TRADE READY
   * ---------------------------------------------------------
   */

  const finalDirection =
    input.trigger.direction ??
    input.quality.direction ??
    null;

  return {
    state: "TRADE_READY",

    direction: finalDirection,

    score: input.quality.score,

    triggerReady: true,

    entryPrice: input.trigger.entryPrice,
    stopLoss: input.trigger.stopLoss,
    target1: input.trigger.target1,
    target2: input.trigger.target2,

    risk: input.trigger.risk,
    reward1: input.trigger.reward1,
    reward2: input.trigger.reward2,

    riskReward1: input.trigger.riskReward1,
    riskReward2: input.trigger.riskReward2,

    triggerType: input.trigger.triggerType,

    reason:
      finalDirection === "LONG"
        ? "TRADE READY — qualified LONG setup with confirmed entry trigger."
        : finalDirection === "SHORT"
          ? "TRADE READY — qualified SHORT setup with confirmed entry trigger."
          : "TRADE READY — confirmed setup.",

    factors,
  };
}