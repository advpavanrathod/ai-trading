import type { OiRow, OiSignal } from "../types";

type Bias = "BULLISH" | "BEARISH" | "NEUTRAL";

type MarketState =
  | "STRONG_BULLISH"
  | "WEAK_BULLISH"
  | "STRONG_BEARISH"
  | "WEAK_BEARISH"
  | "MIXED"
  | "WAIT";

interface BiasResult {
  bias: Bias;
  confidence: number;
  score: number;
  maxScore: number;

  bullishPoints: number;
  bearishPoints: number;

  bullishContracts: number;
  bearishContracts: number;

  activeContracts: number;

  oneMinScore: number;
  fiveMinScore: number;

  oneMinStrength: number;
  fiveMinStrength: number;

  marketState: MarketState;
}

function signalDirection(
  optionType: "CE" | "PE",
  signal: OiSignal
): 1 | -1 | 0 {
  /*
   * +1 = Bullish for NIFTY
   * -1 = Bearish for NIFTY
   *  0 = Neutral / insufficient data
   */

  if (
    signal === "NEUTRAL" ||
    signal === "PENDING" ||
    signal === "NONE"
  ) {
    return 0;
  }

  /*
   * CALL OPTIONS
   */
  if (optionType === "CE") {
    if (
      signal === "LONG_BUILDUP" ||
      signal === "SHORT_COVERING"
    ) {
      return 1;
    }

    if (
      signal === "SHORT_BUILDUP" ||
      signal === "LONG_UNWINDING"
    ) {
      return -1;
    }
  }

  /*
   * PUT OPTIONS
   */
  if (optionType === "PE") {
    if (
      signal === "SHORT_BUILDUP" ||
      signal === "LONG_UNWINDING"
    ) {
      return 1;
    }

    if (
      signal === "LONG_BUILDUP" ||
      signal === "SHORT_COVERING"
    ) {
      return -1;
    }
  }

  return 0;
}

/*
 * MASTER STRIKE WEIGHT
 *
 * ATM       = 3.00
 * ATM ±50   = 2.00
 * ATM ±100  = 1.50
 * ATM ±150  = 1.00
 * farther   = 0
 *
 * ATM receives maximum importance.
 * Distant strikes are excluded from directional scoring.
 */function getStrikeWeight(
  strike: number,
  atmStrike: number | null
): number {
  if (atmStrike === null) {
    return 1;
  }

  const distance = Math.abs(strike - atmStrike);

  // ATM = maximum importance
  if (distance === 0) {
    return 3;
  }

  // ATM ±50
  if (distance <= 50) {
    return 2;
  }

  // ATM ±100
  if (distance <= 100) {
    return 1.5;
  }

  // ATM ±150
  if (distance <= 150) {
    return 1;
  }

  // Ignore distant strikes
  return 0;
}

function getMarketState(
  bias: Bias,
  confidence: number,
  oneMinScore: number,
  oneMinStrength: number,
  fiveMinScore: number,
  fiveMinStrength: number
): MarketState {
  /*
   * No meaningful directional strength.
   */
  if (confidence < 20) {
    return "MIXED";
  }

  /*
   * If 1-minute and 5-minute are clearly
   * pointing in opposite directions, avoid
   * treating the market as a clean trend.
   */
  const timeframesConflict =
    oneMinScore !== 0 &&
    fiveMinScore !== 0 &&
    Math.sign(oneMinScore) !== Math.sign(fiveMinScore) &&
    oneMinStrength >= 20 &&
    fiveMinStrength >= 20;

  if (timeframesConflict) {
    return "WAIT";
  }

  if (bias === "BULLISH") {
    if (confidence >= 60) {
      return "STRONG_BULLISH";
    }

    return "WEAK_BULLISH";
  }

  if (bias === "BEARISH") {
    if (confidence >= 60) {
      return "STRONG_BEARISH";
    }

    return "WEAK_BEARISH";
  }

  return "MIXED";
}

export function calculateOverallNiftyBias(
  rows: OiRow[],
  atmStrike: number | null
): BiasResult {
  let score = 0;
  let maxScore = 0;

  let bullishPoints = 0;
  let bearishPoints = 0;

  let bullishContracts = 0;
  let bearishContracts = 0;

  let activeContracts = 0;

  /*
   * Separate scores for each timeframe.
   */
  let oneMinScore = 0;
  let oneMinMaxScore = 0;

  let fiveMinScore = 0;
  let fiveMinMaxScore = 0;

  for (const row of rows) {
  const strikeWeight = getStrikeWeight(
    row.strike,
    atmStrike
  );

  // Ignore strikes outside ATM ±150
  if (strikeWeight <= 0) {
    continue;
  }

  /*
   * ============================================================
   * MASTER WEIGHTING
   *
   * Strike weight:
   * ATM       = 3.00
   * ATM ±50   = 2.00
   * ATM ±100  = 1.50
   * ATM ±150  = 1.00
   *
   * Timeframe weight:
   * 1M = 40%
   * 5M = 60%
   *
   * IMPORTANT:
   * The maximum possible score is counted even when a signal
   * is missing. This prevents missing data from artificially
   * increasing confidence.
   * ============================================================
   */

  const oneMinWeight = strikeWeight * 0.40;
  const fiveMinWeight = strikeWeight * 0.60;

  /*
   * ------------------------------------------------------------
   * 1 MINUTE — 40%
   * ------------------------------------------------------------
   */

  oneMinMaxScore += oneMinWeight;

  const oneMinDirection = signalDirection(
    row.optionType,
    row.oneMin.signal
  );

  if (oneMinDirection !== 0) {
    oneMinScore +=
      oneMinDirection * oneMinWeight;

    score +=
      oneMinDirection * oneMinWeight;

    if (oneMinDirection > 0) {
      bullishPoints += oneMinWeight;
      bullishContracts += 1;
    } else {
      bearishPoints += oneMinWeight;
      bearishContracts += 1;
    }

    activeContracts += 1;
  }

  /*
   * ------------------------------------------------------------
   * 5 MINUTE — 60%
   * ------------------------------------------------------------
   */

  fiveMinMaxScore += fiveMinWeight;

  const fiveMinDirection = signalDirection(
    row.optionType,
    row.fiveMin.signal
  );

  if (fiveMinDirection !== 0) {
    fiveMinScore +=
      fiveMinDirection * fiveMinWeight;

    score +=
      fiveMinDirection * fiveMinWeight;

    if (fiveMinDirection > 0) {
      bullishPoints += fiveMinWeight;
      bullishContracts += 1;
    } else {
      bearishPoints += fiveMinWeight;
      bearishContracts += 1;
    }

    activeContracts += 1;
  }
}

  /*
   * No signals yet.
   */
  if (activeContracts === 0) {
    return {
      bias: "NEUTRAL",
      confidence: 0,
      score: 0,
      maxScore: 0,

      bullishPoints: 0,
      bearishPoints: 0,

      bullishContracts: 0,
      bearishContracts: 0,

      activeContracts: 0,

      oneMinScore: 0,
      fiveMinScore: 0,

      oneMinStrength: 0,
      fiveMinStrength: 0,

      marketState: "MIXED",
    };
  }

  /*
 * ============================================================
 * TOTAL THEORETICAL SCORE
 *
 * 1M = 40%
 * 5M = 60%
 *
 * maxScore represents the full scoring capacity,
 * not only the contracts that currently have signals.
 * ============================================================
 */

maxScore =
  oneMinMaxScore +
  fiveMinMaxScore;
  /*
   * Overall confidence.
   */
  const rawConfidence =
    (Math.abs(score) / maxScore) * 100;

  const confidence = Math.round(
    Math.min(100, rawConfidence)
  );

  /*
   * 1-minute strength.
   */
  const oneMinStrength =
    oneMinMaxScore > 0
      ? Math.round(
          (Math.abs(oneMinScore) / oneMinMaxScore) * 100
        )
      : 0;

  /*
   * 5-minute strength.
   */
  const fiveMinStrength =
    fiveMinMaxScore > 0
      ? Math.round(
          (Math.abs(fiveMinScore) / fiveMinMaxScore) * 100
        )
      : 0;

  /*
   * Overall direction.
   */
  let bias: Bias = "NEUTRAL";

  if (score > 0 && confidence >= 20) {
    bias = "BULLISH";
  } else if (score < 0 && confidence >= 20) {
    bias = "BEARISH";
  }

  const marketState = getMarketState(
    bias,
    confidence,
    oneMinScore,
    oneMinStrength,
    fiveMinScore,
    fiveMinStrength
  );

  return {
    bias,
    confidence,

    score: Number(score.toFixed(2)),
    maxScore: Number(maxScore.toFixed(2)),

    bullishPoints: Number(
      bullishPoints.toFixed(2)
    ),

    bearishPoints: Number(
      bearishPoints.toFixed(2)
    ),

    bullishContracts,
    bearishContracts,
    activeContracts,

    oneMinScore: Number(
      oneMinScore.toFixed(2)
    ),

    fiveMinScore: Number(
      fiveMinScore.toFixed(2)
    ),

    oneMinStrength,
    fiveMinStrength,

    marketState,
  };
}

function BiasBadge({
  bias,
}: {
  bias: Bias;
}) {
  const config = {
    BULLISH: {
      label: "🟢 BULLISH",
      background: "#0f5132",
      color: "#d1e7dd",
    },

    BEARISH: {
      label: "🔴 BEARISH",
      background: "#842029",
      color: "#f8d7da",
    },

    NEUTRAL: {
      label: "⚪ NEUTRAL",
      background: "#495057",
      color: "#e9ecef",
    },
  }[bias];

  return (
    <span
      style={{
        display: "inline-block",
        padding: "6px 14px",
        borderRadius: 6,
        fontSize: 16,
        fontWeight: 700,
        backgroundColor: config.background,
        color: config.color,
      }}
    >
      {config.label}
    </span>
  );
}

function MarketStateBadge({
  state,
}: {
  state: MarketState;
}) {
  const config = {
    STRONG_BULLISH: {
      label: "🟢 STRONG BULLISH",
      background: "#0f5132",
      color: "#d1e7dd",
    },

    WEAK_BULLISH: {
      label: "🟡 WEAK BULLISH",
      background: "#664d03",
      color: "#fff3cd",
    },

    STRONG_BEARISH: {
      label: "🔴 STRONG BEARISH",
      background: "#842029",
      color: "#f8d7da",
    },

    WEAK_BEARISH: {
      label: "🟠 WEAK BEARISH",
      background: "#7a3e00",
      color: "#ffe5cc",
    },

    MIXED: {
      label: "⚪ MIXED / NO CLEAR DIRECTION",
      background: "#495057",
      color: "#e9ecef",
    },

    WAIT: {
      label: "⏸️ WAIT — TIMEFRAMES CONFLICTING",
      background: "#664d03",
      color: "#fff3cd",
    },
  }[state];

  return (
    <span
      style={{
        display: "inline-block",
        padding: "6px 12px",
        borderRadius: 6,
        fontSize: 13,
        fontWeight: 700,
        backgroundColor: config.background,
        color: config.color,
      }}
    >
      {config.label}
    </span>
  );
}

export function OverallNiftyBias({
  rows,
  atmStrike,
}: {
  rows: OiRow[];
  atmStrike: number | null;
}) {
  const result = calculateOverallNiftyBias(
    rows,
    atmStrike
  );

  return (
    <div
      style={{
        marginBottom: 16,
        padding: 18,
        borderRadius: 10,
        border: "1px solid #343a40",
        backgroundColor: "#17191c",
        color: "#e9ecef",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 20,
          flexWrap: "wrap",
        }}
      >
        <div>
          <div
            style={{
              fontSize: 13,
              color: "#adb5bd",
              marginBottom: 6,
            }}
          >
            OVERALL NIFTY BIAS
          </div>

          <BiasBadge bias={result.bias} />
        </div>

        <div>
          <div
            style={{
              fontSize: 13,
              color: "#adb5bd",
              marginBottom: 6,
            }}
          >
            MARKET STATE
          </div>

          <MarketStateBadge
            state={result.marketState}
          />
        </div>

        <div>
          <div
            style={{
              fontSize: 13,
              color: "#adb5bd",
              marginBottom: 6,
            }}
          >
            Relative Confidence
          </div>

          <div
            style={{
              fontSize: 26,
              fontWeight: 700,
            }}
          >
            {result.confidence}%
          </div>
        </div>

        <div>
          <div
            style={{
              fontSize: 13,
              color: "#adb5bd",
              marginBottom: 6,
            }}
          >
            Score
          </div>

          <div
            style={{
              fontSize: 20,
              fontWeight: 600,
            }}
          >
            {result.score >= 0 ? "+" : ""}
            {result.score}
          </div>
        </div>

        <div>
          <div
            style={{
              fontSize: 13,
              color: "#adb5bd",
              marginBottom: 6,
            }}
          >
            Active Signals
          </div>

          <div
            style={{
              fontSize: 20,
              fontWeight: 600,
            }}
          >
            {result.activeContracts}
          </div>
        </div>
      </div>

      <div
        style={{
          marginTop: 16,
          paddingTop: 12,
          borderTop: "1px solid #343a40",
          display: "flex",
          gap: 24,
          flexWrap: "wrap",
          fontSize: 13,
          color: "#adb5bd",
        }}
      >
        <span>
          🟢 Bullish points:{" "}
          <strong style={{ color: "#d1e7dd" }}>
            {result.bullishPoints}
          </strong>
        </span>

        <span>
          🔴 Bearish points:{" "}
          <strong style={{ color: "#f8d7da" }}>
            {result.bearishPoints}
          </strong>
        </span>

        <span>
          Bullish signals:{" "}
          <strong style={{ color: "#d1e7dd" }}>
            {result.bullishContracts}
          </strong>
        </span>

        <span>
          Bearish signals:{" "}
          <strong style={{ color: "#f8d7da" }}>
            {result.bearishContracts}
          </strong>
        </span>

        <span>
          1M strength:{" "}
          <strong>
            {result.oneMinStrength}%
          </strong>
        </span>

        <span>
          5M strength:{" "}
          <strong>
            {result.fiveMinStrength}%
          </strong>
        </span>

        <span>
          ATM:{" "}
          <strong>
            {atmStrike ?? "—"}
          </strong>
        </span>
      </div>
    </div>
  );
}