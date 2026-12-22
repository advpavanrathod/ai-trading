import { describe, it } from "vitest";
import {
  calculateFourLegConfirmation,
} from "./fourLegConfirmationEngine";

import type { OiRow } from "../types";

function makeRow(
  strike: number,
  optionType: "CE" | "PE",
  oneMin: any,
  fiveMin: any
): OiRow {
  return {
    strike,
    optionType,

    token: `${strike}${optionType}`,

    ltp: 100,
    oi: 1000000,
    volume: 1000000,

    instant: {
      signal: "NEUTRAL",
      oiChange: 0,
      priceChange: 0,
    },

    oneMin: {
      signal: oneMin,
      oiChange: 100000,
      priceChange: 1,
    },

    fiveMin: {
      signal: fiveMin,
      oiChange: 200000,
      priceChange: 2,
    },

    oiEvent: {
      event: "NONE",
      strength: "NORMAL",
      confidence: 0,
      priceChange: 0,
      priceChangePct: 0,
      oiChange: 0,
      oiChangePct: 0,
      volumeChange: 0,
      volumeRatio: 0,
      reason: "",
    },
  } as OiRow;
}


/*
============================================================
TEST 1
============================================================

ATM = 24300

Expected four legs:

24200 CE → SHORT_BUILDUP → BEARISH
24200 PE → LONG_BUILDUP  → BEARISH
24300 CE → SHORT_BUILDUP → BEARISH
24300 PE → LONG_BUILDUP  → BEARISH

Both 1M and 5M are bearish.
============================================================
*/

describe("fourLegConfirmationEngine", () => {
  it("confirms bearish four-leg alignment, ATM+100 symmetry, and 1M flicker resilience", () => {
const bearishRows: OiRow[] = [

  makeRow(
    24200,
    "CE",
    "SHORT_BUILDUP",
    "SHORT_BUILDUP"
  ),

  makeRow(
    24200,
    "PE",
    "LONG_BUILDUP",
    "LONG_BUILDUP"
  ),

  makeRow(
    24300,
    "CE",
    "SHORT_BUILDUP",
    "SHORT_BUILDUP"
  ),

  makeRow(
    24300,
    "PE",
    "LONG_BUILDUP",
    "LONG_BUILDUP"
  ),
];


const bearishResult =
  calculateFourLegConfirmation(
    bearishRows,
    24300
  );


console.log(
  "\n============================================================"
);

console.log(
  "PAVAN AI — FOUR LEG CONFIRMATION TEST"
);

console.log(
  "============================================================"
);

console.log(
  "ATM           :",
  bearishResult.atmStrike
);

console.log(
  "Lower Strike  :",
  bearishResult.lowerStrike
);

console.log(
  "Direction     :",
  bearishResult.direction
);

console.log(
  "Available Legs:",
  `${bearishResult.availableLegs}/${bearishResult.requiredLegs}`
);

console.log(
  "Bullish Legs  :",
  bearishResult.bullishLegs
);

console.log(
  "Bearish Legs  :",
  bearishResult.bearishLegs
);

console.log(
  "Mixed Legs    :",
  bearishResult.mixedLegs
);

console.log(
  "1M Direction  :",
  bearishResult.oneMin.direction
);

console.log(
  "5M Direction  :",
  bearishResult.fiveMin.direction
);

console.log(
  "Reason        :",
  bearishResult.reason
);

console.log(
  "============================================================"
);


/*
============================================================
ASSERTIONS
============================================================
*/

if (
  bearishResult.direction !==
  "BEARISH"
) {
  throw new Error(
    `TEST FAILED: Expected BEARISH, got ${bearishResult.direction}`
  );
}


if (
  bearishResult.availableLegs !== 4
) {
  throw new Error(
    `TEST FAILED: Expected 4 legs, got ${bearishResult.availableLegs}`
  );
}


if (
  bearishResult.bearishLegs !== 4
) {
  throw new Error(
    `TEST FAILED: Expected 4 bearish legs, got ${bearishResult.bearishLegs}`
  );
}


if (
  bearishResult.bullishLegs !== 0
) {
  throw new Error(
    `TEST FAILED: Expected 0 bullish legs, got ${bearishResult.bullishLegs}`
  );
}


if (
  bearishResult.oneMin.direction !==
  "BEARISH"
) {
  throw new Error(
    `TEST FAILED: Expected 1M BEARISH, got ${bearishResult.oneMin.direction}`
  );
}


if (
  bearishResult.fiveMin.direction !==
  "BEARISH"
) {
  throw new Error(
    `TEST FAILED: Expected 5M BEARISH, got ${bearishResult.fiveMin.direction}`
  );
}


console.log(
  "✅ FOUR-LEG BEARISH TEST PASSED"
);

// Test 2: BEARISH targetBias uses ATM and ATM + 100
const bearishSymmetryRows: OiRow[] = [
  makeRow(24300, "CE", "SHORT_BUILDUP", "SHORT_BUILDUP"),
  makeRow(24300, "PE", "LONG_BUILDUP", "LONG_BUILDUP"),
  makeRow(24400, "CE", "SHORT_BUILDUP", "SHORT_BUILDUP"),
  makeRow(24400, "PE", "LONG_BUILDUP", "LONG_BUILDUP"),
];
const bearishSymmetryResult = calculateFourLegConfirmation(
  bearishSymmetryRows,
  24300,
  "BEARISH"
);
if (
  bearishSymmetryResult.lowerStrike !== 24400 ||
  bearishSymmetryResult.direction !== "BEARISH"
) {
  throw new Error(
    `TEST FAILED: Expected BEARISH with companion 24400, got ${bearishSymmetryResult.direction} (${bearishSymmetryResult.lowerStrike})`
  );
}
console.log("✅ BEARISH ATM+100 SYMMETRY TEST PASSED");

// Test 3: 1M single neutral flicker resilience (3/4 1M + 0 opposing, 4/4 5M -> confirms)
const flickerBullishRows: OiRow[] = [
  makeRow(24200, "CE", "LONG_BUILDUP", "LONG_BUILDUP"),
  makeRow(24200, "PE", "NEUTRAL", "SHORT_BUILDUP"),
  makeRow(24300, "CE", "LONG_BUILDUP", "LONG_BUILDUP"),
  makeRow(24300, "PE", "SHORT_BUILDUP", "SHORT_BUILDUP"),
];
const flickerBullishResult = calculateFourLegConfirmation(
  flickerBullishRows,
  24300,
  "BULLISH"
);
if (
  flickerBullishResult.direction !== "BULLISH" ||
  flickerBullishResult.oneMin.confirmedLegs !== 3
) {
  throw new Error(
    `TEST FAILED: Expected BULLISH with 3/4 1M tolerance, got ${flickerBullishResult.direction} (${flickerBullishResult.oneMin.confirmedLegs}/4)`
  );
}

// Opposing 1M leg must still block confirmation (MIXED)
const opposing1mRows: OiRow[] = [
  makeRow(24200, "CE", "LONG_BUILDUP", "LONG_BUILDUP"),
  makeRow(24200, "PE", "LONG_BUILDUP", "SHORT_BUILDUP"),
  makeRow(24300, "CE", "LONG_BUILDUP", "LONG_BUILDUP"),
  makeRow(24300, "PE", "SHORT_BUILDUP", "SHORT_BUILDUP"),
];
const opposing1mResult = calculateFourLegConfirmation(
  opposing1mRows,
  24300,
  "BULLISH"
);
if (opposing1mResult.direction !== "MIXED") {
  throw new Error(
    `TEST FAILED: Expected MIXED when 1M leg opposes, got ${opposing1mResult.direction}`
  );
}
console.log("✅ FOUR-LEG 1M FLICKER RESILIENCE TESTS PASSED");

console.log(
  "============================================================\n"
);
  });
});