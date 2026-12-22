import { describe, it } from "vitest";
import {
  calculateSniperEntry,
  getNextSniperEntryState,
  type SniperEntryState,
} from "./sniperEntryEngine";

import type { PriceActionResult } from "./priceActionEngine";
import type { SignalQualityResult } from "./signalQualityEngine";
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
    reason: "BULLISH — Strong multi-timeframe alignment; market is trending.",
    ...overrides,
  };
}

function makeSignalQuality(overrides?: Partial<SignalQualityResult>): SignalQualityResult {
  return {
    status: "SNIPER_READY",
    grade: "A+",
    score: 95,
    bias: "BULLISH",
    reason: "BULLISH (Grade A+, Score 95) — Flawless alignment.",
    hardBlockReason: null,
    timeframeAlignment: "STRONG_BULLISH",
    marketRegime: "TRENDING",
    breakout: true,
    breakdown: false,
    isSniperReady: true,
    is1MPullback: false,
    scoreBreakdown: { base: 50, timeframeAlignment: 20, oiConfidence: 15, breakout: 10, fourLeg: 0, total: 95 },
    confirmations: { hardGatesPassed: true, oiConfirmed: true, mtfStrong: true, breakoutConfirmed: true, fourLegConfirmed: false },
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
    reason: `${direction} — four legs confirmed.`,
  };
}

describe("sniperEntryEngine", () => {
  it("passes all 15 Step 38 sniper entry tests", () => {
console.log("============================================================");
console.log("PAVAN AI — STEP 38 SNIPER ENTRY ENGINE UNIT TESTS");
console.log("============================================================");

// ------------------------------------------------------------
// TEST 1: Strong Bullish Sniper Trigger (BUY_CE)
// ------------------------------------------------------------
const strongBullish = calculateSniperEntry({
  overallBias: "BULLISH",
  confidence: 85,
  priceAction: makePriceAction({ breakout: true }),
  signalQuality: makeSignalQuality(),
  fourLegConfirmation: makeFourLeg("BULLISH"),
  marketSession: { session: "LIVE", isLive: true },
  timestamp: 1700000000,
  currentPrice: 24055,
});
assert(strongBullish.entryState === "ENTRY_TRIGGERED", `expected ENTRY_TRIGGERED, got ${strongBullish.entryState}`);
assert(strongBullish.action === "BUY_CE", `expected BUY_CE, got ${strongBullish.action}`);
assert(strongBullish.direction === "BULLISH", "expected BULLISH direction");
assert(strongBullish.isSniperReady === true, "expected isSniperReady true");
assert(strongBullish.hardBlockReason === null, "expected hardBlockReason null");
console.log("✅ TEST 1 PASSED: Strong Bullish Sniper Trigger (BUY_CE)");

// ------------------------------------------------------------
// TEST 2: Strong Bearish Sniper Trigger (BUY_PE)
// ------------------------------------------------------------
const strongBearish = calculateSniperEntry({
  overallBias: "BEARISH",
  confidence: 85,
  priceAction: makePriceAction({
    bias: "BEARISH",
    oneMinDirection: "BEARISH",
    fiveMinDirection: "BEARISH",
    fifteenMinDirection: "BEARISH",
    timeframeAlignment: "STRONG_BEARISH",
    breakout: false,
    breakdown: true,
  }),
  signalQuality: makeSignalQuality({
    bias: "BEARISH",
    timeframeAlignment: "STRONG_BEARISH",
    breakout: false,
    breakdown: true,
  }),
  fourLegConfirmation: makeFourLeg("BEARISH"),
  marketSession: { session: "LIVE", isLive: true },
  timestamp: 1700000000,
  currentPrice: 23945,
});
assert(strongBearish.entryState === "ENTRY_TRIGGERED", `expected ENTRY_TRIGGERED, got ${strongBearish.entryState}`);
assert(strongBearish.action === "BUY_PE", `expected BUY_PE, got ${strongBearish.action}`);
assert(strongBearish.direction === "BEARISH", "expected BEARISH direction");
console.log("✅ TEST 2 PASSED: Strong Bearish Sniper Trigger (BUY_PE)");

// ------------------------------------------------------------
// TEST 3: Step 37 WAIT blocks entry
// ------------------------------------------------------------
const sqBlocked = calculateSniperEntry({
  overallBias: "BULLISH",
  confidence: 85,
  priceAction: makePriceAction(),
  signalQuality: makeSignalQuality({
    status: "WAIT",
    grade: "WAIT",
    score: 0,
    hardBlockReason: "WAIT — Timeframe conflict.",
  }),
  marketSession: { session: "LIVE", isLive: true },
});
assert(sqBlocked.entryState === "WAIT", "expected WAIT when Signal Quality is WAIT");
assert(sqBlocked.action === "WAIT", "expected action WAIT");
assert(sqBlocked.hardBlockReason !== null, "expected hardBlockReason present");
console.log("✅ TEST 3 PASSED: Step 37 WAIT Gate");

// ------------------------------------------------------------
// TEST 4: Price Action WAIT blocks entry
// ------------------------------------------------------------
const paBlocked = calculateSniperEntry({
  overallBias: "BULLISH",
  confidence: 85,
  priceAction: makePriceAction({
    status: "WAIT",
    bias: "NEUTRAL",
    reason: "WAIT — Building 5-minute price history.",
  }),
  signalQuality: makeSignalQuality(),
  marketSession: { session: "LIVE", isLive: true },
});
assert(paBlocked.entryState === "WAIT", "expected WAIT when Price Action is WAIT");
assert(paBlocked.action === "WAIT", "expected action WAIT");
console.log("✅ TEST 4 PASSED: Price Action WAIT Gate");

// ------------------------------------------------------------
// TEST 5: Market session CLOSED blocks entry
// ------------------------------------------------------------
const closedBlocked = calculateSniperEntry({
  overallBias: "BULLISH",
  confidence: 85,
  priceAction: makePriceAction(),
  signalQuality: makeSignalQuality(),
  marketSession: { session: "CLOSED", isLive: false },
});
assert(closedBlocked.entryState === "WAIT", "expected WAIT when market closed");
assert(closedBlocked.action === "WAIT", "expected action WAIT");
console.log("✅ TEST 5 PASSED: Market Closed Gate");

// ------------------------------------------------------------
// TEST 6: Sideways market blocks entry
// ------------------------------------------------------------
const sidewaysBlocked = calculateSniperEntry({
  overallBias: "BULLISH",
  confidence: 85,
  priceAction: makePriceAction({
    marketRegime: "SIDEWAYS",
    status: "WAIT",
    bias: "NEUTRAL",
  }),
  signalQuality: makeSignalQuality({ marketRegime: "SIDEWAYS" }),
  marketSession: { session: "LIVE", isLive: true },
});
assert(sidewaysBlocked.entryState === "WAIT", "expected WAIT on sideways regime");
console.log("✅ TEST 6 PASSED: Sideways Regime Gate");

// ------------------------------------------------------------
// TEST 7: 15M/5M Timeframe Conflict blocks entry
// ------------------------------------------------------------
const conflictBlocked = calculateSniperEntry({
  overallBias: "BULLISH",
  confidence: 85,
  priceAction: makePriceAction({
    timeframeAlignment: "TIMEFRAME_CONFLICT",
    status: "WAIT",
    bias: "NEUTRAL",
  }),
  signalQuality: makeSignalQuality({ timeframeAlignment: "TIMEFRAME_CONFLICT" }),
  marketSession: { session: "LIVE", isLive: true },
});
assert(conflictBlocked.entryState === "WAIT", "expected WAIT on timeframe conflict");
console.log("✅ TEST 7 PASSED: 15M/5M Timeframe Conflict Gate");

// ------------------------------------------------------------
// TEST 8: Reversal Cooldown blocks entry
// ------------------------------------------------------------
const cooldownBlocked = calculateSniperEntry({
  overallBias: "BULLISH",
  confidence: 85,
  priceAction: makePriceAction({
    cooldownRemainingSeconds: 120,
    status: "WAIT",
    bias: "NEUTRAL",
  }),
  signalQuality: makeSignalQuality(),
  marketSession: { session: "LIVE", isLive: true },
});
assert(cooldownBlocked.entryState === "WAIT", "expected WAIT during cooldown");
console.log("✅ TEST 8 PASSED: Reversal Cooldown Gate");

// ------------------------------------------------------------
// TEST 9: OI and Price Action Direction Mismatch blocks entry
// ------------------------------------------------------------
const mismatchBlocked = calculateSniperEntry({
  overallBias: "BULLISH",
  confidence: 85,
  priceAction: makePriceAction({
    bias: "BEARISH",
  }),
  signalQuality: makeSignalQuality(),
  marketSession: { session: "LIVE", isLive: true },
});
assert(mismatchBlocked.entryState === "WAIT", "expected WAIT on direction mismatch");
console.log("✅ TEST 9 PASSED: Direction Mismatch Gate");

// ------------------------------------------------------------
// TEST 10: Four-Leg Direction Mismatch blocks entry
// ------------------------------------------------------------
const fourLegMismatch = calculateSniperEntry({
  overallBias: "BULLISH",
  confidence: 85,
  priceAction: makePriceAction(),
  signalQuality: makeSignalQuality(),
  fourLegConfirmation: makeFourLeg("BEARISH"), // 4-leg says BEARISH
  marketSession: { session: "LIVE", isLive: true },
});
assert(fourLegMismatch.entryState === "WAIT", "expected WAIT when 4-leg actively opposes bias");
console.log("✅ TEST 10 PASSED: Four-Leg Disagreement Gate");

// ------------------------------------------------------------
// TEST 11: 1M Pullback produces MONITORING / ARMED rather than opposite entry
// ------------------------------------------------------------
const pullback = calculateSniperEntry({
  overallBias: "BULLISH",
  confidence: 75,
  priceAction: makePriceAction({
    oneMinDirection: "BEARISH",
    timeframeAlignment: "BULLISH",
    breakout: false,
  }),
  signalQuality: makeSignalQuality({
    grade: "B",
    score: 72,
    status: "MONITORING",
    is1MPullback: true,
    isSniperReady: false,
  }),
  marketSession: { session: "LIVE", isLive: true },
});
assert(pullback.entryState === "MONITORING", `expected MONITORING, got ${pullback.entryState}`);
assert(pullback.action === "WAIT", "expected action WAIT during pullback");
assert(pullback.direction === "BULLISH", "expected direction to remain BULLISH");
assert(pullback.is1MPullback === true, "expected is1MPullback true");
console.log("✅ TEST 11 PASSED: 1M Pullback State (MONITORING)");

// ------------------------------------------------------------
// TEST 12: Duplicate-Trigger Protection
// ------------------------------------------------------------
const timestamp = 1700000500;
const memory: SniperEntryState = {
  lastTriggeredAt: timestamp,
  lastTriggeredPrice: 24050,
  lastTriggeredDirection: "BULLISH",
};
const duplicate = calculateSniperEntry({
  overallBias: "BULLISH",
  confidence: 85,
  priceAction: makePriceAction({ breakout: true }),
  signalQuality: makeSignalQuality(),
  marketSession: { session: "LIVE", isLive: true },
  entryStateMemory: memory,
  timestamp,
  currentPrice: 24050,
});
assert(duplicate.entryState === "ENTRY_TRIGGERED", "expected ENTRY_TRIGGERED state");
assert(duplicate.isDuplicateTrigger === true, "expected isDuplicateTrigger true on same timestamp");

const newTimestamp = 1700000505;
const nextState = getNextSniperEntryState(duplicate, memory, newTimestamp, 24052);
assert(nextState?.lastTriggeredAt === newTimestamp, "expected nextState to record new timestamp");
console.log("✅ TEST 12 PASSED: Duplicate Trigger Protection");

// ------------------------------------------------------------
// TEST 13: Missing Optional Data Resilience
// ------------------------------------------------------------
const minimal = calculateSniperEntry({
  overallBias: "BULLISH",
  confidence: 80,
  priceAction: makePriceAction({ breakout: true }),
  signalQuality: makeSignalQuality(),
});
assert(minimal.entryState === "ENTRY_TRIGGERED", "expected ENTRY_TRIGGERED with minimal input");
console.log("✅ TEST 13 PASSED: Missing Optional Data Resilience");

// ------------------------------------------------------------
// TEST 14: Breakout Confirmation Enables Bullish Trigger
// ------------------------------------------------------------
const breakoutTrigger = calculateSniperEntry({
  overallBias: "BULLISH",
  confidence: 80,
  priceAction: makePriceAction({ breakout: true, oneMinDirection: "NEUTRAL" }),
  signalQuality: makeSignalQuality({ breakout: true }),
  marketSession: { session: "LIVE", isLive: true },
});
assert(breakoutTrigger.entryState === "ENTRY_TRIGGERED", "expected breakout to trigger entry");
assert(breakoutTrigger.action === "BUY_CE", "expected BUY_CE");
console.log("✅ TEST 14 PASSED: Breakout Confirmation Trigger");

// ------------------------------------------------------------
// TEST 15: Breakdown Confirmation Enables Bearish Trigger
// ------------------------------------------------------------
const breakdownTrigger = calculateSniperEntry({
  overallBias: "BEARISH",
  confidence: 80,
  priceAction: makePriceAction({
    bias: "BEARISH",
    oneMinDirection: "NEUTRAL",
    fiveMinDirection: "BEARISH",
    fifteenMinDirection: "BEARISH",
    timeframeAlignment: "BEARISH",
    breakdown: true,
    breakout: false,
  }),
  signalQuality: makeSignalQuality({
    bias: "BEARISH",
    breakdown: true,
    breakout: false,
    timeframeAlignment: "BEARISH",
  }),
  fourLegConfirmation: makeFourLeg("BEARISH"),
  marketSession: { session: "LIVE", isLive: true },
});
assert(breakdownTrigger.entryState === "ENTRY_TRIGGERED", "expected breakdown to trigger entry");
assert(breakdownTrigger.action === "BUY_PE", "expected BUY_PE");
console.log("✅ TEST 15 PASSED: Breakdown Confirmation Trigger");

console.log("\n============================================================");
console.log("✅ ALL 15 STEP 38 SNIPER ENTRY TESTS PASSED");
console.log("============================================================\n");

  });
});
