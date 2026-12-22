import { describe, it } from "vitest";
import {
  calculateSignalQuality,
  type SignalQualityInput,
} from "./signalQualityEngine";

import type { PriceActionResult } from "./priceActionEngine";
import type { FourLegConfirmationResult } from "./fourLegConfirmationEngine";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function makePriceAction(overrides?: Partial<PriceActionResult>): PriceActionResult {
  return {
    status: "CONFIRMED",
    bias: "BULLISH",
    currentPrice: 24050,
    oneMinChange: 5,
    fiveMinChange: 15,
    fifteenMinChange: 40,
    oneMinPercent: 0.02,
    fiveMinPercent: 0.06,
    fifteenMinPercent: 0.16,
    oneMinDirection: "BULLISH",
    fiveMinDirection: "BULLISH",
    fifteenMinDirection: "BULLISH",
    timeframeAlignment: "STRONG_BULLISH",
    marketRegime: "TRENDING",
    rangeSize: 45,
    threeMinChange: null,
    threeMinPercent: null,
    cooldownRemainingSeconds: 0,
    recentHigh: 24040,
    recentLow: 24000,
    breakout: true,
    breakdown: false,
    reason: "BULLISH — Strong multi-timeframe alignment (15M+5M+1M); market is trending with range break confirmation.",
    ...overrides,
  };
}

function makeFourLeg(direction: "BULLISH" | "BEARISH" = "BULLISH"): FourLegConfirmationResult {
  return {
    direction,
    atmStrike: 24050,
    lowerStrike: 23950,
    requiredLegs: 4,
    availableLegs: 4,
    bullishLegs: direction === "BULLISH" ? 4 : 0,
    bearishLegs: direction === "BEARISH" ? 4 : 0,
    neutralLegs: 0,
    mixedLegs: 0,
    oneMin: { direction, confirmedLegs: 4, totalLegs: 4 },
    fiveMin: { direction, confirmedLegs: 4, totalLegs: 4 },
    netPremiumDelta: direction === "BULLISH" ? 10 : -10,
    pressureSymmetry: 0.95,
    directionalPressure: direction === "BULLISH" ? 0.95 : -0.95,
    fourLegStrength: 0.95,
    reason: `${direction} — all four core legs confirm.`,
  };
}

describe("signalQualityEngine", () => {
  it("passes all 15 Step 37 signal quality tests", () => {
console.log("============================================================");
console.log("PAVAN AI — STEP 37 SIGNAL QUALITY ENGINE UNIT TESTS");
console.log("============================================================");

// ------------------------------------------------------------
// TEST 1: Strong Bullish Setup (A+ Sniper Ready)
// ------------------------------------------------------------
const strongBullish = calculateSignalQuality({
  overallBias: "BULLISH",
  confidence: 85,
  marketState: "STRONG_BULLISH",
  priceAction: makePriceAction({ breakout: true }),
  fourLegConfirmation: makeFourLeg("BULLISH"),
  marketSession: { session: "LIVE", isLive: true },
});
assert(strongBullish.status === "SNIPER_READY", `expected SNIPER_READY, got ${strongBullish.status}`);
assert(strongBullish.grade === "A+", `expected A+, got ${strongBullish.grade}`);
assert(strongBullish.score >= 90, `expected score >= 90, got ${strongBullish.score}`);
assert(strongBullish.isSniperReady === true, "expected isSniperReady true");
assert(strongBullish.confirmations.hardGatesPassed === true, "expected hard gates passed");
console.log("✅ TEST 1 PASSED: Strong Bullish A+ Sniper Setup");

// ------------------------------------------------------------
// TEST 2: Strong Bearish Setup (A+ Sniper Ready)
// ------------------------------------------------------------
const strongBearish = calculateSignalQuality({
  overallBias: "BEARISH",
  confidence: 85,
  marketState: "STRONG_BEARISH",
  priceAction: makePriceAction({
    bias: "BEARISH",
    oneMinDirection: "BEARISH",
    fiveMinDirection: "BEARISH",
    fifteenMinDirection: "BEARISH",
    timeframeAlignment: "STRONG_BEARISH",
    breakout: false,
    breakdown: true,
    reason: "BEARISH — Strong multi-timeframe alignment; breakdown confirmed.",
  }),
  fourLegConfirmation: makeFourLeg("BEARISH"),
  marketSession: { session: "LIVE", isLive: true },
});
assert(strongBearish.status === "SNIPER_READY", `expected SNIPER_READY, got ${strongBearish.status}`);
assert(strongBearish.grade === "A+", `expected A+, got ${strongBearish.grade}`);
assert(strongBearish.score >= 90, `expected score >= 90, got ${strongBearish.score}`);
assert(strongBearish.isSniperReady === true, "expected isSniperReady true");
console.log("✅ TEST 2 PASSED: Strong Bearish A+ Sniper Setup");

// ------------------------------------------------------------
// TEST 3: Bullish Context with 1M Pullback
// 15M Bullish, 5M Bullish, 1M Bearish (pullback in progress)
// Must maintain BULLISH bias, NOT turn bearish, but status is MONITORING
// ------------------------------------------------------------
const bullishPullback = calculateSignalQuality({
  overallBias: "BULLISH",
  confidence: 75,
  priceAction: makePriceAction({
    oneMinDirection: "BEARISH",
    timeframeAlignment: "BULLISH",
    breakout: false,
  }),
  marketSession: { session: "LIVE", isLive: true },
});
assert(bullishPullback.bias === "BULLISH", "expected bias to remain BULLISH during pullback");
assert(bullishPullback.is1MPullback === true, "expected is1MPullback true");
assert(bullishPullback.grade === "B" || bullishPullback.grade === "C", `expected grade B/C during pullback, got ${bullishPullback.grade}`);
assert(bullishPullback.status === "MONITORING", "expected status MONITORING during pullback");
assert(bullishPullback.isSniperReady === false, "expected isSniperReady false during pullback");
console.log("✅ TEST 3 PASSED: Bullish 1M Pullback Handling");

// ------------------------------------------------------------
// TEST 4: Bearish Context with 1M Bounce
// 15M Bearish, 5M Bearish, 1M Bullish (bounce in progress)
// Must maintain BEARISH bias, NOT turn bullish
// ------------------------------------------------------------
const bearishBounce = calculateSignalQuality({
  overallBias: "BEARISH",
  confidence: 75,
  priceAction: makePriceAction({
    bias: "BEARISH",
    oneMinDirection: "BULLISH",
    fiveMinDirection: "BEARISH",
    fifteenMinDirection: "BEARISH",
    timeframeAlignment: "BEARISH",
    breakout: false,
    breakdown: false,
  }),
  marketSession: { session: "LIVE", isLive: true },
});
assert(bearishBounce.bias === "BEARISH", "expected bias to remain BEARISH during bounce");
assert(bearishBounce.is1MPullback === true, "expected is1MPullback true");
assert(bearishBounce.status === "MONITORING", "expected status MONITORING during bounce");
console.log("✅ TEST 4 PASSED: Bearish 1M Bounce Handling");

// ------------------------------------------------------------
// TEST 5: 15M/5M Bullish Conflict (15M Bearish vs 5M Bullish)
// ------------------------------------------------------------
const bullishConflict = calculateSignalQuality({
  overallBias: "BULLISH",
  confidence: 75,
  priceAction: makePriceAction({
    status: "WAIT",
    bias: "NEUTRAL",
    timeframeAlignment: "TIMEFRAME_CONFLICT",
    reason: "WAIT — Timeframe conflict: 15M (BEARISH) and 5M (BULLISH) directions disagree.",
  }),
  marketSession: { session: "LIVE", isLive: true },
});
assert(bullishConflict.status === "WAIT", "expected status WAIT on conflict");
assert(bullishConflict.grade === "WAIT", "expected grade WAIT on conflict");
assert(bullishConflict.score === 0, "expected score 0 on conflict");
assert(bullishConflict.hardBlockReason !== null, "expected hardBlockReason present");
console.log("✅ TEST 5 PASSED: 15M/5M Bullish Conflict Gate");

// ------------------------------------------------------------
// TEST 6: 15M/5M Bearish Conflict (15M Bullish vs 5M Bearish)
// ------------------------------------------------------------
const bearishConflict = calculateSignalQuality({
  overallBias: "BEARISH",
  confidence: 75,
  priceAction: makePriceAction({
    status: "WAIT",
    bias: "NEUTRAL",
    timeframeAlignment: "TIMEFRAME_CONFLICT",
    reason: "WAIT — Timeframe conflict: 15M (BULLISH) and 5M (BEARISH) directions disagree.",
  }),
  marketSession: { session: "LIVE", isLive: true },
});
assert(bearishConflict.status === "WAIT", "expected status WAIT on conflict");
assert(bearishConflict.grade === "WAIT", "expected grade WAIT on conflict");
console.log("✅ TEST 6 PASSED: 15M/5M Bearish Conflict Gate");

// ------------------------------------------------------------
// TEST 7: Sideways / Chop Market Regime
// ------------------------------------------------------------
const sideways = calculateSignalQuality({
  overallBias: "BULLISH",
  confidence: 80,
  priceAction: makePriceAction({
    status: "WAIT",
    bias: "NEUTRAL",
    marketRegime: "SIDEWAYS",
    reason: "WAIT — Sideways/choppy market (15M range 8.0 pts).",
  }),
  marketSession: { session: "LIVE", isLive: true },
});
assert(sideways.status === "WAIT", "expected status WAIT on sideways regime");
assert(sideways.grade === "WAIT", "expected grade WAIT on sideways regime");
console.log("✅ TEST 7 PASSED: Sideways Regime Gate");

// ------------------------------------------------------------
// TEST 8: Neutral OI Bias
// ------------------------------------------------------------
const neutralOi = calculateSignalQuality({
  overallBias: "NEUTRAL",
  confidence: 20,
  priceAction: makePriceAction(),
  marketSession: { session: "LIVE", isLive: true },
});
assert(neutralOi.status === "WAIT", "expected status WAIT on neutral OI");
assert(neutralOi.grade === "WAIT", "expected grade WAIT on neutral OI");
console.log("✅ TEST 8 PASSED: Neutral OI Gate");

// ------------------------------------------------------------
// TEST 9: Price Action WAIT
// ------------------------------------------------------------
const paWait = calculateSignalQuality({
  overallBias: "BULLISH",
  confidence: 70,
  priceAction: makePriceAction({
    status: "WAIT",
    bias: "NEUTRAL",
    reason: "WAIT — Building 5-minute and 15-minute price history.",
  }),
  marketSession: { session: "LIVE", isLive: true },
});
assert(paWait.status === "WAIT", "expected status WAIT when PA is WAIT");
assert(paWait.grade === "WAIT", "expected grade WAIT when PA is WAIT");
console.log("✅ TEST 9 PASSED: Price Action WAIT Gate");

// ------------------------------------------------------------
// TEST 10: Reversal Cooldown Active
// ------------------------------------------------------------
const cooldown = calculateSignalQuality({
  overallBias: "BULLISH",
  confidence: 80,
  priceAction: makePriceAction({
    status: "WAIT",
    bias: "NEUTRAL",
    cooldownRemainingSeconds: 180,
    reason: "WAIT — Reversal cooldown active for 3 more minute(s).",
  }),
  marketSession: { session: "LIVE", isLive: true },
});
assert(cooldown.status === "WAIT", "expected status WAIT during cooldown");
assert(cooldown.grade === "WAIT", "expected grade WAIT during cooldown");
console.log("✅ TEST 10 PASSED: Reversal Cooldown Gate");

// ------------------------------------------------------------
// TEST 11: Breakout Confirmation Score Boost
// ------------------------------------------------------------
const withBreakout = calculateSignalQuality({
  overallBias: "BULLISH",
  confidence: 60,
  priceAction: makePriceAction({ breakout: true }),
  marketSession: { session: "LIVE", isLive: true },
});
const withoutBreakout = calculateSignalQuality({
  overallBias: "BULLISH",
  confidence: 60,
  priceAction: makePriceAction({ breakout: false }),
  marketSession: { session: "LIVE", isLive: true },
});
assert(withBreakout.score > withoutBreakout.score, "expected breakout to increase score");
assert(withBreakout.scoreBreakdown.breakout === 10, "expected breakout score 10");
assert(withoutBreakout.scoreBreakdown.breakout === 0, "expected non-breakout score 0");
console.log("✅ TEST 11 PASSED: Breakout Score Boost");

// ------------------------------------------------------------
// TEST 12: Breakdown Confirmation Score Boost
// ------------------------------------------------------------
const withBreakdown = calculateSignalQuality({
  overallBias: "BEARISH",
  confidence: 60,
  priceAction: makePriceAction({
    bias: "BEARISH",
    oneMinDirection: "BEARISH",
    fiveMinDirection: "BEARISH",
    fifteenMinDirection: "BEARISH",
    timeframeAlignment: "STRONG_BEARISH",
    breakout: false,
    breakdown: true,
  }),
  marketSession: { session: "LIVE", isLive: true },
});
assert(withBreakdown.scoreBreakdown.breakout === 10, "expected breakdown score 10");
console.log("✅ TEST 12 PASSED: Breakdown Score Boost");

// ------------------------------------------------------------
// TEST 13: Missing Optional Data Resilience
// ------------------------------------------------------------
const minimalInput: SignalQualityInput = {
  overallBias: "BULLISH",
  confidence: 55,
  priceAction: makePriceAction({ breakout: false }),
};
const minimalResult = calculateSignalQuality(minimalInput);
assert(minimalResult.status === "QUALIFIED" || minimalResult.status === "SNIPER_READY", "expected qualified result on minimal input");
assert(minimalResult.score > 0, "expected valid score with minimal input");
console.log("✅ TEST 13 PASSED: Missing Optional Data Resilience");

// ------------------------------------------------------------
// TEST 14: Market Session Block (Session Closed)
// ------------------------------------------------------------
const closedSession = calculateSignalQuality({
  overallBias: "BULLISH",
  confidence: 90,
  priceAction: makePriceAction(),
  marketSession: { session: "CLOSED", isLive: false },
});
assert(closedSession.status === "WAIT", "expected status WAIT when session closed");
assert(closedSession.grade === "WAIT", "expected grade WAIT when session closed");
console.log("✅ TEST 14 PASSED: Market Session Block");

// ------------------------------------------------------------
// TEST 15: Grade Boundary Conditions
// ------------------------------------------------------------
// Base 50 + MTF 20 + OI 15 + Breakout 10 + FourLeg 5 = 100 -> A+
const gradeAPlus = calculateSignalQuality({
  overallBias: "BULLISH",
  confidence: 85,
  marketState: "STRONG_BULLISH",
  priceAction: makePriceAction({ breakout: true }),
  fourLegConfirmation: makeFourLeg("BULLISH"),
  marketSession: { session: "LIVE", isLive: true },
});
assert(gradeAPlus.grade === "A+", `expected A+, got ${gradeAPlus.grade}`);
assert(gradeAPlus.score === 100, `expected 100, got ${gradeAPlus.score}`);

// Base 50 + MTF 20 + OI 12 (conf 75) = 82 -> A
const gradeA = calculateSignalQuality({
  overallBias: "BULLISH",
  confidence: 75,
  priceAction: makePriceAction({ breakout: false }),
  marketSession: { session: "LIVE", isLive: true },
});
assert(gradeA.grade === "A", `expected A, got ${gradeA.grade}`);

// Base 50 + MTF 10 (pullback) + OI 8 (conf 55) = 68 -> B
const gradeB = calculateSignalQuality({
  overallBias: "BULLISH",
  confidence: 55,
  priceAction: makePriceAction({ oneMinDirection: "BEARISH", timeframeAlignment: "BULLISH", breakout: false }),
  marketSession: { session: "LIVE", isLive: true },
});
assert(gradeB.grade === "B", `expected B, got ${gradeB.grade}`);

// Base 50 + MTF 10 (pullback) + OI 0 (conf 25) = 60 -> C
const gradeC = calculateSignalQuality({
  overallBias: "BULLISH",
  confidence: 25,
  priceAction: makePriceAction({ oneMinDirection: "BEARISH", timeframeAlignment: "BULLISH", breakout: false }),
  marketSession: { session: "LIVE", isLive: true },
});
assert(gradeC.grade === "C", `expected C, got ${gradeC.grade}`);
assert(gradeC.score === 60, `expected 60, got ${gradeC.score}`);
console.log("✅ TEST 15 PASSED: Grade Boundary Conditions (A+, A, B, C, WAIT)");

console.log("\n============================================================");
console.log("✅ ALL 15 STEP 37 SIGNAL QUALITY TESTS PASSED");
console.log("============================================================\n");

  });
});
