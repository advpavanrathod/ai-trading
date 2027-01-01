import type { OiSignal } from "../types";
import {
  SNIPER_AGREEMENT_CONFIG,
  SNIPER_LEG_WEIGHTS,
} from "./sniperAgreementEngine";

export { SNIPER_LEG_WEIGHTS };

export type QualityDirection = "LONG" | "SHORT";

export type QualityState =
  | "QUALIFIED"
  | "WATCH"
  | "AVOID"
  | "DATA_NOT_READY";

export interface SniperQualityLiquidity {
  state: "HIGH" | "MEDIUM" | "LOW" | "NOT_READY";
  score: number;
  reason: string;
}

export interface SniperQualityInput {
  direction: QualityDirection;

  agreementState:
    | "SNIPER_ARMED"
    | "WATCH"
    | "AVOID"
    | "DATA_NOT_READY";

  agreementHardVetoes?: string[];

  agreementCount: number;

  marketRegime:
    | "TRENDING_UP"
    | "TRENDING_DOWN"
    | "BREAKOUT_UP"
    | "BREAKOUT_DOWN"
    | "SIDEWAYS"
    | "UNKNOWN";

  structure15m:
    | "BULLISH"
    | "BEARISH"
    | "NEUTRAL"
    | "UNKNOWN";

  momentum5m:
    | "BULLISH"
    | "BEARISH"
    | "NEUTRAL"
    | "UNKNOWN";

  /**
   * Optional 3M impulse direction / metric from the live stream.
   */
  impulse3m?:
    | "BULLISH"
    | "BEARISH"
    | "NEUTRAL"
    | "UNKNOWN"
    | {
        direction?: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNKNOWN";
        change?: number | null;
        percent?: number | null;
        strength?: string | null;
        isReady?: boolean;
      }
    | null;

  oiSignal: OiSignal | null;

  oiPriceConfirmed: boolean;

  oiPriceReason?: string;

  volumeRatio?: number | null;

  rvolLevel?:
    | "LOW"
    | "NORMAL"
    | "ELEVATED"
    | "STRONG"
    | "EXCEPTIONAL"
    | null;

  volumeConfirmed?: boolean;

  atmVwapBias:
    | "BULLISH"
    | "BEARISH"
    | "NEUTRAL"
    | "UNKNOWN";

  atmVwapConfirmed?: boolean;

  fourLegBias:
    | "BULLISH"
    | "BEARISH"
    | "MIXED"
    | "NEUTRAL"
    | "INSUFFICIENT"
    | "UNKNOWN";

  fourLegStable: boolean;

  fourLegConfirmed?: boolean;

  breakoutRetest:
    | "BULLISH"
    | "BEARISH"
    | "NONE"
    | "FAILED"
    | "UNKNOWN";

  breakoutRetestConfirmed?: boolean;

  liquidity: SniperQualityLiquidity;

  dataReady: boolean;

  dangerousMarket?: boolean;

  reversalCooldown?: boolean;

  squeezeBonus?: number;
}

export interface SniperQualityFactor {
  key: string;
  label: string;
  points: number;
  maxPoints: number;
  status: "PASS" | "FAIL" | "NEUTRAL" | "NOT_READY";
  reason: string;
}

export interface SniperQualityResult {
  state: QualityState;
  direction: QualityDirection;
  score: number;
  triggerReady: boolean;
  reason: string;
  factors: SniperQualityFactor[];
}


function directionalBiasMatches(
  direction: QualityDirection,
  bias: "BULLISH" | "BEARISH"
): boolean {
  return (
    (direction === "LONG" && bias === "BULLISH") ||
    (direction === "SHORT" && bias === "BEARISH")
  );
}

/**
 * Directional OI interpretation.
 *
 * LONG:
 *   LONG_BUILDUP    = direct confirmation
 *   SHORT_COVERING  = bullish confirmation
 *
 * SHORT:
 *   SHORT_BUILDUP   = direct confirmation
 *   LONG_UNWINDING  = bearish confirmation
 */
function oiSupportsDirection(
  direction: QualityDirection,
  oiSignal: OiSignal | null
): boolean {
  if (!oiSignal) {
    return false;
  }

  if (direction === "LONG") {
    return (
      oiSignal === "LONG_BUILDUP" ||
      oiSignal === "SHORT_COVERING"
    );
  }

  return (
    oiSignal === "SHORT_BUILDUP" ||
    oiSignal === "LONG_UNWINDING"
  );
}

function makeFactor(
  key: string,
  label: string,
  points: number,
  maxPoints: number,
  status: SniperQualityFactor["status"],
  reason: string
): SniperQualityFactor {
  return {
    key,
    label,
    points,
    maxPoints,
    status,
    reason,
  };
}

export function calculateSniperQuality(
  input: SniperQualityInput
): SniperQualityResult {
  const {
    direction,
    agreementState,
    agreementCount,
    marketRegime,
    structure15m,
    momentum5m,
    impulse3m,
    oiSignal,
    oiPriceConfirmed,
    volumeRatio,
    rvolLevel,
    volumeConfirmed,
    atmVwapBias,
    atmVwapConfirmed,
    fourLegBias,
    fourLegStable,
    fourLegConfirmed,
    breakoutRetest,
    breakoutRetestConfirmed,
    liquidity,
    dataReady,
    dangerousMarket,
    reversalCooldown,
  } = input;

  /*
   * ============================================================
   * 1. HARD VETO / READINESS LAYER
   * ============================================================
   */

  if (!dataReady) {
    return {
      state: "DATA_NOT_READY",
      direction,
      score: 0,
      triggerReady: false,
      reason: "Upstream market data is not ready.",
      factors: [
        makeFactor(
          "DATA",
          "Data readiness",
          0,
          10,
          "NOT_READY",
          "Required upstream data is not ready."
        ),
      ],
    };
  }

  if (agreementState === "DATA_NOT_READY") {
    return {
      state: "DATA_NOT_READY",
      direction,
      score: 0,
      triggerReady: false,
      reason: "Sniper agreement engine data is not ready.",
      factors: [],
    };
  }

  const liquidityOnlyAvoid =
    agreementState === "AVOID" &&
    (liquidity.state === "MEDIUM" || liquidity.state === "LOW") &&
    !dangerousMarket &&
    !reversalCooldown &&
    (!input.agreementHardVetoes ||
      (input.agreementHardVetoes.length > 0 &&
        input.agreementHardVetoes.every(
          (v) => v === "LIQUIDITY_MEDIUM" || v === "LIQUIDITY_LOW"
        )));

  if (
    (agreementState === "AVOID" && !liquidityOnlyAvoid) ||
    dangerousMarket ||
    reversalCooldown
  ) {
    const reason =
      agreementState === "AVOID"
        ? "Sniper agreement is AVOID."
        : dangerousMarket
          ? "Dangerous market condition detected."
          : "Reversal cooldown is active.";

    return {
      state: "AVOID",
      direction,
      score: 0,
      triggerReady: false,
      reason,
      factors: [
        makeFactor(
          "HARD_VETO",
          "Hard veto",
          0,
          0,
          "FAIL",
          reason
        ),
      ],
    };
  }

  if (liquidity.state === "NOT_READY") {
    return {
      state: "AVOID",
      direction,
      score: 0,
      triggerReady: false,
      reason: `Liquidity veto: ${liquidity.reason}`,
      factors: [
        makeFactor(
          "LIQUIDITY",
          "Liquidity",
          0,
          10,
          "NOT_READY",
          liquidity.reason
        ),
      ],
    };
  }

  /*
   * Build all 8 quality factors even when agreementState is WATCH or
   * liquidity.state is LOW/MEDIUM so the UI surfaces live weighted setup
   * scores (e.g., 55 -> 70 -> 85) in real time. Qualification still strictly
   * requires SNIPER_ARMED + HIGH liquidity + score >= 75 below.
   */

  /*
   * ============================================================
   * 2. BUILD QUALITY FACTORS
   * ============================================================
   */

  const w = SNIPER_LEG_WEIGHTS;
  const factors: SniperQualityFactor[] = [];

  let score = 0;

  /*
   * ------------------------------------------------------------
   * MARKET REGIME
   * ------------------------------------------------------------
   */

  const regimeMatches =
    (direction === "LONG" &&
      (marketRegime === "TRENDING_UP" ||
        marketRegime === "BREAKOUT_UP")) ||
    (direction === "SHORT" &&
      (marketRegime === "TRENDING_DOWN" ||
        marketRegime === "BREAKOUT_DOWN"));

  if (regimeMatches) {
    factors.push(
      makeFactor(
        "MARKET_REGIME",
        "Market regime",
        w.MARKET_REGIME,
        w.MARKET_REGIME,
        "PASS",
        `Market regime supports ${direction}.`
      )
    );

    score += w.MARKET_REGIME;
  } else if (marketRegime === "SIDEWAYS") {
    factors.push(
      makeFactor(
        "MARKET_REGIME",
        "Market regime",
        0,
        w.MARKET_REGIME,
        "NEUTRAL",
        "Sideways market; directional edge is insufficient."
      )
    );
  } else {
    factors.push(
      makeFactor(
        "MARKET_REGIME",
        "Market regime",
        0,
        w.MARKET_REGIME,
        "FAIL",
        `Market regime does not support ${direction}.`
      )
    );
  }

  /*
   * ------------------------------------------------------------
   * 15M STRUCTURE
   * ------------------------------------------------------------
   */

  const structureMatches = directionalBiasMatches(
    direction,
    structure15m as "BULLISH" | "BEARISH"
  );

  if (
    structure15m !== "UNKNOWN" &&
    structure15m !== "NEUTRAL" &&
    structureMatches
  ) {
    factors.push(
      makeFactor(
        "STRUCTURE_15M",
        "15M structure",
        w.STRUCTURE_15M,
        w.STRUCTURE_15M,
        "PASS",
        `15M structure is aligned ${structure15m}.`
      )
    );

    score += w.STRUCTURE_15M;
  } else if (structure15m === "NEUTRAL") {
    factors.push(
      makeFactor(
        "STRUCTURE_15M",
        "15M structure",
        0,
        w.STRUCTURE_15M,
        "NEUTRAL",
        "15M structure is neutral."
      )
    );
  } else {
    factors.push(
      makeFactor(
        "STRUCTURE_15M",
        "15M structure",
        0,
        w.STRUCTURE_15M,
        "FAIL",
        `15M structure opposes ${direction}.`
      )
    );
  }

  /*
   * ------------------------------------------------------------
   * 5M MOMENTUM & 3M IMPULSE
   * ------------------------------------------------------------
   */

  const momentumMatches = directionalBiasMatches(
    direction,
    momentum5m as "BULLISH" | "BEARISH"
  );

  const impulse3mDir =
    typeof impulse3m === "string"
      ? impulse3m
      : impulse3m?.direction ?? "UNKNOWN";

  const impulse3mMatches =
    impulse3mDir !== "UNKNOWN" &&
    impulse3mDir !== "NEUTRAL" &&
    directionalBiasMatches(direction, impulse3mDir as "BULLISH" | "BEARISH");

  const impulse3mOpposes =
    impulse3mDir !== "UNKNOWN" &&
    impulse3mDir !== "NEUTRAL" &&
    !impulse3mMatches;

  const partialMomentumPoints = Math.ceil(w.MOMENTUM_5M / 2);

  const structureOpposes =
    structure15m !== "UNKNOWN" &&
    structure15m !== "NEUTRAL" &&
    !structureMatches;

  if (
    momentum5m !== "UNKNOWN" &&
    momentum5m !== "NEUTRAL" &&
    momentumMatches
  ) {
    if (impulse3mOpposes) {
      if (regimeMatches && structureMatches) {
        factors.push(
          makeFactor(
            "MOMENTUM_5M",
            "5M momentum & 3M impulse",
            partialMomentumPoints,
            w.MOMENTUM_5M,
            "NEUTRAL",
            `5M and 15M align in TRENDING regime; partial credit (${partialMomentumPoints}/${w.MOMENTUM_5M}) during minor 3M counter-pullback (${impulse3mDir}).`
          )
        );
        score += partialMomentumPoints;
      } else {
        factors.push(
          makeFactor(
            "MOMENTUM_5M",
            "5M momentum & 3M impulse",
            0,
            w.MOMENTUM_5M,
            "NEUTRAL",
            `5M momentum supports ${direction}, but 3M impulse opposes (${impulse3mDir}; counter-impulse conflict).`
          )
        );
      }
    } else {
      factors.push(
        makeFactor(
          "MOMENTUM_5M",
          "5M momentum & 3M impulse",
          w.MOMENTUM_5M,
          w.MOMENTUM_5M,
          "PASS",
          impulse3mMatches
            ? `5M momentum and 3M impulse support ${direction}.`
            : `5M momentum supports ${direction}.`
        )
      );

      score += w.MOMENTUM_5M;
    }
  } else if (momentum5m === "NEUTRAL") {
    if (impulse3mMatches && !structureOpposes) {
      factors.push(
        makeFactor(
          "MOMENTUM_5M",
          "5M momentum & 3M impulse",
          w.MOMENTUM_5M,
          w.MOMENTUM_5M,
          "PASS",
          `Early 3M impulse supports ${direction}.`
        )
      );

      score += w.MOMENTUM_5M;
    } else if (impulse3mMatches && structureOpposes) {
      factors.push(
        makeFactor(
          "MOMENTUM_5M",
          "5M momentum & 3M impulse",
          0,
          w.MOMENTUM_5M,
          "NEUTRAL",
          "3M impulse cannot override opposing 15M structure."
        )
      );
    } else if (impulse3mOpposes) {
      factors.push(
        makeFactor(
          "MOMENTUM_5M",
          "5M momentum & 3M impulse",
          0,
          w.MOMENTUM_5M,
          "FAIL",
          `3M impulse opposes ${direction}.`
        )
      );
    } else {
      factors.push(
        makeFactor(
          "MOMENTUM_5M",
          "5M momentum & 3M impulse",
          0,
          w.MOMENTUM_5M,
          "NEUTRAL",
          "5M momentum and 3M impulse are neutral."
        )
      );
    }
  } else {
    factors.push(
      makeFactor(
        "MOMENTUM_5M",
        "5M momentum & 3M impulse",
        0,
        w.MOMENTUM_5M,
        "FAIL",
        `5M momentum opposes ${direction}.`
      )
    );
  }

  /*
   * ------------------------------------------------------------
   * OI + PRICE
   * ------------------------------------------------------------
   */

  const oiDirectional =
    oiPriceConfirmed &&
    oiSupportsDirection(direction, oiSignal);

  if (oiDirectional) {
    factors.push(
      makeFactor(
        "OI_PRICE",
        "OI + price",
        w.OI_PRICE,
        w.OI_PRICE,
        "PASS",
        input.oiPriceReason ||
          `${oiSignal} provides directional confirmation for ${direction}.`
      )
    );

    score += w.OI_PRICE;
  } else {
    factors.push(
      makeFactor(
        "OI_PRICE",
        "OI + price",
        0,
        w.OI_PRICE,
        "NEUTRAL",
        input.oiPriceReason ||
          "Directional OI + price confirmation is not established."
      )
    );
  }

  /*
   * ------------------------------------------------------------
   * VOLUME
   * ------------------------------------------------------------
   */

  const volRatio = volumeRatio ?? null;

  const volumeIsGood =
    (typeof volRatio === "number" && Number.isFinite(volRatio) && volRatio >= 1.0) ||
    (volRatio === null && volumeConfirmed === true);

  if (volumeIsGood) {
    factors.push(
      makeFactor(
        "VOLUME",
        "Volume / Participation",
        w.VOLUME,
        w.VOLUME,
        "PASS",
        `Volume participation is confirmed${
          typeof volRatio === "number"
            ? ` (${volRatio.toFixed(2)}x average${rvolLevel ? ` — ${rvolLevel}` : ""})`
            : ""
        }.`
      )
    );

    score += w.VOLUME;
  } else {
    factors.push(
      makeFactor(
        "VOLUME",
        "Volume / Participation",
        0,
        w.VOLUME,
        "NEUTRAL",
        typeof volRatio === "number" && Number.isFinite(volRatio)
          ? `Relative volume is below normal (${volRatio.toFixed(2)}x average).`
          : "Volume participation is insufficient."
      )
    );
  }

  /*
   * ------------------------------------------------------------
   * ATM VWAP
   *
   * IMPORTANT:
   * An explicitly opposing confirmed VWAP is a BLOCKER.
   * It is NOT merely a score deduction.
   * ------------------------------------------------------------
   */

  const vwapMatches =
    atmVwapConfirmed === true &&
    directionalBiasMatches(
      direction,
      atmVwapBias as "BULLISH" | "BEARISH"
    );

  if (vwapMatches) {
    factors.push(
      makeFactor(
        "ATM_VWAP",
        "ATM VWAP",
        w.ATM_VWAP,
        w.ATM_VWAP,
        "PASS",
        `ATM VWAP confirms ${direction}.`
      )
    );

    score += w.ATM_VWAP;
  } else if (
    atmVwapConfirmed === true &&
    (atmVwapBias === "BULLISH" || atmVwapBias === "BEARISH")
  ) {
    factors.push(
      makeFactor(
        "ATM_VWAP",
        "ATM VWAP",
        0,
        w.ATM_VWAP,
        "FAIL",
        `ATM VWAP opposes ${direction}.`
      )
    );
  } else {
    factors.push(
      makeFactor(
        "ATM_VWAP",
        "ATM VWAP",
        0,
        w.ATM_VWAP,
        "NEUTRAL",
        "ATM VWAP is not directionally confirmed."
      )
    );
  }

  /*
   * ------------------------------------------------------------
   * FOUR-LEG STABILITY
   *
   * Explicit opposing confirmation is a BLOCKER.
   * ------------------------------------------------------------
   */

  const fourLegMatches =
    fourLegStable &&
    fourLegConfirmed === true &&
    directionalBiasMatches(
      direction,
      fourLegBias as "BULLISH" | "BEARISH"
    );

  if (fourLegMatches) {
    factors.push(
      makeFactor(
        "FOUR_LEG_STABILITY",
        "Four-leg stability",
        w.FOUR_LEG_STABILITY,
        w.FOUR_LEG_STABILITY,
        "PASS",
        `Four-leg confirmation supports ${direction}.`
      )
    );

    score += w.FOUR_LEG_STABILITY;
  } else if (
    fourLegConfirmed === true &&
    (fourLegBias === "BULLISH" ||
      fourLegBias === "BEARISH") &&
    !directionalBiasMatches(
      direction,
      fourLegBias
    )
  ) {
    factors.push(
      makeFactor(
        "FOUR_LEG_STABILITY",
        "Four-leg stability",
        0,
        w.FOUR_LEG_STABILITY,
        "FAIL",
        `Four-leg confirmation opposes ${direction}.`
      )
    );
  } else {
    factors.push(
      makeFactor(
        "FOUR_LEG_STABILITY",
        "Four-leg stability",
        0,
        w.FOUR_LEG_STABILITY,
        "NEUTRAL",
        "Four-leg confirmation is not established."
      )
    );
  }

  /*
   * ------------------------------------------------------------
   * BREAKOUT / RETEST
   *
   * Explicit opposing confirmation is a BLOCKER.
   * ------------------------------------------------------------
   */

  const breakoutMatches =
    breakoutRetestConfirmed === true &&
    directionalBiasMatches(
      direction,
      breakoutRetest as "BULLISH" | "BEARISH"
    );

  if (breakoutMatches) {
    factors.push(
      makeFactor(
        "BREAKOUT_RETEST",
        "Breakout / retest",
        w.BREAKOUT_RETEST,
        w.BREAKOUT_RETEST,
        "PASS",
        `Breakout/retest confirms ${direction}.`
      )
    );

    score += w.BREAKOUT_RETEST;
  } else if (
    breakoutRetestConfirmed === true &&
    (breakoutRetest === "BULLISH" ||
      breakoutRetest === "BEARISH") &&
    !directionalBiasMatches(
      direction,
      breakoutRetest
    )
  ) {
    factors.push(
      makeFactor(
        "BREAKOUT_RETEST",
        "Breakout / retest",
        0,
        w.BREAKOUT_RETEST,
        "FAIL",
        `Breakout/retest confirmation opposes ${direction}.`
      )
    );
  } else {
    factors.push(
      makeFactor(
        "BREAKOUT_RETEST",
        "Breakout / retest",
        0,
        w.BREAKOUT_RETEST,
        "NEUTRAL",
        "No confirmed breakout/retest entry."
      )
    );
  }

  /*
   * ============================================================
   * 3. FINAL QUALITY GATE
   * ============================================================
   */

  const squeezeBonus =
    typeof input.squeezeBonus === "number" &&
    Number.isFinite(input.squeezeBonus) &&
    input.squeezeBonus > 0
      ? input.squeezeBonus
      : 0;
  score = Math.max(0, Math.min(100, score + squeezeBonus));

  if (liquidity.state === "LOW") {
    factors.push(
      makeFactor(
        "LIQUIDITY",
        "Liquidity",
        0,
        10,
        "FAIL",
        liquidity.reason
      )
    );
    return {
      state: "AVOID",
      direction,
      score,
      triggerReady: false,
      reason: `Liquidity veto: ${liquidity.reason}`,
      factors,
    };
  }

  const isCleanTrendDrift =
    regimeMatches && structureMatches && momentumMatches;

  const hasBlockingFailure = factors.some(
    (factor) =>
      factor.status === "FAIL" &&
      (
        factor.key === "MARKET_REGIME" ||
        factor.key === "STRUCTURE_15M" ||
        factor.key === "MOMENTUM_5M" ||
        factor.key === "ATM_VWAP" ||
        factor.key === "FOUR_LEG_STABILITY" ||
        (factor.key === "BREAKOUT_RETEST" && !isCleanTrendDrift)
      )
  );

  const oiConfirmedForQualification =
    oiPriceConfirmed &&
    oiSupportsDirection(direction, oiSignal);

  const volumeRatioHigh =
    typeof volRatio === "number" &&
    Number.isFinite(volRatio) &&
    volRatio >= 1.5;

  const earlyMomentumSidewaysBypass =
    marketRegime === "SIDEWAYS" &&
    oiConfirmedForQualification &&
    fourLegMatches &&
    vwapMatches &&
    (volumeIsGood || volumeRatioHigh) &&
    score >= SNIPER_AGREEMENT_CONFIG.EARLY_MOMENTUM_MIN_SCORE;

  /*
   * Qualification requires:
   *
   * 1. Armed upstream agreement
   * 2. No blocking technical opposition
   * 3. Directional OI + price confirmation
   * 4. Score >= 75
   * 5. Strong liquidity
   */
  const qualifies =
    agreementState === "SNIPER_ARMED" &&
    agreementCount >= 7 &&
    (marketRegime !== "SIDEWAYS" || earlyMomentumSidewaysBypass) &&
    !hasBlockingFailure &&
    oiConfirmedForQualification &&
    liquidity.state === "HIGH" &&
    score >= 75;

  if (qualifies) {
    return {
      state: "QUALIFIED",
      direction,
      score,
      triggerReady: true,
      reason:
        `High-quality ${direction} setup: ` +
        `${agreementCount}/8 sniper agreement, ` +
        `directional OI/price confirmation, ` +
        `strong liquidity and aligned technical structure.`,
      factors,
    };
  }

  /*
   * Anything that is technically incomplete but not a hard
   * safety veto remains WATCH.
   */
  const watchReasons: string[] = [];

  if (agreementState !== "SNIPER_ARMED" && agreementCount >= 7) {
    watchReasons.push(
      `sniper agreement is ${agreementState} (critical confirmation incomplete)`
    );
  }

  if (agreementCount < 7) {
    watchReasons.push(
      `agreement only ${agreementCount}/8`
    );
  }

  if (marketRegime === "SIDEWAYS" && !earlyMomentumSidewaysBypass) {
    watchReasons.push(
      "market regime is SIDEWAYS"
    );
  }

  if (hasBlockingFailure) {
    watchReasons.push(
      "one or more directional factors oppose the trade"
    );
  }

  if (!oiConfirmedForQualification) {
    watchReasons.push(
      "directional OI + price confirmation is missing"
    );
  }

  if (liquidity.state !== "HIGH") {
    watchReasons.push(
      "liquidity is not HIGH"
    );
  }

  if (score < 75) {
    watchReasons.push(
      `quality score ${score}/100 is below 75`
    );
  }

  return {
    state: "WATCH",
    direction,
    score,
    triggerReady: false,
    reason:
      watchReasons.length > 0
        ? `Setup remains WATCH: ${watchReasons.join("; ")}.`
        : "Setup is not yet qualified.",
    factors,
  };
}

/**
 * Convenience helper for UI/debugging.
 */
export function getSniperQualityLabel(
  state: QualityState
): string {
  switch (state) {
    case "QUALIFIED":
      return "SNIPER QUALITY QUALIFIED";

    case "WATCH":
      return "WATCH";

    case "AVOID":
      return "AVOID";

    case "DATA_NOT_READY":
      return "DATA NOT READY";

    default:
      return state;
  }
}