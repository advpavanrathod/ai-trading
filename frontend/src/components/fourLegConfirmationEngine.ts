import type { OiRow, OiSignal } from "../types";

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

  reason: string;
};

/*
============================================================
PAVAN AI — FOUR-LEG CORE CONFIRMATION
STEP 34.6

Purpose:

Evaluate the four core NIFTY option contracts:

    ATM-100 CE
    ATM-100 PE
    ATM CE
    ATM PE

This module is ANALYSIS ONLY.

It does NOT:

- modify Overall NIFTY Bias
- modify TradeReadiness
- modify Price Action
- modify Sniper Decision
- call broker APIs
- place orders

The existing CE/PE → NIFTY directional interpretation
is intentionally preserved.
============================================================
*/


/*
============================================================
SIGNAL → NIFTY DIRECTION

CE:
    LONG_BUILDUP     = BULLISH
    SHORT_COVERING   = BULLISH
    SHORT_BUILDUP    = BEARISH
    LONG_UNWINDING   = BEARISH

PE:
    SHORT_BUILDUP    = BULLISH
    LONG_UNWINDING   = BULLISH
    LONG_BUILDUP     = BEARISH
    SHORT_COVERING   = BEARISH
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


/*
============================================================
FIND CORE FOUR LEGS
============================================================
*/

function getCoreRows(
  rows: OiRow[],
  atmStrike: number | null
): OiRow[] {

  if (atmStrike === null) {
    return [];
  }

  const lowerStrike =
    atmStrike - 100;

  const required = new Set([
    `${lowerStrike}:CE`,
    `${lowerStrike}:PE`,
    `${atmStrike}:CE`,
    `${atmStrike}:PE`,
  ]);

  return rows.filter((row) =>
    required.has(
      `${row.strike}:${row.optionType}`
    )
  );
}


/*
============================================================
CLASSIFY ONE TIMEFRAME
============================================================
*/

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

  /*
   * Require all available core legs to point
   * in the same NIFTY direction.
   *
   * Missing/neutral legs do not count as confirmation.
   */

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

  /*
 * ---------------------------------------------------------
 * PURE NEUTRAL STRUCTURE
 * ---------------------------------------------------------
 *
 * All four core legs are neutral.
 *
 * NEUTRAL is different from MIXED.
 *
 * NEUTRAL:
 *   No directional information.
 *
 * MIXED:
 *   Actual bullish/bearish information exists,
 *   but the legs disagree.
 */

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

/*
============================================================
MAIN FOUR-LEG ENGINE
============================================================
*/

export function calculateFourLegConfirmation(
  rows: OiRow[],
  atmStrike: number | null
): FourLegConfirmationResult {

  const coreRows =
    getCoreRows(
      rows,
      atmStrike
    );

  const lowerStrike =
    atmStrike !== null
      ? atmStrike - 100
      : null;

    let bullishLegs = 0;
    let bearishLegs = 0;
    let neutralLegs = 0;
    let mixedLegs = 0;

  /*
   * Count current 5M directional structure
   * for the four core contracts.
   */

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

  /*
   * ---------------------------------------------------------
   * INSUFFICIENT DATA
   * ---------------------------------------------------------
   */

  if (
    coreRows.length < 4
  ) {
    return {
      direction: "INSUFFICIENT",

      atmStrike,

      lowerStrike,

      requiredLegs: 4,

      availableLegs:
        coreRows.length,

      bullishLegs,

      bearishLegs,
      neutralLegs,
      mixedLegs,

      oneMin,

      fiveMin,

      reason:
        `INSUFFICIENT — ${coreRows.length}/4 core option legs available.`,
    };
  }

    /*
   * ---------------------------------------------------------
   * PURE NEUTRAL FOUR-LEG STRUCTURE
   * ---------------------------------------------------------
   *
   * Both 1M and 5M contain no directional information.
   *
   * NEUTRAL is different from MIXED.
   *
   * NEUTRAL:
   *   No bullish or bearish directional confirmation.
   *
   * MIXED:
   *   Directional information exists, but the
   *   four-leg structure does not agree.
   */

  if (
    oneMin.direction === "NEUTRAL" &&
    fiveMin.direction === "NEUTRAL"
  ) {
    return {
      direction: "NEUTRAL",

      atmStrike,

      lowerStrike,

      requiredLegs: 4,

      availableLegs: 4,

      bullishLegs,

      bearishLegs,

      neutralLegs,

      mixedLegs,

      oneMin,

      fiveMin,

      reason:
        "NEUTRAL — all four core legs provide no directional confirmation on both 1M and 5M.",
    };
  }

  /*
   * ---------------------------------------------------------
   * STRONG BULLISH
   * ---------------------------------------------------------
   *
   * Both 1M and 5M must confirm.
   */

  if (
    oneMin.direction === "BULLISH" &&
    fiveMin.direction === "BULLISH"
  ) {
    return {
      direction: "BULLISH",

      atmStrike,

      lowerStrike,

      requiredLegs: 4,

      availableLegs: 4,

      bullishLegs,

      bearishLegs,

      neutralLegs,

      mixedLegs,

      oneMin,

      fiveMin,

      reason:
        "BULLISH — all four core legs confirm NIFTY upside on both 1M and 5M.",
    };
  }

  /*
   * ---------------------------------------------------------
   * STRONG BEARISH
   * ---------------------------------------------------------
   */

  if (
    oneMin.direction === "BEARISH" &&
    fiveMin.direction === "BEARISH"
  ) {
    return {
      direction: "BEARISH",

      atmStrike,

      lowerStrike,

      requiredLegs: 4,

      availableLegs: 4,

      bullishLegs,
bearishLegs,
neutralLegs,
mixedLegs,

      oneMin,

      fiveMin,

      reason:
        "BEARISH — all four core legs confirm NIFTY downside on both 1M and 5M.",
    };
  }

  /*
   * ---------------------------------------------------------
   * TIMEFRAME CONFLICT
   * ---------------------------------------------------------
   */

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
      direction: "MIXED",

      atmStrike,

      lowerStrike,

      requiredLegs: 4,

      availableLegs: 4,

      bullishLegs,

      bearishLegs,

      neutralLegs,

      mixedLegs,

      oneMin,

      fiveMin,

      reason:
        "MIXED — 1M and 5M four-leg structures disagree.",
    };
  }

/*
 * ---------------------------------------------------------
 * PURE NEUTRAL STRUCTURE
 * ---------------------------------------------------------
 *
 * Both 1M and 5M are completely neutral.
 *
 * This is NOT a conflict.
 * It simply means that the four-leg structure
 * currently provides no directional confirmation.
 */

if (
  oneMin.direction === "NEUTRAL" &&
  fiveMin.direction === "NEUTRAL"
) {
  return {
    direction: "NEUTRAL",

    atmStrike,

    lowerStrike,

    requiredLegs: 4,

    availableLegs: 4,

    bullishLegs,

    bearishLegs,

    neutralLegs,

    mixedLegs,

    oneMin,

    fiveMin,

    reason:
      "NEUTRAL — all four core legs are neutral on both 1M and 5M.",
  };
}

/*
 * ---------------------------------------------------------
 * NON-ALIGNED / MIXED STRUCTURE
 * ---------------------------------------------------------
 */

return {
  direction: "MIXED",

  atmStrike,

  lowerStrike,

  requiredLegs: 4,

  availableLegs: 4,

  bullishLegs,

  bearishLegs,

  neutralLegs,

  mixedLegs,

  oneMin,

  fiveMin,

  reason:
    "MIXED — four-leg structure is not fully aligned.",
};
}