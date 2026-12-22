import { describe, it } from "vitest";
import { calculateOptionExecutionPlan } from "./optionExecutionEngine";
import type { SniperExecutionResult } from "./sniperExecutionEngine";
import type { OiRow } from "../types";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function makeSpotPlan(
  state: SniperExecutionResult["state"],
  risk: number = 12.0
): SniperExecutionResult {
  return {
    state,
    isExecutable: state === "EXECUTION_READY",
    direction: "LONG",
    structuralLevel: 24300,
    entryPrice: 24302,
    entryLow: 24298,
    entryHigh: 24305,
    invalidationPrice: 24290,
    stopLoss: 24290,
    risk,
    target1: 24320,
    target2: 24332,
    reward1: 18,
    reward2: 30,
    riskReward1: 1.5,
    riskReward2: 2.5,
    reason: "Test spot plan",
  };
}

function makeOptionRow(
  strike: number,
  optionType: "CE" | "PE",
  ltp: number,
  volume: number = 50000
): OiRow {
  return {
    strike,
    optionType,
    token: `${strike}_${optionType}`,
    ltp,
    oi: 100000,
    volume,
    vwap10m: ltp - 1.0,
    instant: { priceChange: 1.0, oiChange: 0, signal: "LONG_BUILDUP" },
    oneMin: { priceChange: 1.0, oiChange: 0, signal: "LONG_BUILDUP" },
    fiveMin: { priceChange: 2.0, oiChange: 0, signal: "LONG_BUILDUP" },
    oiChange: 0,
    oiChangePct: 0,
    oiAcceleration: 0,
    oiTrend: "STEADY",
    oiStrength: "MODERATE",
    oiPersistence: "MODERATE",
    oiPersistenceScore: 75,
    relativeVolume: "NORMAL",
    volumeRatio: 1.0,
    oiEvent: {
      event: "NONE",
      strength: "NORMAL",
      confidence: 0,
      priceChange: 0,
      priceChangePct: 0,
      oiChange: 0,
      oiChangePct: 0,
      volumeChange: 0,
      volumeRatio: 1.0,
      reason: "none",
    },
  };
}

describe("optionExecutionEngine", () => {
  it("passes all 20 Step 47C option-buyer execution tests", () => {
console.log("============================================================");
console.log("PAVAN AI — STEP 47C OPTION-BUYER EXECUTION ENGINE TESTS");
console.log("============================================================");

// ------------------------------------------------------------
// TEST 1: Bullish ATM CE Execution Plan
// ------------------------------------------------------------
const rows1 = [
  makeOptionRow(24300, "CE", 150.0),
  makeOptionRow(24300, "PE", 140.0),
];
const opt1 = calculateOptionExecutionPlan({
  direction: "LONG",
  spotPrice: 24302,
  atmStrike: 24300,
  rows: rows1,
  spotExecutionPlan: makeSpotPlan("EXECUTION_READY", 16.0), // Spot risk 16 -> BaseRisk = 8
});
assert(opt1.isExecutable === true, "Test 1: expected isExecutable true");
assert(opt1.contract === "NIFTY 24300 CE", "Test 1: expected NIFTY 24300 CE");
assert(opt1.optionEntry === 150.0, "Test 1: expected entry 150.0");
assert(opt1.optionRisk === 12.0, `Test 1: BaseRisk 8 clamped to MinRisk (max(6, 0.08*150=12)) = 12, got ${opt1.optionRisk}`);
assert(opt1.optionStopLoss === 138.0, "Test 1: expected SL = 150 - 12 = 138.0");
assert(opt1.target1 === 168.0, "Test 1: T1 = 150 + 1.5*12 = 168.0");
assert(opt1.target2 === 180.0, "Test 1: T2 = 150 + 2.5*12 = 180.0");
assert(opt1.riskReward1 === 1.5, "Test 1: R1 is 1.5");
assert(opt1.riskReward2 === 2.5, "Test 1: R2 is 2.5");
console.log("✅ TEST 1 PASSED: Bullish ATM CE Execution Plan");

// ------------------------------------------------------------
// TEST 2: Bearish ATM PE Execution Plan
// ------------------------------------------------------------
const rows2 = [
  makeOptionRow(24300, "CE", 140.0),
  makeOptionRow(24300, "PE", 160.0),
];
const opt2 = calculateOptionExecutionPlan({
  direction: "SHORT",
  spotPrice: 24298,
  atmStrike: 24300,
  rows: rows2,
  spotExecutionPlan: { ...makeSpotPlan("EXECUTION_READY", 20.0), direction: "SHORT" }, // Spot risk 20 -> BaseRisk = 10
});
assert(opt2.isExecutable === true, "Test 2: expected isExecutable true");
assert(opt2.contract === "NIFTY 24300 PE", "Test 2: expected NIFTY 24300 PE");
assert(opt2.optionEntry === 160.0, "Test 2: entry 160.0");
// MinRisk = max(6, 0.08*160 = 12.8) = 12.8, MaxRisk = min(30, 0.35*160=56) = 30 -> OptionRisk = 12.8
assert(opt2.optionRisk === 12.8, `Test 2: expected 12.8, got ${opt2.optionRisk}`);
assert(opt2.optionStopLoss === 147.2, "Test 2: SL = 160 - 12.8 = 147.2");
console.log("✅ TEST 2 PASSED: Bearish ATM PE Execution Plan");

// ------------------------------------------------------------
// TEST 3: BaseRisk Below MinRisk Clamped Safely
// Spot risk = 6 -> BaseRisk = 3. MinRisk = max(6, 0.08*100 = 8) = 8.
// ------------------------------------------------------------
const rows3 = [makeOptionRow(24300, "CE", 100.0)];
const opt3 = calculateOptionExecutionPlan({
  direction: "LONG",
  spotPrice: 24300,
  atmStrike: 24300,
  rows: rows3,
  spotExecutionPlan: makeSpotPlan("EXECUTION_READY", 6.0),
});
assert(opt3.optionRisk === 8.0, `Test 3: expected clamped to MinRisk 8.0, got ${opt3.optionRisk}`);
console.log("✅ TEST 3 PASSED: BaseRisk Below MinRisk Clamped Safely");

// ------------------------------------------------------------
// TEST 4: BaseRisk Above MaxRisk Clamped Safely
// Spot risk = 80 -> BaseRisk = 40. MaxRisk = min(30, 0.35*100=35) = 30.
// ------------------------------------------------------------
const rows4 = [makeOptionRow(24300, "CE", 100.0)];
const opt4 = calculateOptionExecutionPlan({
  direction: "LONG",
  spotPrice: 24300,
  atmStrike: 24300,
  rows: rows4,
  spotExecutionPlan: makeSpotPlan("EXECUTION_READY", 80.0),
});
assert(opt4.optionRisk === 30.0, `Test 4: expected clamped to MaxRisk 30.0, got ${opt4.optionRisk}`);
console.log("✅ TEST 4 PASSED: BaseRisk Above MaxRisk Clamped Safely");

// ------------------------------------------------------------
// TEST 5: MinRisk 8% Percentage Scaling on High Premium Option (LTP = 300)
// BaseRisk = 10. MinRisk = max(6, 0.08*300 = 24) = 24.
// ------------------------------------------------------------
const rows5 = [makeOptionRow(24300, "CE", 300.0)];
const opt5 = calculateOptionExecutionPlan({
  direction: "LONG",
  spotPrice: 24300,
  atmStrike: 24300,
  rows: rows5,
  spotExecutionPlan: makeSpotPlan("EXECUTION_READY", 20.0),
});
assert(opt5.optionRisk === 24.0, `Test 5: expected 24.0, got ${opt5.optionRisk}`);
console.log("✅ TEST 5 PASSED: MinRisk 8% Percentage Scaling");

// ------------------------------------------------------------
// TEST 6: MaxRisk 35% Percentage Scaling on Low Premium Option (LTP = 50)
// BaseRisk = 25. MaxRisk = min(30, 0.35*50 = 17.5) = 17.5.
// ------------------------------------------------------------
const rows6 = [makeOptionRow(24300, "CE", 50.0)];
const opt6 = calculateOptionExecutionPlan({
  direction: "LONG",
  spotPrice: 24300,
  atmStrike: 24300,
  rows: rows6,
  spotExecutionPlan: makeSpotPlan("EXECUTION_READY", 50.0),
});
assert(opt6.optionRisk === 17.5, `Test 6: expected 17.5, got ${opt6.optionRisk}`);
assert(opt6.optionStopLoss === 32.5, "Test 6: SL = 50 - 17.5 = 32.5");
console.log("✅ TEST 6 PASSED: MaxRisk 35% Percentage Scaling");

// ------------------------------------------------------------
// TEST 7: Target 1 Exact 1.5R Calculation
// ------------------------------------------------------------
assert(opt1.target1 === Number((opt1.optionEntry! + opt1.optionRisk * 1.5).toFixed(2)), "Test 7: Target 1 exact 1.5R");
console.log("✅ TEST 7 PASSED: Target 1 Exact 1.5R");

// ------------------------------------------------------------
// TEST 8: Target 2 Exact 2.5R Calculation
// ------------------------------------------------------------
assert(opt1.target2 === Number((opt1.optionEntry! + opt1.optionRisk * 2.5).toFixed(2)), "Test 8: Target 2 exact 2.5R");
console.log("✅ TEST 8 PASSED: Target 2 Exact 2.5R");

// ------------------------------------------------------------
// TEST 9: Option Stop Loss Strictly Positive Guard
// ------------------------------------------------------------
assert(opt1.optionStopLoss! > 0, "Test 9: option SL strictly positive");
assert(opt1.optionStopLoss! < opt1.optionEntry!, "Test 9: option SL strictly below entry");
console.log("✅ TEST 9 PASSED: Option SL Strictly Positive Guard");

// ------------------------------------------------------------
// TEST 10: Low Premium Option with Stop Loss <= 0 Handled Safely
// Option LTP = 4.0, MinRisk = 6 -> SL = 4 - 6 = -2 -> non-positive SL
// ------------------------------------------------------------
const rows10 = [makeOptionRow(24300, "CE", 4.0)];
const opt10 = calculateOptionExecutionPlan({
  direction: "LONG",
  spotPrice: 24300,
  atmStrike: 24300,
  rows: rows10,
  spotExecutionPlan: makeSpotPlan("EXECUTION_READY", 12.0),
});
assert(opt10.state === "WAIT", "Test 10: non-positive SL must result in WAIT");
assert(opt10.isExecutable === false, "Test 10: not executable");
console.log("✅ TEST 10 PASSED: Low Premium Non-Positive SL Guarded");

// ------------------------------------------------------------
// TEST 11: Missing ATM CE Option Row
// ------------------------------------------------------------
const rows11 = [makeOptionRow(24300, "PE", 150.0)]; // CE missing
const opt11 = calculateOptionExecutionPlan({
  direction: "LONG",
  spotPrice: 24300,
  atmStrike: 24300,
  rows: rows11,
  spotExecutionPlan: makeSpotPlan("EXECUTION_READY"),
});
assert(opt11.state === "WAIT", "Test 11: missing CE must result in WAIT");
assert(opt11.isExecutable === false, "Test 11: not executable");
console.log("✅ TEST 11 PASSED: Missing ATM CE Handled Safely");

// ------------------------------------------------------------
// TEST 12: Missing ATM PE Option Row
// ------------------------------------------------------------
const rows12 = [makeOptionRow(24300, "CE", 150.0)]; // PE missing
const opt12 = calculateOptionExecutionPlan({
  direction: "SHORT",
  spotPrice: 24300,
  atmStrike: 24300,
  rows: rows12,
  spotExecutionPlan: makeSpotPlan("EXECUTION_READY"),
});
assert(opt12.state === "WAIT", "Test 12: missing PE must result in WAIT");
console.log("✅ TEST 12 PASSED: Missing ATM PE Handled Safely");

// ------------------------------------------------------------
// TEST 13: Stale Option Data Immediately Invalidates
// ------------------------------------------------------------
const opt13 = calculateOptionExecutionPlan({
  direction: "LONG",
  spotPrice: 24300,
  atmStrike: 24300,
  rows: rows1,
  spotExecutionPlan: makeSpotPlan("EXECUTION_READY"),
  freshness: {
    status: "STALE",
    ageSeconds: 20,
    spotFreshness: "STALE",
    optionFreshness: "STALE",
    isActionable: false,
    reason: "Stale data test",
  },
});
assert(opt13.state === "INVALIDATED", "Test 13: stale data must produce INVALIDATED");
assert(opt13.isExecutable === false, "Test 13: not executable");
console.log("✅ TEST 13 PASSED: Stale Option Data Invalidation");

// ------------------------------------------------------------
// TEST 14: Zero Volume Option Handled Safely
// ------------------------------------------------------------
const rows14 = [makeOptionRow(24300, "CE", 150.0, 0)]; // volume = 0
const opt14 = calculateOptionExecutionPlan({
  direction: "LONG",
  spotPrice: 24300,
  atmStrike: 24300,
  rows: rows14,
  spotExecutionPlan: makeSpotPlan("EXECUTION_READY"),
});
assert(opt14.state === "WAIT", "Test 14: zero volume must result in WAIT");
console.log("✅ TEST 14 PASSED: Zero Volume Option Handled Safely");

// ------------------------------------------------------------
// TEST 15: Invalid / Non-Positive LTP Handled Safely
// ------------------------------------------------------------
const rows15 = [makeOptionRow(24300, "CE", -5.0)];
const opt15 = calculateOptionExecutionPlan({
  direction: "LONG",
  spotPrice: 24300,
  atmStrike: 24300,
  rows: rows15,
  spotExecutionPlan: makeSpotPlan("EXECUTION_READY"),
});
assert(opt15.state === "WAIT", "Test 15: invalid LTP must result in WAIT");
console.log("✅ TEST 15 PASSED: Invalid LTP Handled Safely");

// ------------------------------------------------------------
// TEST 16: Underlying Direction Unconfirmed (Neutral) -> WAIT
// ------------------------------------------------------------
const opt16 = calculateOptionExecutionPlan({
  direction: null,
  spotPrice: 24300,
  atmStrike: 24300,
  rows: rows1,
  spotExecutionPlan: null,
});
assert(opt16.state === "WAIT", "Test 16: neutral direction must result in WAIT");
assert(opt16.contract === null, "Test 16: no contract selected");
console.log("✅ TEST 16 PASSED: Neutral Direction Handled Safely");

// ------------------------------------------------------------
// TEST 17: Trigger Waiting for Retest -> WAITING_FOR_RETEST
// ------------------------------------------------------------
const opt17 = calculateOptionExecutionPlan({
  direction: "LONG",
  spotPrice: 24300,
  atmStrike: 24300,
  rows: rows1,
  spotExecutionPlan: makeSpotPlan("WAITING_FOR_RETEST"),
  isTriggerReady: false,
});
assert(opt17.state === "WAITING_FOR_RETEST", "Test 17: WAITING_FOR_RETEST state preserved");
assert(opt17.isExecutable === false, "Test 17: not executable");
console.log("✅ TEST 17 PASSED: Trigger Waiting for Retest");

// ------------------------------------------------------------
// TEST 18: Retest Confirmed Waiting for Resumption -> RETEST_CONFIRMED
// ------------------------------------------------------------
const opt18 = calculateOptionExecutionPlan({
  direction: "LONG",
  spotPrice: 24300,
  atmStrike: 24300,
  rows: rows1,
  spotExecutionPlan: makeSpotPlan("RETEST_CONFIRMED"),
  isTriggerReady: false,
});
assert(opt18.state === "RETEST_CONFIRMED", "Test 18: RETEST_CONFIRMED state preserved");
assert(opt18.isExecutable === false, "Test 18: not executable");
console.log("✅ TEST 18 PASSED: Retest Confirmed State Handled");

// ------------------------------------------------------------
// TEST 19: Invalidated Underlying Execution -> INVALIDATED
// ------------------------------------------------------------
const opt19 = calculateOptionExecutionPlan({
  direction: "LONG",
  spotPrice: 24300,
  atmStrike: 24300,
  rows: rows1,
  spotExecutionPlan: makeSpotPlan("INVALIDATED"),
});
assert(opt19.state === "INVALIDATED", "Test 19: INVALIDATED state preserved");
assert(opt19.isExecutable === false, "Test 19: not executable");
console.log("✅ TEST 19 PASSED: Invalidated Underlying State Handled");

// ------------------------------------------------------------
// TEST 20: Same-Snapshot Determinism (Repeated evaluations produce identical levels)
// ------------------------------------------------------------
const runA = calculateOptionExecutionPlan({
  direction: "LONG",
  spotPrice: 24302,
  atmStrike: 24300,
  rows: rows1,
  spotExecutionPlan: makeSpotPlan("EXECUTION_READY", 16.0),
});
const runB = calculateOptionExecutionPlan({
  direction: "LONG",
  spotPrice: 24302,
  atmStrike: 24300,
  rows: rows1,
  spotExecutionPlan: makeSpotPlan("EXECUTION_READY", 16.0),
});
assert(runA.optionEntry === runB.optionEntry, "Test 20: optionEntry deterministic");
assert(runA.optionStopLoss === runB.optionStopLoss, "Test 20: optionStopLoss deterministic");
assert(runA.target1 === runB.target1, "Test 20: target1 deterministic");
assert(runA.optionRisk === runB.optionRisk, "Test 20: optionRisk deterministic");
console.log("✅ TEST 20 PASSED: Same-Snapshot Determinism Verified");

console.log("============================================================");
console.log("✅ ALL 20 STEP 47C OPTION-BUYER EXECUTION TESTS PASSED");
console.log("============================================================");

  });
});
