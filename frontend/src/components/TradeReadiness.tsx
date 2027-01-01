import type { OiRow, OiSignal } from "../types";
import type { PriceActionResult } from "./priceActionEngine";

type Bias = "BULLISH" | "BEARISH" | "NEUTRAL";

type MarketState =
  | "STRONG_BULLISH"
  | "WEAK_BULLISH"
  | "STRONG_BEARISH"
  | "WEAK_BEARISH"
  | "MIXED"
  | "WAIT";

type Readiness = "WAIT" | "WATCH" | "ALIGNED_GATED" | "READY" | "DATA_NOT_READY";

interface TradeReadinessOptions {
  sniperReady?: boolean;
  marketClosed?: boolean;
  isStale?: boolean;
  dualVwapPass?: boolean;
  straddleBlocked?: boolean;
  entryCutoffBlocked?: boolean;
}

interface TradeReadinessResult {
  readiness: Readiness;
  reason: string;
  confidence: number;

  oneMinBias: Bias;
  fiveMinBias: Bias;
  oneMinStrength: number;
  fiveMinStrength: number;

  ceBullish: number;
  ceBearish: number;

  peBullish: number;
  peBearish: number;

  timeframeAgreement: boolean;
  optionChainAgreement: boolean;
  atmAgreement: boolean;
  priceActionConfirmed: boolean;

  weightedScore: number;
  activeContracts: number;
}

/*
===========================================================
SIGNAL → NIFTY DIRECTION
===========================================================

CE:
  LONG_BUILDUP   = Bullish
  SHORT_COVERING = Bullish
  SHORT_BUILDUP  = Bearish
  LONG_UNWINDING = Bearish

PE:
  SHORT_BUILDUP  = Bullish
  LONG_UNWINDING = Bullish
  LONG_BUILDUP   = Bearish
  SHORT_COVERING = Bearish

Why?

We are measuring the signal's implication for the
UNDERLYING NIFTY, not simply the option premium.
===========================================================
*/

function getSignalDirection(
  optionType: "CE" | "PE",
  signal: OiSignal
): number {
  if (
    signal === "NEUTRAL" ||
    signal === "PENDING" ||
    signal === "NONE"
  ) {
    return 0;
  }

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
===========================================================
STRIKE WEIGHT

ATM       = 3.0
±50       = 2.0
±100      = 1.5
±150      = 1.0
outside   = ignored
===========================================================
*/

function getStrikeWeight(
  strike: number,
  atmStrike: number | null
): number {
  if (atmStrike === null) {
    return 1;
  }

  const distance = Math.abs(strike - atmStrike);

  if (distance === 0) {
    return 3;
  }

  if (distance <= 50) {
    return 2;
  }

  if (distance <= 100) {
    return 1.5;
  }

  if (distance <= 150) {
    return 1;
  }

  return 0;
}

/*
===========================================================
TIMEFRAME BIAS

Nearby strikes receive higher weight.

5-minute signals are intentionally handled separately from
1-minute signals because the 5M structure is more important.
===========================================================
*/

function calculateTimeframeBias(
  rows: OiRow[],
  timeframe: "oneMin" | "fiveMin",
  atmStrike: number | null
): {
  bias: Bias;
  bullish: number;
  bearish: number;
  weightedBullish: number;
  weightedBearish: number;
  weightedScore: number;
  strength: number;
} {
  let bullish = 0;
  let bearish = 0;

  let weightedBullish = 0;
  let weightedBearish = 0;

  for (const row of rows) {
    const weight = getStrikeWeight(
      row.strike,
      atmStrike
    );

    if (weight <= 0) {
      continue;
    }

    const signal =
      timeframe === "oneMin"
        ? row.oneMin.signal
        : row.fiveMin.signal;

    const direction = getSignalDirection(
      row.optionType,
      signal
    );

    if (direction > 0) {
      bullish += 1;
      weightedBullish += weight;
    }

    if (direction < 0) {
      bearish += 1;
      weightedBearish += weight;
    }
  }

  let bias: Bias = "NEUTRAL";

  if (weightedBullish > weightedBearish) {
    bias = "BULLISH";
  } else if (weightedBearish > weightedBullish) {
    bias = "BEARISH";
  }

    const totalWeighted =
  weightedBullish + weightedBearish;

    const strength =
      totalWeighted > 0
    ? Math.round(
        (Math.abs(weightedBullish - weightedBearish) /
          totalWeighted) *
          100
      )
    : 0;

  return {
    bias,
    bullish,
    bearish,
    weightedBullish,
    weightedBearish,
    weightedScore:
      weightedBullish - weightedBearish,
    strength,
  };
}

/*
===========================================================
OPTION CHAIN AGREEMENT

CE + PE must support the same NIFTY direction.

Only ATM ±150 is considered.
===========================================================
*/

function calculateOptionChainAgreement(
  rows: OiRow[],
  overallBias: Bias,
  atmStrike: number | null
) {
  let ceBullish = 0;
  let ceBearish = 0;

  let peBullish = 0;
  let peBearish = 0;

  let ceWeightedBullish = 0;
  let ceWeightedBearish = 0;

  let peWeightedBullish = 0;
  let peWeightedBearish = 0;

  let weightedBullish = 0;
  let weightedBearish = 0;

  for (const row of rows) {
    const weight = getStrikeWeight(
      row.strike,
      atmStrike
    );

    if (weight <= 0) {
      continue;
    }

    const direction = getSignalDirection(
      row.optionType,
      row.fiveMin.signal
    );

    if (direction > 0) {
      weightedBullish += weight;
    }

    if (direction < 0) {
      weightedBearish += weight;
    }

    if (row.optionType === "CE") {
  if (direction > 0) {
    ceBullish++;
    ceWeightedBullish += weight;
  }

  if (direction < 0) {
    ceBearish++;
    ceWeightedBearish += weight;
  }
}
    if (row.optionType === "PE") {
  if (direction > 0) {
    peBullish++;
    peWeightedBullish += weight;
  }

    if (direction < 0) {
    peBearish++;
    peWeightedBearish += weight;
  }
}  // closes PE block
}  // closes for (const row of rows)

let agreement = false;

  if (overallBias === "BULLISH") {
  agreement =
    ceWeightedBullish > ceWeightedBearish &&
    peWeightedBullish > peWeightedBearish;
}

if (overallBias === "BEARISH") {
  agreement =
    ceWeightedBearish > ceWeightedBullish &&
    peWeightedBearish > peWeightedBullish;
}

  return {
  agreement,

  ceBullish,
  ceBearish,

  peBullish,
  peBearish,

  ceWeightedBullish,
  ceWeightedBearish,

  peWeightedBullish,
  peWeightedBearish,

  weightedBullish,
  weightedBearish,
};
}

/*
===========================================================
ATM CONFIRMATION
===========================================================
*/

function calculateAtmAgreement(
  rows: OiRow[],
  overallBias: Bias,
  atmStrike: number | null
): boolean {
  if (
    atmStrike === null ||
    overallBias === "NEUTRAL"
  ) {
    return false;
  }

  const atmRows = rows.filter(
    (row) => row.strike === atmStrike
  );

  if (atmRows.length === 0) {
    return false;
  }

  let bullish = 0;
  let bearish = 0;

  for (const row of atmRows) {
    const direction = getSignalDirection(
      row.optionType,
      row.fiveMin.signal
    );

    if (direction > 0) {
      bullish++;
    }

    if (direction < 0) {
      bearish++;
    }
  }

  if (overallBias === "BULLISH") {
    return bullish > bearish;
  }

  if (overallBias === "BEARISH") {
    return bearish > bullish;
  }

  return false;
}

/*
===========================================================
FINAL READINESS CALCULATION
===========================================================
*/

function calculateTradeReadiness(
  rows: OiRow[],
  overallBias: Bias,
  marketState: MarketState,
  confidence: number,
  atmStrike: number | null,
  priceAction: PriceActionResult,
  options: TradeReadinessOptions = {}
): TradeReadinessResult {
  const {
    sniperReady = true,
    marketClosed = false,
    isStale = false,
    dualVwapPass = true,
    straddleBlocked = false,
    entryCutoffBlocked = false,
  } = options;
  const oneMin = calculateTimeframeBias(
    rows,
    "oneMin",
    atmStrike
  );

  const fiveMin = calculateTimeframeBias(
    rows,
    "fiveMin",
    atmStrike
  );

  const MIN_TIMEFRAME_STRENGTH = 60;

  /*
  ---------------------------------------------------------
  CONDITION 1 — TIMEFRAME AGREEMENT
  ---------------------------------------------------------
  */

  const timeframeAgreement =
  overallBias !== "NEUTRAL" &&
  oneMin.bias === overallBias &&
  fiveMin.bias === overallBias &&
  oneMin.strength >= MIN_TIMEFRAME_STRENGTH &&
  fiveMin.strength >= MIN_TIMEFRAME_STRENGTH;

  /*
  ---------------------------------------------------------
  CONDITION 2 — OPTION CHAIN AGREEMENT
  ---------------------------------------------------------
  */

  const chain =
    calculateOptionChainAgreement(
      rows,
      overallBias,
      atmStrike
    );

  /*
  ---------------------------------------------------------
  CONDITION 3 — ATM AGREEMENT
  ---------------------------------------------------------
  */

  const atmAgreement =
    calculateAtmAgreement(
      rows,
      overallBias,
      atmStrike
    );

  /*
  ---------------------------------------------------------
  PRICE ACTION CONFIRMATION
  ---------------------------------------------------------
  Price action is the final directional confirmation.
  Structural OI alignment alone is not enough.
  ---------------------------------------------------------
  */

  const priceActionConfirmed =
    priceAction.status === "CONFIRMED" &&
    priceAction.bias === overallBias;

  /*
  ---------------------------------------------------------
  WEIGHTED MARKET SCORE
  ---------------------------------------------------------
  5M receives more importance than 1M.

  This score is NOT the same as the Overall Bias score.
  It is used only to judge readiness.
  ---------------------------------------------------------
  */

  const weightedScore =
  oneMin.weightedScore * 0.4 +
  fiveMin.weightedScore * 0.6;

  const activeContracts =
    rows.filter((row) => {
      const one =
        row.oneMin.signal;

      const five =
        row.fiveMin.signal;

      return (
        one !== "NEUTRAL" &&
        one !== "PENDING" &&
        one !== "NONE"
      ) || (
        five !== "NEUTRAL" &&
        five !== "PENDING" &&
        five !== "NONE"
      );
    }).length;

  /*
  =========================================================
  HARD WAIT CONDITIONS
  =========================================================
  */

  if (marketClosed) {
    return {
      readiness: "WAIT",
      reason: "WAIT — Market is closed or pre-open.",
      confidence,

      oneMinBias: oneMin.bias,
      fiveMinBias: fiveMin.bias,
      oneMinStrength: oneMin.strength,
      fiveMinStrength: fiveMin.strength,

      ceBullish: chain.ceBullish,
      ceBearish: chain.ceBearish,

      peBullish: chain.peBullish,
      peBearish: chain.peBearish,

      timeframeAgreement,
      optionChainAgreement:
        chain.agreement,
      atmAgreement,

      priceActionConfirmed,

      weightedScore,
      activeContracts,
    };
  }

  if (isStale) {
    return {
      readiness: "DATA_NOT_READY",
      reason: "DATA NOT READY — Live market data feed is stale.",
      confidence,

      oneMinBias: oneMin.bias,
      fiveMinBias: fiveMin.bias,
      oneMinStrength: oneMin.strength,
      fiveMinStrength: fiveMin.strength,

      ceBullish: chain.ceBullish,
      ceBearish: chain.ceBearish,

      peBullish: chain.peBullish,
      peBearish: chain.peBearish,

      timeframeAgreement,
      optionChainAgreement:
        chain.agreement,
      atmAgreement,

      priceActionConfirmed,

      weightedScore,
      activeContracts,
    };
  }

  if (
    overallBias === "NEUTRAL" ||
    confidence < 35
  ) {
    return {
      readiness: "WAIT",
      reason:
        "Directional bias is too weak.",
      confidence,

      oneMinBias: oneMin.bias,
      fiveMinBias: fiveMin.bias,
      oneMinStrength: oneMin.strength,
      fiveMinStrength: fiveMin.strength,

      ceBullish: chain.ceBullish,
      ceBearish: chain.ceBearish,

      peBullish: chain.peBullish,
      peBearish: chain.peBearish,

      timeframeAgreement,
      optionChainAgreement:
        chain.agreement,
      atmAgreement,

      priceActionConfirmed,

      weightedScore,
      activeContracts,
    };
  }

  /*
  ---------------------------------------------------------
  MARKET STATE WAIT
  ---------------------------------------------------------
  */

  if (marketState === "WAIT") {
    return {
      readiness: "WAIT",
      reason:
        "1-minute and 5-minute signals are conflicting.",
      confidence,

      oneMinBias: oneMin.bias,
      fiveMinBias: fiveMin.bias,
      oneMinStrength: oneMin.strength,
      fiveMinStrength: fiveMin.strength,

      ceBullish: chain.ceBullish,
      ceBearish: chain.ceBearish,

      peBullish: chain.peBullish,
      peBearish: chain.peBearish,

      timeframeAgreement,
      optionChainAgreement:
        chain.agreement,
      atmAgreement,

      priceActionConfirmed,

      weightedScore,
      activeContracts,
    };
  }

  /*
  =========================================================
  STRONG READY
  =========================================================

  ALL major confirmations required:

  ✓ Confidence >= 70
  ✓ 1M agrees
  ✓ 5M agrees
  ✓ CE agrees
  ✓ PE agrees
  ✓ ATM agrees
  ✓ Price Action confirms
  ✓ enough active contracts
  =========================================================
  */

  if (
    confidence >= 70 &&
    timeframeAgreement &&
    chain.agreement &&
    atmAgreement &&
    activeContracts >= 4 &&
    priceActionConfirmed
  ) {
    if (!sniperReady) {
      const gates: string[] = [];
      if (entryCutoffBlocked) {
        gates.push("15:10 IST cutoff");
      }
      if (straddleBlocked) {
        gates.push("ATM Straddle DECAYING");
      }
      if (!dualVwapPass) {
        gates.push("Dual-VWAP confirmation");
      }
      if (gates.length === 0) {
        gates.push("Sniper Trigger / Persistence");
      }
      return {
        readiness: "ALIGNED_GATED",
        reason: `OI & Price Action aligned (${confidence}%), but gated by ${gates.join(", ")}.`,

        confidence,

        oneMinBias: oneMin.bias,
        fiveMinBias: fiveMin.bias,
        oneMinStrength: oneMin.strength,
        fiveMinStrength: fiveMin.strength,

        ceBullish: chain.ceBullish,
        ceBearish: chain.ceBearish,

        peBullish: chain.peBullish,
        peBearish: chain.peBearish,

        timeframeAgreement,
        optionChainAgreement:
          chain.agreement,
        atmAgreement,

        priceActionConfirmed,

        weightedScore,
        activeContracts,
      };
    }

    return {
      readiness: "READY",
      reason:
        "Strong directional alignment across 1M, 5M, CE/PE, ATM, price action, and Sniper gates.",

      confidence,

      oneMinBias: oneMin.bias,
      fiveMinBias: fiveMin.bias,
      oneMinStrength: oneMin.strength,
      fiveMinStrength: fiveMin.strength,

      ceBullish: chain.ceBullish,
      ceBearish: chain.ceBearish,

      peBullish: chain.peBullish,
      peBearish: chain.peBearish,

      timeframeAgreement,
      optionChainAgreement:
        chain.agreement,
      atmAgreement,

      priceActionConfirmed,

      weightedScore,
      activeContracts,
    };
  }

  /*
  =========================================================
  WATCH

  Bias exists but one or more confirmations are missing.
  =========================================================
  */

  let reason =
  "Directional bias exists, but confirmation is incomplete.";

if (!priceActionConfirmed) {
  if (overallBias === "BULLISH") {
    reason =
      "WAIT — Bullish bias exists, but NIFTY price action has not confirmed the upside move.";
  } else if (overallBias === "BEARISH") {
    reason =
      "WAIT — Bearish bias exists, but NIFTY price action has not confirmed the downside move.";
  }
} else if (!timeframeAgreement) {
  reason =
    "WAIT — 1M and 5M timeframe signals are not sufficiently aligned.";
} else if (!chain.agreement) {
  reason =
    "WAIT — CE/PE option-chain confirmation is incomplete.";
} else if (!atmAgreement) {
  reason =
    "WAIT — ATM confirmation is incomplete.";
} else if (activeContracts < 4) {
  reason =
    "WAIT — Not enough active option contracts are confirming the setup.";
}

  return {
    readiness: "WATCH",
    reason,
    confidence,

    oneMinBias: oneMin.bias,
    fiveMinBias: fiveMin.bias,
    oneMinStrength: oneMin.strength,
    fiveMinStrength: fiveMin.strength,

    ceBullish: chain.ceBullish,
    ceBearish: chain.ceBearish,

    peBullish: chain.peBullish,
    peBearish: chain.peBearish,

    timeframeAgreement,
    optionChainAgreement:
      chain.agreement,
    atmAgreement,

    priceActionConfirmed,

    weightedScore,
    activeContracts,
  };
}

/*
===========================================================
READINESS BADGE
===========================================================
*/

function ReadinessBadge({
  readiness,
}: {
  readiness: Readiness;
}) {
  const config = {
    WAIT: {
      label: "🔴 WAIT",
      background: "#842029",
      color: "#f8d7da",
    },

    DATA_NOT_READY: {
      label: "⚪ DATA NOT READY",
      background: "rgba(134, 142, 150, 0.20)",
      color: "#ced4da",
    },

    WATCH: {
      label: "🟡 WATCH",
      background: "#664d03",
      color: "#fff3cd",
    },

    ALIGNED_GATED: {
      label: "🟡 ALIGNED · GATED",
      background: "rgba(245, 159, 0, 0.20)",
      color: "#fcc419",
    },

    READY: {
      label: "🟢 READY",
      background: "#0f5132",
      color: "#d1e7dd",
    },
  }[readiness];

  return (
    <span
      style={{
        display: "inline-block",
        padding: "7px 16px",
        borderRadius: 6,
        fontSize: 17,
        fontWeight: 700,
        backgroundColor: config.background,
        color: config.color,
      }}
    >
      {config.label}
    </span>
  );
}

/*
===========================================================
CHECK COMPONENT
===========================================================
*/

function Check({
  label,
  value,
}: {
  label: string;
  value: boolean;
}) {
  return (
    <span
      style={{
        color: value
          ? "#d1e7dd"
          : "#adb5bd",
        fontWeight: 600,
      }}
    >
      {value ? "✓" : "○"} {label}
    </span>
  );
}

/*
===========================================================
TRADE READINESS COMPONENT
===========================================================
*/

export function TradeReadiness({
  rows,
  overallBias,
  marketState,
  confidence,
  atmStrike,
  priceAction,
  snapshotLabel,
  sniperReady = true,
  marketClosed = false,
  isStale = false,
  dualVwapPass = true,
  straddleBlocked = false,
  entryCutoffBlocked = false,
}: {
  rows: OiRow[];
  overallBias: Bias;
  marketState: MarketState;
  confidence: number;
  atmStrike: number | null;
  priceAction: PriceActionResult;
  snapshotLabel: string;
  sniperReady?: boolean;
  marketClosed?: boolean;
  isStale?: boolean;
  dualVwapPass?: boolean;
  straddleBlocked?: boolean;
  entryCutoffBlocked?: boolean;
}) {
  const result =
  calculateTradeReadiness(
    rows,
    overallBias,
    marketState,
    confidence,
    atmStrike,
    priceAction,
    {
      sniperReady,
      marketClosed,
      isStale,
      dualVwapPass,
      straddleBlocked,
      entryCutoffBlocked,
    }
  );

  return (
    <div
      style={{
        marginBottom: 0,
        padding: "12px 14px",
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
            TRADE READINESS
          </div>

          <div
            style={{
              fontSize: 12,
              color: "#75b798",
              marginBottom: 8,
            }}
          >
            {snapshotLabel}
          </div>

          <ReadinessBadge
            readiness={result.readiness}
          />
        </div>

        <div
          style={{
            fontSize: 14,
            color: "#adb5bd",
            maxWidth: 650,
          }}
        >
          {result.reason}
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
        }}
      >
        <Check
          label={`1M ${result.oneMinBias} (${result.oneMinStrength}%)`}
          value={
            overallBias !== "NEUTRAL" &&
            result.oneMinBias === overallBias
          }
        />

        <Check
          label={`5M ${result.fiveMinBias} (${result.fiveMinStrength}%)`}
          value={
            overallBias !== "NEUTRAL" &&
            result.fiveMinBias === overallBias
          }
        />

        <Check
          label="CE/PE aligned"
          value={
            result.optionChainAgreement
          }
        />

        <Check
          label="ATM confirms"
          value={result.atmAgreement}
        />

        <span
          style={{
            color: "#adb5bd",
          }}
        >
          Confidence:{" "}
          <strong
            style={{
              color: "#e9ecef",
            }}
          >
            {result.confidence}%
          </strong>
        </span>

        <span
          style={{
            color: "#adb5bd",
          }}
        >
          Active:{" "}
          <strong
            style={{
              color: "#e9ecef",
            }}
          >
            {result.activeContracts}
          </strong>
        </span>

        <span
          style={{
            color: "#adb5bd",
          }}
        >
          Weighted Score:{" "}
          <strong
            style={{
              color:
                result.weightedScore > 0
                  ? "#75b798"
                  : result.weightedScore < 0
                  ? "#ea868f"
                  : "#e9ecef",
            }}
          >
            {result.weightedScore > 0
              ? `+${result.weightedScore.toFixed(1)}`
              : result.weightedScore.toFixed(1)}
          </strong>
        </span>
      </div>

      <div
        style={{
          marginTop: 12,
          fontSize: 12,
          color: "#868e96",
        }}
      >
        READY = structural alignment, price-action confirmation, and Sniper trigger readiness. Still verify risk before placing a trade.
      </div>
    </div>
  );
}
