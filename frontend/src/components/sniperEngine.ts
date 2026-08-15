// ============================================================
// PAVAN AI — SNIPER ENGINE
// STEP 31-1
//
// Purpose:
// Convert already-confirmed market information into a
// strict sniper decision.
//
// IMPORTANT:
// This module is completely offline.
// It does NOT:
// - call broker APIs
// - access the internet
// - place orders
// - depend on live market data
//
// Decision:
//     BUY_CE
//     BUY_PE
//     WAIT
// ============================================================

export type SniperBias =
  | "BULLISH"
  | "BEARISH"
  | "NEUTRAL";

export type SniperDecision =
  | "BUY_CE"
  | "BUY_PE"
  | "WAIT";

export type SniperInput = {
  // Overall NIFTY directional bias
  overallBias: SniperBias;

  // Current market confidence from the existing
  // Overall Nifty Bias engine.
  confidence: number;

  // Existing trade-readiness result.
  tradeReadiness:
    | "READY"
    | "WATCH"
    | "WAIT";

  // Existing timeframe agreement.
  timeframeAgreement: boolean;

  // Existing CE/PE agreement.
  optionChainAgreement: boolean;

  // Existing ATM confirmation.
  atmAgreement: boolean;

  // Number of active contracts.
  activeContracts: number;

  // Existing weighted market score.
  weightedScore: number;
};

export type SniperResult = {
  decision: SniperDecision;

  bias: SniperBias;

  confidence: number;

  score: number;

  reason: string;

  confirmations: {
    timeframe: boolean;
    optionChain: boolean;
    atm: boolean;
    tradeReadiness: boolean;
  };
};

// ============================================================
// CONFIGURATION
// ============================================================

export const SNIPER_MIN_CONFIDENCE = 70;

export const SNIPER_MIN_ACTIVE_CONTRACTS = 4;

// ============================================================
// MAIN SNIPER ENGINE
// ============================================================

export function calculateSniperDecision(
  input: SniperInput
): SniperResult {

  const confirmations = {
    timeframe: input.timeframeAgreement,
    optionChain: input.optionChainAgreement,
    atm: input.atmAgreement,
    tradeReadiness:
      input.tradeReadiness === "READY",
  };

  // ----------------------------------------------------------
  // HARD WAIT #1
  // No directional bias.
  // ----------------------------------------------------------

  if (input.overallBias === "NEUTRAL") {
    return {
      decision: "WAIT",
      bias: input.overallBias,
      confidence: input.confidence,
      score: input.weightedScore,
      reason:
        "WAIT — No clear NIFTY directional bias.",
      confirmations,
    };
  }

  // ----------------------------------------------------------
  // HARD WAIT #2
  // Confidence below sniper threshold.
  // ----------------------------------------------------------

  if (
    input.confidence <
    SNIPER_MIN_CONFIDENCE
  ) {
    return {
      decision: "WAIT",
      bias: input.overallBias,
      confidence: input.confidence,
      score: input.weightedScore,
      reason:
        `WAIT — Confidence below ${SNIPER_MIN_CONFIDENCE}%.`,
      confirmations,
    };
  }

  // ----------------------------------------------------------
  // HARD WAIT #3
  // Existing Trade Readiness must be READY.
  // ----------------------------------------------------------

  if (
    input.tradeReadiness !== "READY"
  ) {
    return {
      decision: "WAIT",
      bias: input.overallBias,
      confidence: input.confidence,
      score: input.weightedScore,
      reason:
        "WAIT — Existing trade-readiness engine is not READY.",
      confirmations,
    };
  }

  // ----------------------------------------------------------
  // HARD WAIT #4
  // 1M and 5M must agree.
  // ----------------------------------------------------------

  if (
    !input.timeframeAgreement
  ) {
    return {
      decision: "WAIT",
      bias: input.overallBias,
      confidence: input.confidence,
      score: input.weightedScore,
      reason:
        "WAIT — 1M and 5M timeframe confirmation is missing.",
      confirmations,
    };
  }

  // ----------------------------------------------------------
  // HARD WAIT #5
  // CE and PE must agree.
  // ----------------------------------------------------------

  if (
    !input.optionChainAgreement
  ) {
    return {
      decision: "WAIT",
      bias: input.overallBias,
      confidence: input.confidence,
      score: input.weightedScore,
      reason:
        "WAIT — CE/PE option-chain confirmation is missing.",
      confirmations,
    };
  }

  // ----------------------------------------------------------
  // HARD WAIT #6
  // ATM must confirm.
  // ----------------------------------------------------------

  if (!input.atmAgreement) {
    return {
      decision: "WAIT",
      bias: input.overallBias,
      confidence: input.confidence,
      score: input.weightedScore,
      reason:
        "WAIT — ATM confirmation is missing.",
      confirmations,
    };
  }

  // ----------------------------------------------------------
  // HARD WAIT #7
  // Need sufficient active contracts.
  // ----------------------------------------------------------

  if (
    input.activeContracts <
    SNIPER_MIN_ACTIVE_CONTRACTS
  ) {
    return {
      decision: "WAIT",
      bias: input.overallBias,
      confidence: input.confidence,
      score: input.weightedScore,
      reason:
        "WAIT — Not enough active contracts.",
      confirmations,
    };
  }

  // ----------------------------------------------------------
  // FINAL DIRECTION
  // ----------------------------------------------------------

  if (input.overallBias === "BULLISH") {
    return {
      decision: "BUY_CE",
      bias: input.overallBias,
      confidence: input.confidence,
      score: input.weightedScore,
      reason:
        "SNIPER CE — All major confirmations are aligned.",
      confirmations,
    };
  }

  if (input.overallBias === "BEARISH") {
    return {
      decision: "BUY_PE",
      bias: input.overallBias,
      confidence: input.confidence,
      score: input.weightedScore,
      reason:
        "SNIPER PE — All major confirmations are aligned.",
      confirmations,
    };
  }

  // ----------------------------------------------------------
  // SAFETY FALLBACK
  // ----------------------------------------------------------

  return {
    decision: "WAIT",
    bias: input.overallBias,
    confidence: input.confidence,
    score: input.weightedScore,
    reason:
      "WAIT — No valid sniper direction.",
    confirmations,
  };
}