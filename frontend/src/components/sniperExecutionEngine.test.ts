import {
  calculateExecutionPlan,
  type SniperExecutionInput,
} from "./sniperExecutionEngine";
import type { BreakoutRetestResult } from "./breakoutRetestEngine";
import type { SniperTriggerResult } from "./sniperTriggerEngine";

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

console.log("============================================================");
console.log("PAVAN AI — STEP 44 SNIPER EXECUTION & INVALIDATION TESTS");
console.log("============================================================");

// ------------------------------------------------------------
// TEST 1: Bullish Confirmed Retest -> Valid Execution Plan
// ------------------------------------------------------------
const ex1 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24302,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("RETEST_CONFIRMED", "BULLISH", 24300),
  trigger: makeTriggerResult(true, 24300),
});
assert(ex1.isExecutable === true, "Test 1: expected isExecutable true");
assert(ex1.state === "EXECUTION_READY", `Test 1: expected EXECUTION_READY, got ${ex1.state}`);
assert(ex1.invalidationPrice !== null && ex1.invalidationPrice < ex1.entryPrice!, "Test 1: invalidation below entry");
assert(ex1.target1 === Number((ex1.entryPrice! + ex1.risk * 1.5).toFixed(2)), "Test 1: Target 1 is 1.5R");
assert(ex1.target2 === Number((ex1.entryPrice! + ex1.risk * 2.5).toFixed(2)), "Test 1: Target 2 is 2.5R");
console.log("✅ TEST 1 PASSED: Bullish Confirmed Retest Execution Plan");

// ------------------------------------------------------------
// TEST 2: Bearish Confirmed Retest -> Valid Execution Plan
// ------------------------------------------------------------
const ex2 = calculateExecutionPlan({
  direction: "SHORT",
  currentPrice: 24098,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("RETEST_CONFIRMED", "BEARISH", 24100),
  trigger: { ...makeTriggerResult(true, 24100), direction: "SHORT" },
});
assert(ex2.isExecutable === true, "Test 2: expected isExecutable true");
assert(ex2.state === "EXECUTION_READY", `Test 2: expected EXECUTION_READY, got ${ex2.state}`);
assert(ex2.invalidationPrice !== null && ex2.invalidationPrice > ex2.entryPrice!, "Test 2: invalidation above entry");
assert(ex2.target1 === Number((ex2.entryPrice! - ex2.risk * 1.5).toFixed(2)), "Test 2: Target 1 is 1.5R for SHORT");
console.log("✅ TEST 2 PASSED: Bearish Confirmed Retest Execution Plan");

// ------------------------------------------------------------
// TEST 3: Breakout without Retest -> WAITING_FOR_RETEST (WAIT)
// ------------------------------------------------------------
const ex3 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24320,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("BREAKOUT_DETECTED", "BULLISH", 24300),
  trigger: makeTriggerResult(false, 24300),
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
});
assert(ex4.isExecutable === false, "Test 4: not executable without trigger readiness");
assert(ex4.state === "RETEST_CONFIRMED", `Test 4: expected state RETEST_CONFIRMED, got ${ex4.state}`);
console.log("✅ TEST 4 PASSED: Retest without Full Trigger Readiness");

// ------------------------------------------------------------
// TEST 5: Bullish Structural Invalidation Placement
// ------------------------------------------------------------
const ex5 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24301,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("RETEST_CONFIRMED", "BULLISH", 24300),
});
// invBuffer = clamp(10 * 0.6, 4, 15) = 6.0 pts -> invalidation = 24300 - 6 = 24294
assert(ex5.invalidationPrice === 24294, `Test 5: expected 24294, got ${ex5.invalidationPrice}`);
console.log("✅ TEST 5 PASSED: Bullish Structural Invalidation");

// ------------------------------------------------------------
// TEST 6: Bearish Structural Invalidation Placement
// ------------------------------------------------------------
const ex6 = calculateExecutionPlan({
  direction: "SHORT",
  currentPrice: 24099,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("RETEST_CONFIRMED", "BEARISH", 24100),
});
// invBuffer = 6.0 pts -> invalidation = 24100 + 6 = 24106
assert(ex6.invalidationPrice === 24106, `Test 6: expected 24106, got ${ex6.invalidationPrice}`);
console.log("✅ TEST 6 PASSED: Bearish Structural Invalidation");

// ------------------------------------------------------------
// TEST 7: ATR-Normalized Invalidation (High Volatility ATR=20)
// ------------------------------------------------------------
const ex7 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24300,
  atr: 20.0,
  breakoutRetest: makeBreakoutResult("RETEST_CONFIRMED", "BULLISH", 24300),
});
// invBuffer = clamp(20 * 0.6, 4, 15) = 12.0 pts -> invalidation = 24300 - 12 = 24288
assert(ex7.invalidationPrice === 24288, `Test 7: expected 24288, got ${ex7.invalidationPrice}`);
console.log("✅ TEST 7 PASSED: ATR-Normalized Invalidation");

// ------------------------------------------------------------
// TEST 8: Insufficient ATR / History Fallback
// ------------------------------------------------------------
const ex8 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24300,
  atr: null, // missing ATR
  breakoutRetest: makeBreakoutResult("RETEST_CONFIRMED", "BULLISH", 24300),
});
assert(ex8.risk > 0, "Test 8: safe fallback ATR produces positive risk");
console.log("✅ TEST 8 PASSED: Insufficient ATR Fallback Handled");

// ------------------------------------------------------------
// TEST 9: Insufficient Structural Data (Missing current price)
// ------------------------------------------------------------
const ex9 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: null,
  atr: 10.0,
});
assert(ex9.state === "WAIT", "Test 9: expected WAIT on missing current price");
console.log("✅ TEST 9 PASSED: Insufficient Structural Data Handled");

// ------------------------------------------------------------
// TEST 10: Invalid / Non-Positive Risk Clamped to WAIT
// Explicit invalidation above entry for LONG
// ------------------------------------------------------------
const ex10 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24300,
  atr: 10.0,
  explicitInvalidation: 24350, // invalidation is ABOVE entry
});
assert(ex10.state === "WAIT", "Test 10: invalid stop placement must return WAIT");
console.log("✅ TEST 10 PASSED: Invalid Risk Handled Safely");

// ------------------------------------------------------------
// TEST 11: Target Behind Entry Guard
// ------------------------------------------------------------
const ex11 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24300,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("RETEST_CONFIRMED", "BULLISH", 24300),
});
assert(ex11.target1! > ex11.entryPrice!, "Test 11: LONG Target 1 must be strictly above entry");
assert(ex11.target2! > ex11.target1!, "Test 11: LONG Target 2 must be strictly above Target 1");
console.log("✅ TEST 11 PASSED: Target Alignment Guarded");

// ------------------------------------------------------------
// TEST 12: Poor Risk/Reward Prevention
// ------------------------------------------------------------
assert(ex1.riskReward1 >= 1.5, "Test 12: minimum R:R is 1.5");
assert(ex1.riskReward2 >= 2.5, "Test 12: Target 2 R:R is 2.5");
console.log("✅ TEST 12 PASSED: Risk/Reward Enforced");

// ------------------------------------------------------------
// TEST 13: Stale Data Immediately Invalidates Execution Plan
// ------------------------------------------------------------
const ex13 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24300,
  atr: 10.0,
  freshness: {
    status: "STALE",
    ageSeconds: 25,
    spotFreshness: "STALE",
    optionFreshness: "STALE",
    isActionable: false,
    reason: "Stale data test",
  },
  trigger: makeTriggerResult(true, 24300),
});
assert(ex13.isExecutable === false, "Test 13: stale data must not be executable");
assert(ex13.state === "INVALIDATED", `Test 13: expected INVALIDATED, got ${ex13.state}`);
console.log("✅ TEST 13 PASSED: Stale Data Invalidation");

// ------------------------------------------------------------
// TEST 14: Data-Not-Ready Invalidation
// ------------------------------------------------------------
const ex14 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24300,
  atr: 10.0,
  hasHardInvalidation: true,
});
assert(ex14.isExecutable === false, "Test 14: hard invalidation must block execution");
assert(ex14.state === "INVALIDATED", "Test 14: expected INVALIDATED");
console.log("✅ TEST 14 PASSED: Data-Not-Ready Invalidation");

// ------------------------------------------------------------
// TEST 15: Critical Gate Failure
// ------------------------------------------------------------
const ex15 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24300,
  atr: 10.0,
  hasHardInvalidation: true,
  trigger: makeTriggerResult(true, 24300),
});
assert(ex15.isExecutable === false, "Test 15: critical gate failure must override trigger readiness");
console.log("✅ TEST 15 PASSED: Critical Gate Failure Override");

// ------------------------------------------------------------
// TEST 16: Opposing Structure Invalidation
// ------------------------------------------------------------
const ex16 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24300,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("NO_BREAKOUT", "NONE", 24300),
});
assert(ex16.isExecutable === false, "Test 16: no breakout means not executable");
console.log("✅ TEST 16 PASSED: Opposing Structure Invalidation");

// ------------------------------------------------------------
// TEST 17: Bullish Reversal Handling
// ------------------------------------------------------------
const ex17 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24305,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("RESUMPTION_CONFIRMED", "BULLISH", 24300),
  trigger: makeTriggerResult(true, 24300),
});
assert(ex17.isExecutable === true, "Test 17: resumption confirmed is executable");
assert(ex17.state === "EXECUTION_READY", "Test 17: state is EXECUTION_READY");
console.log("✅ TEST 17 PASSED: Bullish Reversal / Resumption");

// ------------------------------------------------------------
// TEST 18: Bearish Reversal Handling
// ------------------------------------------------------------
const ex18 = calculateExecutionPlan({
  direction: "SHORT",
  currentPrice: 24095,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("RESUMPTION_CONFIRMED", "BEARISH", 24100),
  trigger: { ...makeTriggerResult(true, 24100), direction: "SHORT" },
});
assert(ex18.isExecutable === true, "Test 18: bearish resumption confirmed is executable");
assert(ex18.state === "EXECUTION_READY", "Test 18: state is EXECUTION_READY");
console.log("✅ TEST 18 PASSED: Bearish Reversal / Resumption");

// ------------------------------------------------------------
// TEST 19: Same-Snapshot Determinism (Repeated evaluations produce identical levels)
// ------------------------------------------------------------
const input19: SniperExecutionInput = {
  direction: "LONG",
  currentPrice: 24302,
  atr: 10.0,
  breakoutRetest: makeBreakoutResult("RETEST_CONFIRMED", "BULLISH", 24300),
  trigger: makeTriggerResult(true, 24300),
};
const runA = calculateExecutionPlan(input19);
const runB = calculateExecutionPlan(input19);
assert(runA.entryPrice === runB.entryPrice, "Test 19: entryPrice deterministic");
assert(runA.stopLoss === runB.stopLoss, "Test 19: stopLoss deterministic");
assert(runA.target1 === runB.target1, "Test 19: target1 deterministic");
assert(runA.risk === runB.risk, "Test 19: risk deterministic");
console.log("✅ TEST 19 PASSED: Same-Snapshot Determinism Verified");

// ------------------------------------------------------------
// TEST 20: Existing Neutral Market Remains WAIT
// ------------------------------------------------------------
const ex20 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24300,
  atr: 10.0,
  breakoutRetest: null,
  trigger: null,
});
assert(ex20.state === "WAIT", "Test 20: neutral market remains WAIT");
assert(ex20.isExecutable === false, "Test 20: neutral market not executable");
console.log("✅ TEST 20 PASSED: Existing Neutral Market Remains WAIT");

console.log("============================================================");
console.log("✅ ALL 20 STEP 44 SNIPER EXECUTION & INVALIDATION TESTS PASSED");
console.log("============================================================");
