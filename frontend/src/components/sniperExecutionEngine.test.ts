import { describe, it } from "vitest";
import {
  calculateExecutionPlan,
} from "./sniperExecutionEngine";
import type { BreakoutRetestResult } from "./breakoutRetestEngine";
import type { SniperTriggerResult } from "./sniperTriggerEngine";
import type { SwingStructureResult } from "./swingStructureEngine";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function makeBreakoutResult(
  state: BreakoutRetestResult["state"],
  direction: "BULLISH" | "BEARISH" | "NONE",
  breakoutLevel: number
): BreakoutRetestResult {
  return {
    state,
    direction,
    breakoutLevel,
    retestLow: breakoutLevel - 2.5,
    retestHigh: breakoutLevel + 2.5,
    retestConfirmed: state === "RETEST_CONFIRMED" || state === "RESUMPTION_CONFIRMED",
    resumptionConfirmed: state === "RESUMPTION_CONFIRMED",
    breakoutAgeSeconds: 30,
    reason: `Test ${state}`,
  };
}

function makeTriggerResult(
  triggerReady: boolean,
  entryPrice: number
): SniperTriggerResult {
  return {
    state: triggerReady ? "ENTRY_READY" : "WAIT",
    direction: "LONG",
    triggerType: "BREAKOUT_RETEST",
    entryPrice,
    entryLow: entryPrice - 3,
    entryHigh: entryPrice + 3,
    stopLoss: entryPrice - 6,
    target1: entryPrice + 9,
    target2: entryPrice + 15,
    risk: 6,
    reward1: 9,
    reward2: 15,
    riskReward1: 1.5,
    riskReward2: 2.5,
    triggerReady,
    reason: "Test trigger",
    factors: [],
  };
}

function makeMockSwingStructure(
  direction: "LONG" | "SHORT",
  stopReferencePrice: number,
  invalidationLevel: number,
  targetReferencePrice: number,
  isValid = true
): SwingStructureResult {
  const reward = Math.abs(targetReferencePrice - stopReferencePrice);
  return {
    status: isValid ? "CONFIRMED" : "INSUFFICIENT_HISTORY",
    direction,
    primaryTimeframe: "5M",
    activeSwingHigh: direction === "SHORT" ? { type: "SWING_HIGH", price: stopReferencePrice, timestamp: 1000, barIndex: 2, timeframe: "5M", displacement: 5, ageSeconds: 100, isConfirmed: true } : null,
    activeSwingLow: direction === "LONG" ? { type: "SWING_LOW", price: stopReferencePrice, timestamp: 1000, barIndex: 2, timeframe: "5M", displacement: 5, ageSeconds: 100, isConfirmed: true } : null,
    stopReferencePrice,
    invalidationLevel,
    stopValidity: isValid ? "VALID" : "NONE",
    stopRejectionReason: isValid ? null : "No valid swing found",
    targetReferencePrice,
    targetValidity: isValid ? "VALID" : "NONE",
    targetRejectionReason: isValid ? null : "No valid target found",
    structuralRisk: isValid ? 8.0 : null,
    structuralReward: isValid ? reward : null,
    isStructurallyExecutable: isValid,
    reason: isValid ? "Valid 5M structure" : "Insufficient structure",
  };
}

describe("sniperExecutionEngine", () => {
  it("passes all Step 44 & 47D-B sniper execution integration tests", () => {
console.log("============================================================");
console.log("PAVAN AI — STEP 44 & 47D-B SNIPER EXECUTION & SWING INTEGRATION TESTS");
console.log("============================================================");

// ------------------------------------------------------------
// TEST 1: Bullish Confirmed Retest + Valid 5M Swing Structure -> Valid Execution Plan
// ------------------------------------------------------------
const ex1 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24302,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("RETEST_CONFIRMED", "BULLISH", 24300),
  trigger: makeTriggerResult(true, 24300),
  swingStructure: makeMockSwingStructure("LONG", 24295, 24292, 24320, true),
});
assert(ex1.isExecutable === true, "Test 1: expected isExecutable true");
assert(ex1.state === "EXECUTION_READY", `Test 1: expected EXECUTION_READY, got ${ex1.state}`);
assert(ex1.invalidationPrice === 24292, `Test 1: exact structural invalidation 24292, got ${ex1.invalidationPrice}`);
assert(ex1.stopReferencePrice === 24295, `Test 1: exact swing low 24295, got ${ex1.stopReferencePrice}`);
assert(ex1.target1 === 24320, `Test 1: Target 1 is structural target 24320, got ${ex1.target1}`);
console.log("✅ TEST 1 PASSED: Bullish Confirmed Retest + 5M Structure Execution Plan");

// ------------------------------------------------------------
// TEST 2: Bearish Confirmed Retest + Valid 5M Swing Structure -> Valid Execution Plan
// ------------------------------------------------------------
const ex2 = calculateExecutionPlan({
  direction: "SHORT",
  currentPrice: 24098,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("RETEST_CONFIRMED", "BEARISH", 24100),
  trigger: { ...makeTriggerResult(true, 24100), direction: "SHORT" },
  swingStructure: makeMockSwingStructure("SHORT", 24105, 24108, 24080, true),
});
assert(ex2.isExecutable === true, "Test 2: expected isExecutable true");
assert(ex2.state === "EXECUTION_READY", `Test 2: expected EXECUTION_READY, got ${ex2.state}`);
assert(ex2.invalidationPrice === 24108, `Test 2: exact structural invalidation 24108, got ${ex2.invalidationPrice}`);
assert(ex2.stopReferencePrice === 24105, `Test 2: exact swing high 24105, got ${ex2.stopReferencePrice}`);
console.log("✅ TEST 2 PASSED: Bearish Confirmed Retest + 5M Structure Execution Plan");

// ------------------------------------------------------------
// TEST 3: Breakout without Retest -> WAITING_FOR_RETEST (WAIT)
// ------------------------------------------------------------
const ex3 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24320,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("BREAKOUT_DETECTED", "BULLISH", 24300),
  trigger: makeTriggerResult(false, 24300),
  swingStructure: makeMockSwingStructure("LONG", 24295, 24292, 24320, true),
});
assert(ex3.isExecutable === false, "Test 3: not executable without retest");
assert(ex3.state === "WAITING_FOR_RETEST", `Test 3: expected WAITING_FOR_RETEST, got ${ex3.state}`);
console.log("✅ TEST 3 PASSED: Breakout without Retest -> WAITING_FOR_RETEST");

// ------------------------------------------------------------
// TEST 4: Retest without Full Trigger Readiness -> RETEST_CONFIRMED (WAIT)
// ------------------------------------------------------------
const ex4 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24302,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("RETEST_CONFIRMED", "BULLISH", 24300),
  trigger: makeTriggerResult(false, 24300), // trigger not ready
  swingStructure: makeMockSwingStructure("LONG", 24295, 24292, 24320, true),
});
assert(ex4.isExecutable === false, "Test 4: not executable without trigger readiness");
assert(ex4.state === "RETEST_CONFIRMED", `Test 4: expected state RETEST_CONFIRMED, got ${ex4.state}`);
console.log("✅ TEST 4 PASSED: Retest without Full Trigger Readiness");

// ------------------------------------------------------------
// TEST 5: Bullish Structural Invalidation Overrides Structure
// ------------------------------------------------------------
const ex5 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24290, // below invalidation
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("RETEST_CONFIRMED", "BULLISH", 24300),
  trigger: makeTriggerResult(true, 24300),
  explicitInvalidation: 24294, // price 24290 < explicit invalidation 24294
});
assert(ex5.isExecutable === false, "Test 5: invalidation must make isExecutable false");
console.log("✅ TEST 5 PASSED: Bullish Structural Invalidation Overrides Structure");

// ------------------------------------------------------------
// TEST 6: Bearish Structural Invalidation Overrides Structure
// ------------------------------------------------------------
const ex6 = calculateExecutionPlan({
  direction: "SHORT",
  currentPrice: 24115, // above invalidation
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("RETEST_CONFIRMED", "BEARISH", 24100),
  trigger: { ...makeTriggerResult(true, 24100), direction: "SHORT" },
  explicitInvalidation: 24106,
});
assert(ex6.isExecutable === false, "Test 6: invalidation must make isExecutable false");
console.log("✅ TEST 6 PASSED: Bearish Structural Invalidation Overrides Structure");

// ------------------------------------------------------------
// TEST 7: CRITICAL NO-FALLBACK RULE — Trigger READY but Missing 5M Structure -> WAITING_FOR_STRUCTURE
// ------------------------------------------------------------
const ex7 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24302,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("RETEST_CONFIRMED", "BULLISH", 24300),
  trigger: makeTriggerResult(true, 24300), // Trigger is READY
  swingStructure: null, // NO 5M SWING STRUCTURE
});
assert(ex7.isExecutable === false, "Test 7: must NOT be executable without 5M swing structure");
assert(ex7.state === "WAITING_FOR_STRUCTURE", `Test 7: expected WAITING_FOR_STRUCTURE, got ${ex7.state}`);
console.log("✅ TEST 7 PASSED: Critical No-Fallback Rule Verified (Missing Structure -> WAIT)");

// ------------------------------------------------------------
// TEST 8: Trigger READY but Invalidated 5M Structure -> WAITING_FOR_STRUCTURE
// ------------------------------------------------------------
const ex8 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24302,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("RETEST_CONFIRMED", "BULLISH", 24300),
  trigger: makeTriggerResult(true, 24300),
  swingStructure: makeMockSwingStructure("LONG", 24295, 24292, 24320, false), // Invalidated / Insufficient
});
assert(ex8.isExecutable === false, "Test 8: must NOT be executable when structure is invalid");
assert(ex8.state === "WAITING_FOR_STRUCTURE", `Test 8: expected WAITING_FOR_STRUCTURE, got ${ex8.state}`);
console.log("✅ TEST 8 PASSED: Invalid Structure -> WAITING_FOR_STRUCTURE");

// ------------------------------------------------------------
// TEST 9: Stale Data Invalidation
// ------------------------------------------------------------
const ex9 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24302,
  atr: 10.0,
  freshness: {
    status: "STALE",
    ageSeconds: 20,
    spotFreshness: "STALE",
    optionFreshness: "STALE",
    isActionable: false,
    reason: "Stale data test",
  },
  swingStructure: makeMockSwingStructure("LONG", 24295, 24292, 24320, true),
});
assert(ex9.state === "INVALIDATED", "Test 9: stale data must produce INVALIDATED");
assert(ex9.isExecutable === false, "Test 9: not executable");
console.log("✅ TEST 9 PASSED: Stale Data Invalidation");

// ------------------------------------------------------------
// TEST 10: Critical Hard Invalidation Flag Override
// ------------------------------------------------------------
const ex10 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24302,
  atr: 10.0,
  hasHardInvalidation: true,
  swingStructure: makeMockSwingStructure("LONG", 24295, 24292, 24320, true),
});
assert(ex10.state === "INVALIDATED", "Test 10: hard invalidation flag must produce INVALIDATED");
console.log("✅ TEST 10 PASSED: Hard Invalidation Flag Override");

// ------------------------------------------------------------
// TEST 11: Snapshot Determinism
// ------------------------------------------------------------
const runA = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24302,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("RETEST_CONFIRMED", "BULLISH", 24300),
  trigger: makeTriggerResult(true, 24300),
  swingStructure: makeMockSwingStructure("LONG", 24295, 24292, 24320, true),
});
const runB = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24302,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("RETEST_CONFIRMED", "BULLISH", 24300),
  trigger: makeTriggerResult(true, 24300),
  swingStructure: makeMockSwingStructure("LONG", 24295, 24292, 24320, true),
});
assert(runA.isExecutable === runB.isExecutable, "Test 11: isExecutable deterministic");
assert(runA.invalidationPrice === runB.invalidationPrice, "Test 11: invalidationPrice deterministic");
assert(runA.target1 === runB.target1, "Test 11: target1 deterministic");
assert(runA.risk === runB.risk, "Test 11: risk deterministic");
console.log("✅ TEST 11 PASSED: Snapshot Determinism Verified");

// ------------------------------------------------------------
// TEST 12: Actual Swing Price Integrity (Never Clamped)
// ------------------------------------------------------------
assert(ex1.stopReferencePrice === 24295, "Test 12: LONG stop reference price retained exactly (24295)");
assert(ex2.stopReferencePrice === 24105, "Test 12: SHORT stop reference price retained exactly (24105)");
console.log("✅ TEST 12 PASSED: Actual Swing Price Integrity (Never Clamped)");

// ------------------------------------------------------------
// TEST 13: MOMENTUM_BREAKOUT eligible bypasses WAITING_FOR_RETEST
// ------------------------------------------------------------
const passDualVwap = {
  status: "PASS" as const,
  spotConfirmed: true,
  optionConfirmed: true,
  spotReason: "Spot confirmed",
  optionReason: "Option confirmed",
  missingLeg: "NONE" as const,
  reason: "Dual VWAP PASS",
  ema20: 24300,
  ema20Slope: 1,
  adx: 25,
  regime: "TRENDING",
  candidateContract: "NIFTY24300CE",
  candidateVwapStatus: "Above" as const,
  candidateVolumeRatio: 1.5,
};
const unblockedStraddle = {
  atmStrike: 24300,
  combinedAtmPremium: 200,
  ceLtp: 100,
  peLtp: 100,
  straddleState: "EXPANDING" as const,
  decayRate: 0,
  peakPremium: 210,
  lowPremium: 190,
  isBlocked: false,
  reason: "Straddle clear",
} as unknown as NonNullable<Parameters<typeof calculateExecutionPlan>[0]["straddle"]>;

const ex13 = calculateExecutionPlan({
  direction: "SHORT",
  currentPrice: 24098,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("BREAKOUT_DETECTED", "BEARISH", 24100),
  trigger: { ...makeTriggerResult(true, 24100), direction: "SHORT", triggerType: "MOMENTUM_BREAKOUT" },
  swingStructure: makeMockSwingStructure("SHORT", 24105, 24108, 24080, true),
  qualityScore: 100,
  dualVwap: passDualVwap,
  straddle: unblockedStraddle,
});
assert(ex13.isExecutable === true, "Test 13: eligible MOMENTUM_BREAKOUT must be executable");
assert(ex13.state === "EXECUTION_READY", `Test 13: expected EXECUTION_READY, got ${ex13.state}`);
console.log("✅ TEST 13 PASSED: Eligible MOMENTUM_BREAKOUT -> EXECUTION_READY");

// ------------------------------------------------------------
// TEST 14: MOMENTUM_BREAKOUT blocked when any gate fails
// ------------------------------------------------------------
const ex14a = calculateExecutionPlan({
  direction: "SHORT",
  currentPrice: 24098,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("BREAKOUT_DETECTED", "BEARISH", 24100),
  trigger: { ...makeTriggerResult(true, 24100), direction: "SHORT", triggerType: "MOMENTUM_BREAKOUT" },
  swingStructure: makeMockSwingStructure("SHORT", 24105, 24108, 24080, true),
  qualityScore: 89,
  dualVwap: passDualVwap,
  straddle: unblockedStraddle,
});
assert(ex14a.isExecutable === false && ex14a.state === "WAITING_FOR_RETEST", "Test 14a: qualityScore < 90 must block");

const ex14b = calculateExecutionPlan({
  direction: "SHORT",
  currentPrice: 24098,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("BREAKOUT_DETECTED", "BEARISH", 24100),
  trigger: { ...makeTriggerResult(true, 24100), direction: "SHORT", triggerType: "MOMENTUM_BREAKOUT" },
  swingStructure: makeMockSwingStructure("SHORT", 24105, 24108, 24080, true),
  qualityScore: 95,
  dualVwap: { ...passDualVwap, status: "WAITING" },
  straddle: unblockedStraddle,
});
assert(ex14b.isExecutable === false && ex14b.state === "WAITING_FOR_RETEST", "Test 14b: dualVwap WAITING must block");

const ex14c = calculateExecutionPlan({
  direction: "SHORT",
  currentPrice: 24098,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("BREAKOUT_DETECTED", "BEARISH", 24100),
  trigger: { ...makeTriggerResult(true, 24100), direction: "SHORT", triggerType: "MOMENTUM_BREAKOUT" },
  swingStructure: makeMockSwingStructure("SHORT", 24105, 24108, 24080, true),
  qualityScore: 95,
  dualVwap: passDualVwap,
  straddle: { ...unblockedStraddle, isBlocked: true },
});
assert(ex14c.isExecutable === false && ex14c.state === "WAITING_FOR_RETEST", "Test 14c: straddle blocked must block");

const ex14d = calculateExecutionPlan({
  direction: "SHORT",
  currentPrice: 24098,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("BREAKOUT_DETECTED", "BEARISH", 24100),
  trigger: { ...makeTriggerResult(true, 24100), direction: "SHORT", triggerType: "BREAKOUT_RETEST" },
  swingStructure: makeMockSwingStructure("SHORT", 24105, 24108, 24080, true),
  qualityScore: 100,
  dualVwap: passDualVwap,
  straddle: unblockedStraddle,
});
assert(ex14d.isExecutable === false && ex14d.state === "WAITING_FOR_RETEST", "Test 14d: BREAKOUT_RETEST must still require pullback/retest");

const ex14e = calculateExecutionPlan({
  direction: "SHORT",
  currentPrice: 24098,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("NO_BREAKOUT", "BEARISH", 24100),
  trigger: { ...makeTriggerResult(true, 24100), direction: "SHORT", triggerType: "MOMENTUM_BREAKOUT" },
  swingStructure: makeMockSwingStructure("SHORT", 24105, 24108, 24080, true),
  qualityScore: 85,
  dualVwap: passDualVwap,
  straddle: unblockedStraddle,
});
assert(ex14e.isExecutable === false && ex14e.state === "WAIT", "Test 14e: MOMENTUM_BREAKOUT with quality < 90 must not be executable even without BREAKOUT_DETECTED");

console.log("✅ TEST 14 PASSED: MOMENTUM_BREAKOUT & BREAKOUT_RETEST Gating Verified");

console.log("============================================================");
console.log("✅ ALL STEP 44 & 47D-B SNIPER EXECUTION INTEGRATION TESTS PASSED");
console.log("============================================================");

  });
});
