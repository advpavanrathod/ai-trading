import type { OiRow, OiSignal } from "../types";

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

  oiSignal: OiSignal | null;

  /**
   * True only when directional OI + price confirmation
   * has actually been established by the upstream engine.
   */
  oiPriceConfirmed: boolean;

  oiPriceReason?: string;

  volumeRatio?: number | null;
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
 * ==========================================================
 * SNIPER AGREEMENT CONFIGURATION
 * ==========================================================
 *
 * Max-point model:
 *
 * MARKET REGIME        15
 * 15M STRUCTURE        15
 * 5M MOMENTUM          15
 * OI + PRICE           15
 * VOLUME               10
 * ATM OPTION VWAP      10
 * FOUR-LEG STABILITY   10
 * BREAKOUT / RETEST    10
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

  MIN_LIQUIDITY: "HIGH" as const,

  MAX_VERTICAL_VOLUME_RATIO: 4.5,

  MIN_VOLUME_RATIO: 1.05,

  /**
   * These four legs are mandatory directional gates.
   *
   * They must PASS before SNIPER_ARMED is allowed.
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
   * 5M MOMENTUM
   * --------------------------------------------------------
   */
  const momentum = directionalStatus(
    input.momentum5m,
    input.direction
  );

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
   * VOLUME
   * --------------------------------------------------------
   */
  const volumeRatio =
    input.volumeRatio ?? null;

  const volumePass =
    input.volumeConfirmed === true ||
    (
      volumeRatio !== null &&
      volumeRatio >=
        SNIPER_AGREEMENT_CONFIG.MIN_VOLUME_RATIO
    );

  const volumeReady =
    input.volumeConfirmed !== undefined ||
    volumeRatio !== null;

  const volumeStatus: LegStatus =
    !volumeReady
      ? "NOT_READY"
      : volumePass
        ? "PASS"
        : "NEUTRAL";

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
      ? "FAIL"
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

  const retestStatus: LegStatus =
    input.breakoutRetestConfirmed === false
      ? "FAIL"
      : retest.status;

  /**
   * --------------------------------------------------------
   * RETURN ALL 8 LEGS
   * --------------------------------------------------------
   */
  return [
    /**
     * 1. MARKET REGIME — 15
     */
    makeLeg(
      "MARKET_REGIME",
      "Market Regime",
      15,
      regime.status,
      regime.direction,
      regime.status === "PASS" ? 15 : 0,
      regime.status === "PASS"
        ? "Market regime supports the proposed direction."
        : regime.status === "NEUTRAL"
          ? "Market regime is neutral/sideways."
          : regime.status === "NOT_READY"
            ? "Market regime data is not ready."
            : "Market regime opposes the proposed direction."
    ),

    /**
     * 2. 15M STRUCTURE — 15
     */
    makeLeg(
      "STRUCTURE_15M",
      "15M Structure",
      15,
      structure.status,
      structure.direction,
      structure.status === "PASS" ? 15 : 0,
      structure.status === "PASS"
        ? "15-minute structure agrees."
        : structure.status === "NEUTRAL"
          ? "15-minute structure is neutral."
          : structure.status === "NOT_READY"
            ? "15-minute structure data is not ready."
            : "15-minute structure opposes the proposed direction."
    ),

    /**
     * 3. 5M MOMENTUM — 15
     */
    makeLeg(
      "MOMENTUM_5M",
      "5M Momentum",
      15,
      momentum.status,
      momentum.direction,
      momentum.status === "PASS" ? 15 : 0,
      momentum.status === "PASS"
        ? "5-minute momentum agrees."
        : momentum.status === "NEUTRAL"
          ? "5-minute momentum is neutral."
          : momentum.status === "NOT_READY"
            ? "5-minute momentum data is not ready."
            : "5-minute momentum opposes the proposed direction."
    ),

    /**
     * 4. OI + PRICE — 15
     */
    makeLeg(
      "OI_PRICE",
      "OI + Price",
      15,
      oiStatus,
      oiDir,
      oiStatus === "PASS" ? 15 : 0,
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
     * 5. VOLUME — 10
     */
    makeLeg(
      "VOLUME",
      "Volume / Participation",
      10,
      volumeStatus,
      volumeStatus === "PASS"
        ? input.direction
        : null,
      volumeStatus === "PASS" ? 10 : 0,
      volumeStatus === "PASS"
        ? `Participation is confirmed${
            volumeRatio !== null
              ? ` (${volumeRatio.toFixed(2)}x recent average)`
              : ""
          }.`
        : volumeStatus === "NOT_READY"
          ? "Volume data is not ready."
          : "Volume participation is not strong enough."
    ),

    /**
     * 6. ATM VWAP — 10
     */
    makeLeg(
      "ATM_VWAP",
      "ATM CE/PE VWAP",
      10,
      vwapStatus,
      vwap.direction,
      vwapStatus === "PASS" ? 10 : 0,
      vwapStatus === "PASS"
        ? "ATM option VWAP confirmation agrees."
        : vwapStatus === "NEUTRAL"
          ? "ATM option VWAP is neutral."
          : vwapStatus === "NOT_READY"
            ? "ATM option VWAP data is not ready."
            : "ATM option VWAP opposes the proposed direction."
    ),

    /**
     * 7. FOUR-LEG STABILITY — 10
     */
    makeLeg(
      "FOUR_LEG_STABILITY",
      "Four-Leg + Stability",
      10,
      fourStatus,
      fourDir,
      fourStatus === "PASS" ? 10 : 0,
      fourStatus === "PASS"
        ? "Four-leg confirmation is aligned and stable."
        : fourStatus === "NEUTRAL"
          ? "Four-leg confirmation is neutral or unstable."
          : fourStatus === "NOT_READY"
            ? "Four-leg confirmation is not ready."
            : "Four-leg confirmation opposes the proposed direction."
    ),

    /**
     * 8. BREAKOUT / RETEST — 10
     */
    makeLeg(
      "BREAKOUT_RETEST",
      "Breakout / Retest",
      10,
      retestStatus,
      retest.direction,
      retestStatus === "PASS" ? 10 : 0,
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
   */
  const score = Math.round(
    legs.reduce(
      (sum, leg) => sum + leg.points,
      0
    )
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
  const criticalLegs =
    SNIPER_AGREEMENT_CONFIG.CRITICAL_LEGS.map(
      (key) =>
        legs.find(
          (leg) => leg.key === key
        )
    );

  const criticalFailure =
    criticalLegs.some(
      (leg) =>
        !leg ||
        leg.status !== "PASS"
    );

  /**
   * Human-readable critical reasons.
   */
  const criticalReasons = criticalLegs
    .filter(
      (
        leg
      ): leg is AgreementLeg =>
        Boolean(leg) &&
        leg?.status !== "PASS"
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

/**
 * ==========================================================
 * ATM OI AGREEMENT HELPER
 * ==========================================================
 *
 * Deliberately does NOT invent a market-direction signal
 * from incomplete or neutral OI.
 *
 * Both ATM CE and ATM PE must independently support the
 * requested direction.
 */
export function inferAtmOiAgreement(
  rows: OiRow[],
  atmStrike: number,
  direction: AgreementDirection
): {
  confirmed: boolean;
  signal: OiSignal | null;
  reason: string;
} {
  const ce = rows.find(
    (row) =>
      row.strike === atmStrike &&
      row.optionType === "CE"
  );

  const pe = rows.find(
    (row) =>
      row.strike === atmStrike &&
      row.optionType === "PE"
  );

  /**
   * Both ATM legs are required.
   */
  if (!ce || !pe) {
    return {
      confirmed: false,
      signal: null,
      reason:
        "ATM CE/PE rows are not both available.",
    };
  }

  const ceSignal = ce.oneMin.signal;
  const peSignal = pe.oneMin.signal;

  /**
   * OI signals supporting LONG.
   */
  const longSignals: OiSignal[] = [
    "LONG_BUILDUP",
    "SHORT_COVERING",
  ];

  /**
   * OI signals supporting SHORT.
   */
  const shortSignals: OiSignal[] = [
    "SHORT_BUILDUP",
    "LONG_UNWINDING",
  ];

  const wantedSignals =
    direction === "LONG"
      ? longSignals
      : shortSignals;

  /**
   * Both CE and PE must support the direction.
   *
   * A neutral leg does NOT count.
   */
  const confirmed =
    wantedSignals.includes(ceSignal) &&
    wantedSignals.includes(peSignal);

  return {
    confirmed,

    signal: confirmed
      ? direction === "LONG"
        ? "LONG_BUILDUP"
        : "SHORT_BUILDUP"
      : null,

    reason: confirmed
      ? `ATM CE/PE one-minute OI signals support ${direction}.`
      : `ATM CE/PE one-minute OI signals do not jointly support ${direction}.`,
  };
}