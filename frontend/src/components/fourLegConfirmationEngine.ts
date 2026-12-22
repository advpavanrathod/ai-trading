import type { OiRow, OiSignal } from "../types";
import { calculateFourLegPremiumDelta } from "./fourLegPremiumEngine";

export type FourLegDirection =
  | "BULLISH"
  | "BEARISH"
  | "NEUTRAL"
  | "MIXED"
  | "INSUFFICIENT";

export type FourLegTimeframeResult = {
  direction: FourLegDirection;
  confirmedLegs: number;
  totalLegs: number;
};

export type FourLegConfirmationResult = {
  direction: FourLegDirection;

  atmStrike: number | null;

  lowerStrike: number | null;

  requiredLegs: number;

  availableLegs: number;

  bullishLegs: number;

  bearishLegs: number;

  neutralLegs: number;

  mixedLegs: number;

  oneMin: FourLegTimeframeResult;

  fiveMin: FourLegTimeframeResult;

  netPremiumDelta: number;

  pressureSymmetry: number;

  directionalPressure: number;

  fourLegStrength: number;

  reason: string;
};

/*
============================================================
PAVAN AI — FOUR-LEG CORE CONFIRMATION
STEP 34.6 & STEP 46
============================================================
*/

function signalDirection(
  optionType: "CE" | "PE",
  signal: OiSignal
): 1 | -1 | 0 {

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

export type CoreTargetBias = "BULLISH" | "BEARISH" | "NEUTRAL";

function getCompanionStrike(
  atmStrike: number | null,
  targetBias: CoreTargetBias = "NEUTRAL"
): number | null {
  if (atmStrike === null) {
    return null;
  }
  return targetBias === "BEARISH" ? atmStrike + 100 : atmStrike - 100;
}

function getCoreRows(
  rows: OiRow[],
  atmStrike: number | null,
  targetBias: CoreTargetBias = "NEUTRAL"
): OiRow[] {

  const companionStrike =
    getCompanionStrike(
      atmStrike,
      targetBias
    );

  if (atmStrike === null || companionStrike === null) {
    return [];
  }

  const required = new Set([
    `${companionStrike}:CE`,
    `${companionStrike}:PE`,
    `${atmStrike}:CE`,
    `${atmStrike}:PE`,
  ]);

  return rows.filter((row) =>
    required.has(
      `${row.strike}:${row.optionType}`
    )
  );
}

function classifyTimeframe(
  rows: OiRow[],
  timeframe: "oneMin" | "fiveMin"
): FourLegTimeframeResult {

  let bullish = 0;
  let bearish = 0;

  for (const row of rows) {

    const signal =
      timeframe === "oneMin"
        ? row.oneMin.signal
        : row.fiveMin.signal;

    const direction =
      signalDirection(
        row.optionType,
        signal
      );

    if (direction > 0) {
      bullish++;
    }

    if (direction < 0) {
      bearish++;
    }
  }

  const totalLegs = rows.length;

  if (totalLegs === 0) {
    return {
      direction: "INSUFFICIENT",
      confirmedLegs: 0,
      totalLegs: 0,
    };
  }

  if (timeframe === "oneMin") {
    // 1M permits at least 3/4 aligned legs with zero opposing legs so a single
    // neutral OTM 1M tick does not reset stability during an established trend.
    if (
      totalLegs === 4 &&
      bullish >= 3 &&
      bearish === 0
    ) {
      return {
        direction: "BULLISH",
        confirmedLegs: bullish,
        totalLegs,
      };
    }

    if (
      totalLegs === 4 &&
      bearish >= 3 &&
      bullish === 0
    ) {
      return {
        direction: "BEARISH",
        confirmedLegs: bearish,
        totalLegs,
      };
    }
  } else {
    if (
      bullish === totalLegs &&
      totalLegs === 4
    ) {
      return {
        direction: "BULLISH",
        confirmedLegs: bullish,
        totalLegs,
      };
    }

    if (
      bearish === totalLegs &&
      totalLegs === 4
    ) {
      return {
        direction: "BEARISH",
        confirmedLegs: bearish,
        totalLegs,
      };
    }
  }

  if (
    bullish === 0 &&
    bearish === 0 &&
    totalLegs === 4
  ) {
    return {
      direction: "NEUTRAL",
      confirmedLegs: 0,
      totalLegs,
    };
  }

  return {
    direction: "MIXED",
    confirmedLegs:
      Math.max(
        bullish,
        bearish
      ),
    totalLegs,
  };
}

export function calculateFourLegConfirmation(
  rows: OiRow[],
  atmStrike: number | null,
  targetBias: CoreTargetBias = "NEUTRAL"
): FourLegConfirmationResult {

  const coreRows =
    getCoreRows(
      rows,
      atmStrike,
      targetBias
    );

  const lowerStrike =
    getCompanionStrike(
      atmStrike,
      targetBias
    );

  const premiumMetrics = calculateFourLegPremiumDelta(rows, atmStrike, targetBias);

  let bullishLegs = 0;
  let bearishLegs = 0;
  let neutralLegs = 0;
  let mixedLegs = 0;

  for (const row of coreRows) {

    const direction =
      signalDirection(
        row.optionType,
        row.fiveMin.signal
      );

    if (direction > 0) {
      bullishLegs++;
    } else if (direction < 0) {
      bearishLegs++;
    } else {
      neutralLegs++;
    }
  }

  const oneMin =
    classifyTimeframe(
      coreRows,
      "oneMin"
    );

  const fiveMin =
    classifyTimeframe(
      coreRows,
      "fiveMin"
    );

  const baseResult = {
    atmStrike,
    lowerStrike,
    requiredLegs: 4,
    availableLegs: coreRows.length,
    bullishLegs,
    bearishLegs,
    neutralLegs,
    mixedLegs,
    oneMin,
    fiveMin,
    netPremiumDelta: premiumMetrics.netPremiumDelta,
    pressureSymmetry: premiumMetrics.pressureSymmetry,
    directionalPressure: premiumMetrics.directionalPressure,
    fourLegStrength: premiumMetrics.fourLegStrength,
  };

  if (coreRows.length < 4) {
    return {
      ...baseResult,
      direction: "INSUFFICIENT",
      reason:
        `INSUFFICIENT — ${coreRows.length}/4 core option legs available.`,
    };
  }

  if (
    oneMin.direction === "NEUTRAL" &&
    fiveMin.direction === "NEUTRAL"
  ) {
    return {
      ...baseResult,
      direction: "NEUTRAL",
      reason:
        "NEUTRAL — all four core legs provide no directional confirmation on both 1M and 5M.",
    };
  }

  if (
    oneMin.direction === "BULLISH" &&
    fiveMin.direction === "BULLISH"
  ) {
    return {
      ...baseResult,
      direction: "BULLISH",
      reason:
        "BULLISH — all four core legs confirm NIFTY upside on both 1M and 5M.",
    };
  }

  if (
    oneMin.direction === "BEARISH" &&
    fiveMin.direction === "BEARISH"
  ) {
    return {
      ...baseResult,
      direction: "BEARISH",
      reason:
        "BEARISH — all four core legs confirm NIFTY downside on both 1M and 5M.",
    };
  }

  if (
    (
      oneMin.direction === "BULLISH" &&
      fiveMin.direction === "BEARISH"
    ) ||
    (
      oneMin.direction === "BEARISH" &&
      fiveMin.direction === "BULLISH"
    )
  ) {
    return {
      ...baseResult,
      direction: "MIXED",
      reason:
        "MIXED — 1M and 5M four-leg structures disagree.",
    };
  }

  return {
    ...baseResult,
    direction: "MIXED",
    reason:
      "MIXED — four-leg structure is not fully aligned.",
  };
}
