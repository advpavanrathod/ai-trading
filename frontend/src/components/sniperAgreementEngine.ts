import type { OiSignal } from "../types";

export type AgreementDirection = "LONG" | "SHORT";

export type AgreementState =
  | "SNIPER_ARMED"
  | "WATCH"
  | "AVOID"
  | "DATA_NOT_READY";

export type AgreementLegKey =
  | "MARKET_REGIME"
  | "STRUCTURE_15M"
  | "MOMENTUM_5M"
  | "OI_PRICE"
  | "VOLUME"
  | "ATM_VWAP"
  | "FOUR_LEG_STABILITY"
  | "BREAKOUT_RETEST";

export type LegStatus =
  | "PASS"
  | "FAIL"
  | "NEUTRAL"
  | "NOT_READY";

export interface AgreementLeg {
  key: AgreementLegKey;
  label: string;
  status: LegStatus;
  direction: AgreementDirection | null;
  points: number;
  maxPoints: number;
  reason: string;
}

export interface LiquidityAssessment {
  state:
    | "HIGH"
    | "MEDIUM"
    | "LOW"
    | "NOT_READY";
  score: number;
  reason: string;
}

export interface SniperAgreementInput {
  direction: AgreementDirection;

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

  /**
   * True only when directional OI + price confirmation
   * has actually been established by the upstream engine.
   */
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

  liquidity: LiquidityAssessment;

  dataReady: boolean;

  dangerousMarket?: boolean;
  reversalCooldown?: boolean;

  /**
   * Optional hard veto supplied by the existing engines.
   * Keep this false unless an existing engine has explicitly
   * rejected the setup.
   */
  existingEngineVeto?: boolean;
  existingEngineVetoReason?: string;

  /**
   * Optional writer-squeeze bonus synced with sniperQualityEngine
   * so both engines evaluate the 75-point threshold consistently.
   */
  squeezeBonus?: number;
}

export interface SniperAgreementResult {
  state: AgreementState;

  direction: AgreementDirection | null;

  score: number;

  agreementCount: number;
  eligibleLegCount: number;
  requiredAgreement: number;

  legs: AgreementLeg[];

  liquidity: LiquidityAssessment;

  hardVetoes: string[];
  reasons: string[];

  summary: string;
}

/**
 * Exported 8-leg scoring weights (shared with sniperQualityEngine).
 * Total must equal 100.
 *
 * Rebalanced slightly toward leading OI / Option Flow:
 * - STRUCTURE_15M:   15 -> 10 (-5, lagging Spot)
 * - BREAKOUT_RETEST: 10 -> 5  (-5, lagging Spot)
 * - OI_PRICE:        15 -> 20 (+5, leading OI/Flow)
 * - ATM_VWAP:        10 -> 15 (+5, leading OI/Flow)
 */
export const SNIPER_LEG_WEIGHTS: Record<AgreementLegKey, number> = {
  MARKET_REGIME: 15,
  STRUCTURE_15M: 10,
  MOMENTUM_5M: 15,
  OI_PRICE: 20,
  VOLUME: 10,
  ATM_VWAP: 15,
  FOUR_LEG_STABILITY: 10,
  BREAKOUT_RETEST: 5,
} as const;

/**
 * ==========================================================
 * SNIPER AGREEMENT CONFIGURATION
 * ==========================================================
 *
 * Max-point model (from SNIPER_LEG_WEIGHTS):
 *
 * MARKET REGIME        15
 * 15M STRUCTURE        10
 * 5M MOMENTUM          15
 * OI + PRICE           20
 * VOLUME               10
 * ATM OPTION VWAP      15
 * FOUR-LEG STABILITY   10
 * BREAKOUT / RETEST    5
 *
 * TOTAL                100
 *
 * Required agreement:
 * 7 / 8
 *
 * Minimum score:
 * 75
 *
 * IMPORTANT:
 * 7/8 is permitted ONLY when the missing leg is
 * NON-CRITICAL.
 *
 * Critical legs:
 *
 * MARKET_REGIME
 * STRUCTURE_15M
 * OI_PRICE
 * FOUR_LEG_STABILITY
 */
export const SNIPER_AGREEMENT_CONFIG = {
  REQUIRED_AGREEMENT: 7,

  ARM_SCORE: 75,

  /**
   * Minimum score required for an EARLY_MOMENTUM bypass when
   * MARKET_REGIME or STRUCTURE_15M is NEUTRAL (never FAIL).
   */
  EARLY_MOMENTUM_MIN_SCORE: 85,

  MIN_LIQUIDITY: "HIGH" as const,

  MAX_VERTICAL_VOLUME_RATIO: 4.5,

  MIN_VOLUME_RATIO: 1.0,

  LEG_WEIGHTS: SNIPER_LEG_WEIGHTS,

  /**
   * These four legs are mandatory directional gates.
   *
   * They must PASS before SNIPER_ARMED is allowed, except that
   * MARKET_REGIME / STRUCTURE_15M may be NEUTRAL under strict
   * EARLY_MOMENTUM confirmation (OI_PRICE + FOUR_LEG_STABILITY +
   * ATM_VWAP + VOLUME passing and score >= EARLY_MOMENTUM_MIN_SCORE).
   */
  CRITICAL_LEGS: [
    "MARKET_REGIME",
    "STRUCTURE_15M",
    "OI_PRICE",
    "FOUR_LEG_STABILITY",
  ] as const,
} as const;

/**
 * ==========================================================
 * DIRECTIONAL STATUS
 * ==========================================================
 *
 * IMPORTANT:
 *
 * SIDEWAYS is NEUTRAL.
 *
 * It must NEVER be interpreted as SHORT merely because
 * it is not bullish.
 */
function directionalStatus(
  actual: string,
  wanted: AgreementDirection
): {
  status: LegStatus;
  direction: AgreementDirection | null;
} {
  /**
   * No usable data.
   */
  if (actual === "UNKNOWN") {
    return {
      status: "NOT_READY",
      direction: null,
    };
  }

  /**
   * Explicit neutral states.
   *
   * SIDEWAYS is deliberately handled here.
   */
  if (
    actual === "NEUTRAL" ||
    actual === "SIDEWAYS"
  ) {
    return {
      status: "NEUTRAL",
      direction: null,
    };
  }

  /**
   * Genuine LONG states.
   */
  if (
    actual === "BULLISH" ||
    actual === "TRENDING_UP" ||
    actual === "BREAKOUT_UP"
  ) {
    return wanted === "LONG"
      ? {
          status: "PASS",
          direction: "LONG",
        }
      : {
          status: "FAIL",
          direction: "LONG",
        };
  }

  /**
   * Genuine SHORT states.
   */
  if (
    actual === "BEARISH" ||
    actual === "TRENDING_DOWN" ||
    actual === "BREAKOUT_DOWN"
  ) {
    return wanted === "SHORT"
      ? {
          status: "PASS",
          direction: "SHORT",
        }
      : {
          status: "FAIL",
          direction: "SHORT",
        };
  }

  /**
   * Unknown/non-directional value.
   *
   * Never automatically convert an unknown value into SHORT.
   */
  return {
    status: "NEUTRAL",
    direction: null,
  };
}

/**
 * ==========================================================
 * OI SIGNAL -> TRADE DIRECTION
 * ==========================================================
 */
function oiDirection(
  signal: OiSignal | null
): AgreementDirection | null {
  if (!signal) {
    return null;
  }

  if (
    signal === "LONG_BUILDUP" ||
    signal === "SHORT_COVERING"
  ) {
    return "LONG";
  }

  if (
    signal === "SHORT_BUILDUP" ||
    signal === "LONG_UNWINDING"
  ) {
    return "SHORT";
  }

  return null;
}

/**
 * ==========================================================
 * LEG BUILDER
 * ==========================================================
 */
function makeLeg(
  key: AgreementLegKey,
  label: string,
  maxPoints: number,
  status: LegStatus,
  direction: AgreementDirection | null,
  points: number,
  reason: string
): AgreementLeg {
  return {
    key,
    label,
    maxPoints,
    status,
    direction,
    points,
    reason,
  };
}

/**
 * ==========================================================
 * BUILD ALL 8 AGREEMENT LEGS
 * ==========================================================
 */
function buildLegs(
  input: SniperAgreementInput
): AgreementLeg[] {
  const w = SNIPER_LEG_WEIGHTS;

  /**
   * --------------------------------------------------------
   * MARKET REGIME
   * --------------------------------------------------------
   */
  const regime = directionalStatus(
    input.marketRegime,
    input.direction
  );

  /**
   * --------------------------------------------------------
   * 15M STRUCTURE
   * --------------------------------------------------------
   */
  const structure = directionalStatus(
    input.structure15m,
    input.direction
  );

  /**
   * --------------------------------------------------------
   * 5M MOMENTUM & 3M IMPULSE
   * --------------------------------------------------------
   *
   * Hierarchy: 15M (Context) > 5M (Structure) > 3M (Impulse).
   * 3M impulse confirms momentum acceleration without overriding
   * higher-timeframe context.
   */
  const momentum5m = directionalStatus(
    input.momentum5m,
    input.direction
  );

  const impulse3mDir =
    typeof input.impulse3m === "string"
      ? input.impulse3m
      : input.impulse3m?.direction ?? "UNKNOWN";

  const impulse3mChange =
    typeof input.impulse3m === "object" && input.impulse3m !== null
      ? input.impulse3m.change ?? null
      : null;

  const impulse3mStrength =
    typeof input.impulse3m === "object" && input.impulse3m !== null
      ? input.impulse3m.strength ?? null
      : null;

  const impulse3m = directionalStatus(
    impulse3mDir,
    input.direction
  );

  let momentumStatus: LegStatus = "NOT_READY";
  let momentumDirection: AgreementDirection | null = null;
  let momentumPoints = 0;
  let momentumReason = "5-minute momentum data is not ready.";

  if (momentum5m.status === "PASS") {
    // 5M momentum aligns with the proposed direction
    if (impulse3m.status === "FAIL") {
      if (regime.status === "PASS" && structure.status === "PASS") {
        // Minor 3M counter-pullback inside aligned 15M + 5M trend -> partial credit
        const partialPoints = Math.ceil(w.MOMENTUM_5M / 2);
        momentumStatus = "NEUTRAL";
        momentumDirection = input.direction;
        momentumPoints = partialPoints;
        momentumReason = `5M and 15M align in TRENDING regime; partial credit (${partialPoints}/${w.MOMENTUM_5M}) during minor 3M counter-pullback (${impulse3mDir}).`;
      } else {
        // 3M counter-impulse opposes 5M momentum -> conflict blocks momentum confirmation
        momentumStatus = "NEUTRAL";
        momentumDirection = null;
        momentumPoints = 0;
        momentumReason = `5M momentum agrees, but 3M impulse opposes (${impulse3mDir}; counter-impulse conflict).`;
      }
    } else if (impulse3m.status === "PASS") {
      // Both 5M momentum and 3M impulse agree -> strong aligned momentum
      momentumStatus = "PASS";
      momentumDirection = input.direction;
      momentumPoints = w.MOMENTUM_5M;
      momentumReason = `5M momentum and 3M impulse confirm ${input.direction}${
        impulse3mChange !== null
          ? ` (${impulse3mChange > 0 ? "+" : ""}${impulse3mChange.toFixed(1)} pts${impulse3mStrength ? `, ${impulse3mStrength}` : ""})`
          : ""
      }.`;
    } else {
      // 5M agrees, 3M is neutral/warming up
      momentumStatus = "PASS";
      momentumDirection = input.direction;
      momentumPoints = w.MOMENTUM_5M;
      momentumReason = "5-minute momentum agrees.";
    }
  } else if (momentum5m.status === "NEUTRAL") {
    // 5M is neutral
    if (impulse3m.status === "PASS" && structure.status !== "FAIL") {
      // 3M early impulse active while 15M structure is not opposing
      momentumStatus = "PASS";
      momentumDirection = input.direction;
      momentumPoints = w.MOMENTUM_5M;
      momentumReason = `Early 3-minute impulse confirms ${input.direction}${
        impulse3mChange !== null
          ? ` (${impulse3mChange > 0 ? "+" : ""}${impulse3mChange.toFixed(1)} pts${impulse3mStrength ? `, ${impulse3mStrength}` : ""})`
          : ""
      }.`;
    } else if (impulse3m.status === "PASS" && structure.status === "FAIL") {
      momentumStatus = "NEUTRAL";
      momentumDirection = null;
      momentumPoints = 0;
      momentumReason = "3-minute impulse cannot override opposing 15-minute context.";
    } else if (impulse3m.status === "FAIL") {
      momentumStatus = "FAIL";
      momentumDirection = impulse3m.direction;
      momentumPoints = 0;
      momentumReason = "3-minute impulse opposes the proposed direction.";
    } else {
      momentumStatus = "NEUTRAL";
      momentumDirection = null;
      momentumPoints = 0;
      momentumReason = "5-minute momentum and 3-minute impulse are neutral.";
    }
  } else if (momentum5m.status === "FAIL") {
    momentumStatus = "FAIL";
    momentumDirection = momentum5m.direction;
    momentumPoints = 0;
    momentumReason = "5-minute momentum opposes the proposed direction.";
  } else {
    // NOT_READY
    if (impulse3m.status === "PASS" && structure.status !== "FAIL") {
      momentumStatus = "PASS";
      momentumDirection = input.direction;
      momentumPoints = w.MOMENTUM_5M;
      momentumReason = `Early 3-minute impulse confirms ${input.direction}.`;
    } else {
      momentumStatus = "NOT_READY";
      momentumDirection = null;
      momentumPoints = 0;
      momentumReason = "5-minute momentum data is not ready.";
    }
  }

  /**
   * --------------------------------------------------------
   * OI + PRICE
   * --------------------------------------------------------
   *
   * IMPORTANT:
   *
   * If oiPriceConfirmed is false, this is NEUTRAL.
   *
   * It is NOT PASS.
   * It is NOT NOT_READY.
   *
   * The upstream engine explicitly tells us whether
   * directional confirmation exists.
   */
  let oiStatus: LegStatus = "NEUTRAL";

  let oiDir: AgreementDirection | null = null;

  if (input.oiPriceConfirmed) {
    oiDir = oiDirection(input.oiSignal);

    oiStatus =
      oiDir === input.direction
        ? "PASS"
        : oiDir
          ? "FAIL"
          : "NEUTRAL";
  }

  /**
   * --------------------------------------------------------
   * VOLUME / RELATIVE PARTICIPATION (RVOL)
   * --------------------------------------------------------
   */
  const volumeRatio =
    input.volumeRatio ?? null;
  const rvolLevel =
    input.rvolLevel ?? null;

  let volumeStatus: LegStatus = "NOT_READY";
  let volumePoints = 0;
  let volumeReason = "Volume data is not ready.";

  if (
    volumeRatio !== null &&
    Number.isFinite(volumeRatio)
  ) {
    if (
      volumeRatio >=
      SNIPER_AGREEMENT_CONFIG.MIN_VOLUME_RATIO
    ) {
      volumeStatus = "PASS";
      volumePoints = w.VOLUME;
      volumeReason = `Participation confirmed (${volumeRatio.toFixed(2)}x RVOL${
        rvolLevel ? ` — ${rvolLevel}` : ""
      }).`;
    } else {
      volumeStatus = "NEUTRAL";
      volumePoints = 0;
      volumeReason = `Relative volume is below normal (${volumeRatio.toFixed(2)}x RVOL — minimum ${SNIPER_AGREEMENT_CONFIG.MIN_VOLUME_RATIO}x required).`;
    }
  } else if (input.volumeConfirmed === true) {
    volumeStatus = "PASS";
    volumePoints = w.VOLUME;
    volumeReason = "Participation is confirmed.";
  } else if (input.volumeConfirmed === false) {
    volumeStatus = "NEUTRAL";
    volumePoints = 0;
    volumeReason = "Volume participation is insufficient.";
  } else {
    volumeStatus = "NOT_READY";
    volumePoints = 0;
    volumeReason = "Volume data is not ready.";
  }

  /**
   * --------------------------------------------------------
   * ATM OPTION VWAP
   * --------------------------------------------------------
   */
  const vwap = directionalStatus(
    input.atmVwapBias,
    input.direction
  );

  const vwapStatus: LegStatus =
    input.atmVwapConfirmed === false
      ? vwap.status === "FAIL"
        ? "FAIL"
        : "NEUTRAL"
      : vwap.status;

  /**
   * --------------------------------------------------------
   * FOUR-LEG STABILITY
   * --------------------------------------------------------
   */
  let fourStatus: LegStatus = "NOT_READY";

  let fourDir: AgreementDirection | null = null;

  if (
    input.fourLegConfirmed === true &&
    input.fourLegStable
  ) {
    fourDir =
      input.fourLegBias === "BULLISH"
        ? "LONG"
        : input.fourLegBias === "BEARISH"
          ? "SHORT"
          : null;

    fourStatus =
      fourDir === input.direction
        ? "PASS"
        : fourDir
          ? "FAIL"
          : "NEUTRAL";
  } else if (
    input.fourLegBias === "UNKNOWN" ||
    input.fourLegBias === "INSUFFICIENT"
  ) {
    fourStatus = "NOT_READY";
  } else {
    const d =
      input.fourLegBias === "BULLISH"
        ? "LONG"
        : input.fourLegBias === "BEARISH"
          ? "SHORT"
          : null;

    fourDir = d;

    fourStatus =
      d === input.direction
        ? input.fourLegStable
          ? "PASS"
          : "NEUTRAL"
        : d
          ? "FAIL"
          : "NEUTRAL";
  }

  /**
   * --------------------------------------------------------
   * BREAKOUT / RETEST
   * --------------------------------------------------------
   */
  const retest = directionalStatus(
    input.breakoutRetest,
    input.direction
  );

  const isCleanTrendDrift =
    regime.status === "PASS" &&
    structure.status === "PASS" &&
    momentum5m.status === "PASS";

  const retestStatus: LegStatus =
    input.breakoutRetest === "FAILED"
      ? isCleanTrendDrift
        ? "NEUTRAL"
        : "FAIL"
      : input.breakoutRetestConfirmed === false
        ? retest.status === "FAIL" && !isCleanTrendDrift
          ? "FAIL"
          : "NEUTRAL"
        : retest.status === "FAIL" && isCleanTrendDrift
          ? "NEUTRAL"
          : retest.status;

  /**
   * --------------------------------------------------------
   * RETURN ALL 8 LEGS
   * --------------------------------------------------------
   */
  return [
    /**
     * 1. MARKET REGIME
     */
    makeLeg(
      "MARKET_REGIME",
      "Market Regime",
      w.MARKET_REGIME,
      regime.status,
      regime.direction,
      regime.status === "PASS" ? w.MARKET_REGIME : 0,
      regime.status === "PASS"
        ? "Market regime supports the proposed direction."
        : regime.status === "NEUTRAL"
          ? "Market regime is neutral/sideways."
          : regime.status === "NOT_READY"
            ? "Market regime data is not ready."
            : "Market regime opposes the proposed direction."
    ),

    /**
     * 2. 15M STRUCTURE
     */
    makeLeg(
      "STRUCTURE_15M",
      "15M Structure",
      w.STRUCTURE_15M,
      structure.status,
      structure.direction,
      structure.status === "PASS" ? w.STRUCTURE_15M : 0,
      structure.status === "PASS"
        ? "15-minute structure agrees."
        : structure.status === "NEUTRAL"
          ? "15-minute structure is neutral."
          : structure.status === "NOT_READY"
            ? "15-minute structure data is not ready."
            : "15-minute structure opposes the proposed direction."
    ),

    /**
     * 3. 5M MOMENTUM
     */
    makeLeg(
      "MOMENTUM_5M",
      "5M Momentum",
      w.MOMENTUM_5M,
      momentumStatus,
      momentumDirection,
      momentumPoints,
      momentumReason
    ),

    /**
     * 4. OI + PRICE
     */
    makeLeg(
      "OI_PRICE",
      "OI + Price",
      w.OI_PRICE,
      oiStatus,
      oiDir,
      oiStatus === "PASS" ? w.OI_PRICE : 0,
      oiStatus === "PASS"
        ? input.oiPriceReason ??
          "OI and price confirm the direction."
        : oiStatus === "FAIL"
          ? input.oiPriceReason ??
            "OI and price oppose the proposed direction."
          : input.oiPriceReason ??
            "Directional OI + price confirmation has not been established."
    ),

    /**
     * 5. VOLUME
     */
    makeLeg(
      "VOLUME",
      "Volume / Participation",
      w.VOLUME,
      volumeStatus,
      volumeStatus === "PASS"
        ? input.direction
        : null,
      volumePoints,
      volumeReason
    ),

    /**
     * 6. ATM VWAP
     */
    makeLeg(
      "ATM_VWAP",
      "ATM CE/PE VWAP",
      w.ATM_VWAP,
      vwapStatus,
      vwap.direction,
      vwapStatus === "PASS" ? w.ATM_VWAP : 0,
      vwapStatus === "PASS"
        ? "ATM option VWAP confirmation agrees."
        : vwapStatus === "NEUTRAL"
          ? "ATM option VWAP is neutral."
          : vwapStatus === "NOT_READY"
            ? "ATM option VWAP data is not ready."
            : "ATM option VWAP opposes the proposed direction."
    ),

    /**
     * 7. FOUR-LEG STABILITY
     */
    makeLeg(
      "FOUR_LEG_STABILITY",
      "Four-Leg + Stability",
      w.FOUR_LEG_STABILITY,
      fourStatus,
      fourDir,
      fourStatus === "PASS" ? w.FOUR_LEG_STABILITY : 0,
      fourStatus === "PASS"
        ? "Four-leg confirmation is aligned and stable."
        : fourStatus === "NEUTRAL"
          ? "Four-leg confirmation is neutral or unstable."
          : fourStatus === "NOT_READY"
            ? "Four-leg confirmation is not ready."
            : "Four-leg confirmation opposes the proposed direction."
    ),

    /**
     * 8. BREAKOUT / RETEST
     */
    makeLeg(
      "BREAKOUT_RETEST",
      "Breakout / Retest",
      w.BREAKOUT_RETEST,
      retestStatus,
      retest.direction,
      retestStatus === "PASS" ? w.BREAKOUT_RETEST : 0,
      retestStatus === "PASS"
        ? "Directional breakout/retest is confirmed."
        : retestStatus === "NEUTRAL"
          ? "Breakout/retest is not yet confirmed."
          : retestStatus === "NOT_READY"
            ? "Breakout/retest data is not ready."
            : "Breakout/retest opposes or has failed."
    ),
  ];
}

/**
 * ==========================================================
 * MAIN SNIPER AGREEMENT ENGINE
 * ==========================================================
 */
export function calculateSniperAgreement(
  input: SniperAgreementInput
): SniperAgreementResult {
  const legs = buildLegs(input);

  const hardVetoes: string[] = [];

  /**
   * --------------------------------------------------------
   * HARD VETOES
   * --------------------------------------------------------
   */

  if (!input.dataReady) {
    hardVetoes.push("DATA_NOT_READY");
  }

  if (input.dangerousMarket) {
    hardVetoes.push("DANGEROUS_MARKET");
  }

  if (input.reversalCooldown) {
    hardVetoes.push("REVERSAL_COOLDOWN");
  }

  if (input.existingEngineVeto) {
    hardVetoes.push(
      input.existingEngineVetoReason ??
        "EXISTING_ENGINE_VETO"
    );
  }

  /**
   * Only HIGH liquidity is eligible for SNIPER_ARMED.
   */
  if (
    input.liquidity.state !==
    SNIPER_AGREEMENT_CONFIG.MIN_LIQUIDITY
  ) {
    hardVetoes.push(
      `LIQUIDITY_${input.liquidity.state}`
    );
  }

  /**
   * --------------------------------------------------------
   * AGREEMENT COUNT
   * --------------------------------------------------------
   */
  const agreementCount = legs.filter(
    (leg) => leg.status === "PASS"
  ).length;

  /**
   * Number of legs for which some evaluation was possible.
   */
  const eligibleLegCount = legs.filter(
    (leg) => leg.status !== "NOT_READY"
  ).length;

  /**
   * --------------------------------------------------------
   * SCORE
   * --------------------------------------------------------
   * Apply optional squeezeBonus (clamped to [0, 100]) to stay
   * aligned with calculateSniperQuality() around the 75 threshold.
   */
  const squeezeBonus =
    typeof input.squeezeBonus === "number" &&
    Number.isFinite(input.squeezeBonus) &&
    input.squeezeBonus > 0
      ? input.squeezeBonus
      : 0;

  const baseScore = Math.round(
    legs.reduce(
      (sum, leg) => sum + leg.points,
      0
    )
  );
  const score = Math.max(
    0,
    Math.min(100, baseScore + squeezeBonus)
  );

  /**
   * --------------------------------------------------------
   * REASONS
   * --------------------------------------------------------
   */
  const reasons = legs
    .filter(
      (leg) =>
        leg.status === "PASS" ||
        leg.status === "FAIL"
    )
    .map(
      (leg) =>
        `${leg.label}: ${leg.reason}`
    );

  /**
   * --------------------------------------------------------
   * CRITICAL GATE CHECK
   * --------------------------------------------------------
   *
   * The following four legs MUST PASS:
   *
   * MARKET_REGIME
   * STRUCTURE_15M
   * OI_PRICE
   * FOUR_LEG_STABILITY
   *
   * This prevents a misleading 7/8 setup from arming
   * when the missing leg is actually a core directional gate.
   */
  const legByKey = new Map<AgreementLegKey, AgreementLeg>(
    legs.map((leg) => [leg.key, leg])
  );

  const oiLeg = legByKey.get("OI_PRICE");
  const fourLeg = legByKey.get("FOUR_LEG_STABILITY");
  const vwapLeg = legByKey.get("ATM_VWAP");
  const volumeLeg = legByKey.get("VOLUME");
  const volumeRatioOk =
    typeof input.volumeRatio === "number" &&
    Number.isFinite(input.volumeRatio) &&
    input.volumeRatio >= 1.5;

  const earlyMomentumBypassEligible =
    oiLeg?.status === "PASS" &&
    fourLeg?.status === "PASS" &&
    vwapLeg?.status === "PASS" &&
    (volumeLeg?.status === "PASS" || volumeRatioOk) &&
    score >= SNIPER_AGREEMENT_CONFIG.EARLY_MOMENTUM_MIN_SCORE;

  const criticalLegs =
    SNIPER_AGREEMENT_CONFIG.CRITICAL_LEGS.map(
      (key) => legByKey.get(key)
    );

  const isCriticalLegBlocked = (
    leg: AgreementLeg | undefined
  ): boolean => {
    if (!leg) return true;
    if (leg.status === "PASS") return false;
    if (
      (leg.key === "MARKET_REGIME" ||
        leg.key === "STRUCTURE_15M") &&
      leg.status === "NEUTRAL" &&
      earlyMomentumBypassEligible
    ) {
      return false;
    }
    return true;
  };

  const criticalFailure =
    criticalLegs.some(isCriticalLegBlocked);

  /**
   * Human-readable critical reasons.
   */
  const criticalReasons = criticalLegs
    .filter(
      (
        leg
      ): leg is AgreementLeg =>
        Boolean(leg) &&
        isCriticalLegBlocked(leg)
    )
    .map(
      (leg) =>
        `${leg.label}: critical confirmation is not aligned (${leg.status}).`
    );

  /**
   * --------------------------------------------------------
   * FINAL STATE
   * --------------------------------------------------------
   */
  let state: AgreementState;

  /**
   * 1. Data not ready always wins first.
   */
  if (!input.dataReady) {
    state = "DATA_NOT_READY";
  }

  /**
   * 2. Hard vetoes override everything.
   */
  else if (hardVetoes.length > 0) {
    state = "AVOID";
  }

  /**
   * 3. Critical directional gates MUST pass.
   *
   * This is the key fix.
   *
   * Therefore:
   *
   * 7/8 + critical failure = WATCH
   * 7/8 + critical neutral = WATCH
   * 6/8 = WATCH
   */
  else if (criticalFailure) {
    state = "WATCH";
  }

  /**
   * 4. Only now can the 7/8 + score rule arm.
   */
  else if (
    agreementCount >=
      SNIPER_AGREEMENT_CONFIG.REQUIRED_AGREEMENT &&
    score >=
      SNIPER_AGREEMENT_CONFIG.ARM_SCORE
  ) {
    state = "SNIPER_ARMED";
  }

  /**
   * 5. Everything else waits.
   */
  else {
    state = "WATCH";
  }

  /**
   * Direction is hidden when data is not ready.
   */
  const direction =
    state === "DATA_NOT_READY"
      ? null
      : input.direction;

  /**
   * --------------------------------------------------------
   * SUMMARY
   * --------------------------------------------------------
   */
  let summary: string;

  if (state === "SNIPER_ARMED") {
    summary =
      `${agreementCount}/${legs.length} confirmations aligned — ` +
      `SNIPER ARMED ${input.direction}.`;
  } else if (state === "AVOID") {
    summary =
      `AVOID — ${hardVetoes.join(", ")}.`;
  } else if (
    state === "DATA_NOT_READY"
  ) {
    summary =
      "Waiting for sufficient market data.";
  } else if (criticalFailure) {
    summary =
      `${agreementCount}/${legs.length} confirmations aligned — ` +
      `WATCH: critical confirmation incomplete.`;
  } else {
    summary =
      `${agreementCount}/${legs.length} confirmations aligned — WAIT.`;
  }

  return {
    state,

    direction,

    score,

    agreementCount,

    eligibleLegCount,

    requiredAgreement:
      SNIPER_AGREEMENT_CONFIG.REQUIRED_AGREEMENT,

    legs,

    liquidity: input.liquidity,

    hardVetoes,

    reasons: [
      ...reasons,
      ...criticalReasons.filter(
        (reason) =>
          !reasons.includes(reason)
      ),
    ],

    summary,
  };
}

export {
  inferAtmOiAgreement,
  calculateAtmOiAgreement,
  type AtmOiAgreementResult,
} from "./oiMagnitudeEngine";