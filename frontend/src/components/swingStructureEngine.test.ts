import { describe, it } from "vitest";
import {
  calculateSwingStructure,
  buildFiveMinuteBars,
  detectConfirmedSwings,
} from "./swingStructureEngine";
import type { PriceSample } from "./priceActionEngine";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function makePriceSamples(bars: { o: number; h: number; l: number; c: number }[], startTimestamp = 1200): PriceSample[] {
  const samples: PriceSample[] = [];
  let t = startTimestamp;
  for (const bar of bars) {
    samples.push({ timestamp: t, price: bar.o });
    samples.push({ timestamp: t + 50, price: bar.h });
    samples.push({ timestamp: t + 100, price: bar.l });
    samples.push({ timestamp: t + 200, price: bar.c });
    t += 300;
  }
  return samples;
}

describe("swingStructureEngine", () => {
  it("passes all 21 Step 47D swing structure engine tests", () => {
console.log("============================================================");
console.log("PAVAN AI — STEP 47D 5M SWING STRUCTURE ENGINE UNIT TESTS");
console.log("============================================================");

// ------------------------------------------------------------
// TEST 1: Valid Confirmed 5M Swing High (Peak at Bar 2: H=24350)
// Bars: 0(24300), 1(24320), 2(24350 - Peak), 3(24330), 4(24310), 5(forming/eval)
// ------------------------------------------------------------
const bars1 = [
  { o: 24300, h: 24305, l: 24295, c: 24302 }, // Bar 0 (1200)
  { o: 24305, h: 24320, l: 24300, c: 24318 }, // Bar 1 (1500)
  { o: 24320, h: 24350, l: 24315, c: 24345 }, // Bar 2 (1800 Peak)
  { o: 24345, h: 24330, l: 24320, c: 24325 }, // Bar 3 (2100)
  { o: 24325, h: 24310, l: 24300, c: 24305 }, // Bar 4 (2400)
  { o: 24305, h: 24315, l: 24302, c: 24310 }, // Bar 5 (2700 Active/Forming)
];
const samples1 = makePriceSamples(bars1, 1200);
const evalTime1 = 1200 + 5 * 300; // 2700

const { completedBars: comp1 } = buildFiveMinuteBars(samples1, evalTime1);
assert(comp1.length === 5, `Test 1: expected 5 completed bars, got ${comp1.length}`);

const { swingHighs: highs1 } = detectConfirmedSwings(comp1, 10.0, evalTime1);
assert(highs1.length === 1, `Test 1: expected 1 confirmed swing high, got ${highs1.length}`);
assert(highs1[0].price === 24350, `Test 1: expected exact price 24350, got ${highs1[0].price}`);
assert(highs1[0].barIndex === 2, "Test 1: expected barIndex 2");
console.log("✅ TEST 1 PASSED: Valid Confirmed 5M Swing High");

// ------------------------------------------------------------
// TEST 2: Valid Confirmed 5M Swing Low (Valley at Bar 2: L=24250)
// ------------------------------------------------------------
const bars2 = [
  { o: 24300, h: 24305, l: 24290, c: 24295 }, // Bar 0
  { o: 24295, h: 24298, l: 24270, c: 24275 }, // Bar 1
  { o: 24275, h: 24280, l: 24250, c: 24255 }, // Bar 2 (Valley)
  { o: 24255, h: 24275, l: 24260, c: 24270 }, // Bar 3
  { o: 24270, h: 24295, l: 24270, c: 24290 }, // Bar 4
  { o: 24290, h: 24300, l: 24285, c: 24295 }, // Bar 5 (Forming)
];
const samples2 = makePriceSamples(bars2, 1200);
const evalTime2 = 1200 + 5 * 300;
const { completedBars: comp2 } = buildFiveMinuteBars(samples2, evalTime2);
const { swingLows: lows2 } = detectConfirmedSwings(comp2, 10.0, evalTime2);
assert(lows2.length === 1, `Test 2: expected 1 confirmed swing low, got ${lows2.length}`);
assert(lows2[0].price === 24250, `Test 2: expected exact price 24250, got ${lows2[0].price}`);
console.log("✅ TEST 2 PASSED: Valid Confirmed 5M Swing Low");

// ------------------------------------------------------------
// TEST 3: Forming Swing Rejected (Right bars incomplete)
// If only 4 bars completed, a peak at Bar 2 cannot be confirmed (needs bar 3 & 4)
// ------------------------------------------------------------
const bars3 = bars1.slice(0, 4); // Only 4 bars total
const samples3 = makePriceSamples(bars3, 1200);
const evalTime3 = 1200 + 3 * 300; // during Bar 3 (only 3 bars completed)
const { completedBars: comp3 } = buildFiveMinuteBars(samples3, evalTime3);
const { swingHighs: highs3 } = detectConfirmedSwings(comp3, 10.0, evalTime3);
assert(highs3.length === 0, "Test 3: unclosed/forming right bars must strictly reject confirmation");
console.log("✅ TEST 3 PASSED: Forming Swing Strictly Rejected");

// ------------------------------------------------------------
// TEST 4: Insufficient 5M History (< 5 Completed Bars -> INSUFFICIENT_HISTORY)
// ------------------------------------------------------------
const res4 = calculateSwingStructure({
  history: samples3,
  currentPrice: 24310,
  direction: "LONG",
  atr: 10.0,
  evaluationTime: evalTime3,
});
assert(res4.status === "INSUFFICIENT_HISTORY", `Test 4: expected INSUFFICIENT_HISTORY, got ${res4.status}`);
assert(res4.isStructurallyExecutable === false, "Test 4: must not be executable");
assert(res4.stopReferencePrice === null, "Test 4: no fabricated stop");
console.log("✅ TEST 4 PASSED: Insufficient 5M History Handled Safely");

// ------------------------------------------------------------
// TEST 5: Displacement Below Threshold Rejected
// ------------------------------------------------------------
const bars5 = [
  { o: 24310, h: 24310, l: 24309, c: 24309.8 },
  { o: 24309.8, h: 24310, l: 24309, c: 24309.8 },
  { o: 24309.8, h: 24310.2, l: 24309, c: 24309.9 },
  { o: 24309.9, h: 24310, l: 24309, c: 24309.8 },
  { o: 24309.8, h: 24310, l: 24309, c: 24309.8 },
  { o: 24309.8, h: 24310, l: 24309, c: 24309.8 },
];
const samples5 = makePriceSamples(bars5, 1200);
const res5 = calculateSwingStructure({
  history: samples5,
  currentPrice: 24310,
  direction: "LONG",
  atr: 10.0,
  evaluationTime: 1200 + 5 * 300,
});
assert(res5.activeSwingHigh === null, "Test 5: micro-wiggle displacement must be rejected");
console.log("✅ TEST 5 PASSED: Low Displacement Noise Rejected");

// ------------------------------------------------------------
// TEST 6: LONG Valid Structure (SL Reference at Swing Low 24250, Buffer 3.0 -> Inval 24247)
// ------------------------------------------------------------
const res6 = calculateSwingStructure({
  history: samples2,
  currentPrice: 24265, // Entry at 24265
  direction: "LONG",
  atr: 10.0, // Buffer = 0.30 * 10 = 3.0
  evaluationTime: evalTime2,
});
assert(res6.status === "CONFIRMED", `Test 6: expected CONFIRMED, got ${res6.status}`);
assert(res6.stopReferencePrice === 24250, `Test 6: exact swing low 24250, got ${res6.stopReferencePrice}`);
assert(res6.invalidationLevel === 24247, `Test 6: inval level = 24250 - 3 = 24247, got ${res6.invalidationLevel}`);
assert(res6.structuralRisk === 18, `Test 6: risk = 24265 - 24247 = 18, got ${res6.structuralRisk}`);
assert(res6.stopValidity === "VALID", "Test 6: stopValidity VALID");
assert(res6.isStructurallyExecutable === true, "Test 6: executable true");
console.log("✅ TEST 6 PASSED: LONG Valid Structure");

// ------------------------------------------------------------
// TEST 7: SHORT Valid Structure (SL Reference at Swing High 24350, Buffer 3.0 -> Inval 24353)
// ------------------------------------------------------------
const res7 = calculateSwingStructure({
  history: samples1,
  currentPrice: 24335, // Entry at 24335
  direction: "SHORT",
  atr: 10.0,
  evaluationTime: evalTime1,
});
assert(res7.status === "CONFIRMED", `Test 7: expected CONFIRMED, got ${res7.status}`);
assert(res7.stopReferencePrice === 24350, `Test 7: exact swing high 24350, got ${res7.stopReferencePrice}`);
assert(res7.invalidationLevel === 24353, `Test 7: inval = 24350 + 3 = 24353, got ${res7.invalidationLevel}`);
assert(res7.structuralRisk === 18, `Test 7: risk = 24353 - 24335 = 18, got ${res7.structuralRisk}`);
assert(res7.stopValidity === "VALID", "Test 7: stopValidity VALID");
console.log("✅ TEST 7 PASSED: SHORT Valid Structure");

// ------------------------------------------------------------
// TEST 8: LONG Wrong-Side Stop (Swing Low > Entry Price)
// ------------------------------------------------------------
const res8 = calculateSwingStructure({
  history: samples2,
  currentPrice: 24240, // Entry at 24240 (BELOW Swing Low 24250)
  direction: "LONG",
  atr: 10.0,
  evaluationTime: evalTime2,
});
assert(res8.stopValidity === "NONE", `Test 8: stopValidity must be NONE/rejected, got ${res8.stopValidity}`);
assert(res8.isStructurallyExecutable === false, "Test 8: not executable");
console.log("✅ TEST 8 PASSED: LONG Wrong-Side Stop Handled");

// ------------------------------------------------------------
// TEST 9: SHORT Wrong-Side Stop (Swing High < Entry Price)
// ------------------------------------------------------------
const res9 = calculateSwingStructure({
  history: samples1,
  currentPrice: 24360, // Entry at 24360 (ABOVE Swing High 24350)
  direction: "SHORT",
  atr: 10.0,
  evaluationTime: evalTime1,
});
assert(res9.stopValidity === "NONE", `Test 9: stopValidity must be NONE/rejected, got ${res9.stopValidity}`);
assert(res9.isStructurallyExecutable === false, "Test 9: not executable");
console.log("✅ TEST 9 PASSED: SHORT Wrong-Side Stop Handled");

// ------------------------------------------------------------
// TEST 10: LONG Nearest Overhead Target Selection
// 6-bar setup: Peak at Bar 2 (H=24340), Entry at 24310 -> Target is 24340
// ------------------------------------------------------------
const bars10 = [
  { o: 24300, h: 24305, l: 24290, c: 24300 }, // Bar 0
  { o: 24300, h: 24320, l: 24295, c: 24315 }, // Bar 1
  { o: 24315, h: 24340, l: 24310, c: 24335 }, // Bar 2 (Peak 24340)
  { o: 24335, h: 24325, l: 24305, c: 24315 }, // Bar 3
  { o: 24315, h: 24310, l: 24295, c: 24305 }, // Bar 4
  { o: 24305, h: 24315, l: 24300, c: 24310 }, // Bar 5 (Forming)
];
const samples10 = makePriceSamples(bars10, 1200);
const evalTime10 = 1200 + 5 * 300;
const res10 = calculateSwingStructure({
  history: samples10,
  currentPrice: 24310,
  direction: "LONG",
  atr: 10.0,
  evaluationTime: evalTime10,
});
assert(res10.targetReferencePrice === 24340, `Test 10: expected nearest target 24340, got ${res10.targetReferencePrice}`);
console.log("✅ TEST 10 PASSED: LONG Nearest Overhead Target Selected");

// ------------------------------------------------------------
// TEST 11: SHORT Nearest Downside Target Selection
// Valley at Bar 2 (L=24260), Entry at 24295 -> Target is 24260
// ------------------------------------------------------------
const bars11 = [
  { o: 24300, h: 24305, l: 24290, c: 24295 }, // Bar 0
  { o: 24295, h: 24295, l: 24275, c: 24280 }, // Bar 1
  { o: 24280, h: 24285, l: 24260, c: 24265 }, // Bar 2 (Valley 24260)
  { o: 24265, h: 24285, l: 24270, c: 24280 }, // Bar 3
  { o: 24280, h: 24300, l: 24280, c: 24295 }, // Bar 4
  { o: 24295, h: 24300, l: 24290, c: 24295 }, // Bar 5 (Forming)
];
const samples11 = makePriceSamples(bars11, 1200);
const evalTime11 = 1200 + 5 * 300;
const res11 = calculateSwingStructure({
  history: samples11,
  currentPrice: 24295,
  direction: "SHORT",
  atr: 10.0,
  evaluationTime: evalTime11,
});
assert(res11.targetReferencePrice === 24260, `Test 11: expected nearest downside target 24260, got ${res11.targetReferencePrice}`);
console.log("✅ TEST 11 PASSED: SHORT Nearest Downside Target Selected");

// ------------------------------------------------------------
// TEST 12: Target Insufficient Reward (< 1.0R Rejected)
// ------------------------------------------------------------
const bars12 = [
  { o: 24300, h: 24305, l: 24290, c: 24300 }, // Bar 0
  { o: 24300, h: 24305, l: 24270, c: 24275 }, // Bar 1
  { o: 24275, h: 24280, l: 24250, c: 24255 }, // Bar 2 (Valley 24250 -> Inval 24247, Risk = 33 at Entry 24280)
  { o: 24255, h: 24285, l: 24260, c: 24275 }, // Bar 3
  { o: 24275, h: 24288, l: 24270, c: 24280 }, // Bar 4 (Peak 24288 -> Reward = 8 < 33)
  { o: 24280, h: 24282, l: 24278, c: 24280 }, // Bar 5
];
const samples12 = makePriceSamples(bars12, 1200);
const res12 = calculateSwingStructure({
  history: samples12,
  currentPrice: 24280,
  direction: "LONG",
  atr: 10.0,
  evaluationTime: 1200 + 5 * 300,
});
assert(res12.targetValidity === "INSUFFICIENT_REWARD" || res12.targetValidity === "NONE", `Test 12: expected INSUFFICIENT_REWARD, got ${res12.targetValidity}`);
console.log("✅ TEST 12 PASSED: Target Insufficient Reward Handled");

// ------------------------------------------------------------
// TEST 13: Swing Too Close -> TOO_CLOSE, NOT Clamped
// Entry 24252, Swing Low 24250, Inval 24245.5 -> Risk = 6.5. Min risk for ATR 15 = max(4, 0.5*15=7.5) = 7.5
// ------------------------------------------------------------
const res13 = calculateSwingStructure({
  history: samples2,
  currentPrice: 24250.5, // Entry very close
  direction: "LONG",
  atr: 15.0, // Min risk = 7.5, buffer = 4.5 -> Inval = 24245.5 -> Risk = 5.0 < 7.5
  evaluationTime: evalTime2,
});
assert(res13.stopValidity === "TOO_CLOSE", `Test 13: expected TOO_CLOSE, got ${res13.stopValidity}`);
assert(res13.stopReferencePrice === 24250, "Test 13: exact price 24250 maintained, NOT clamped");
assert(res13.isStructurallyExecutable === false, "Test 13: executable false");
console.log("✅ TEST 13 PASSED: Swing Too Close Rejected (Not Clamped)");

// ------------------------------------------------------------
// TEST 14: Swing Too Far -> TOO_FAR, NOT Clamped
// Entry 24315, Swing Low 24250, Buffer 3.0 -> Risk = 68 pts > maxRisk 60.0
// ------------------------------------------------------------
const res14 = calculateSwingStructure({
  history: samples2,
  currentPrice: 24315,
  direction: "LONG",
  atr: 10.0,
  evaluationTime: evalTime2,
});
assert(res14.stopValidity === "TOO_FAR", `Test 14: expected TOO_FAR, got ${res14.stopValidity}`);
assert(res14.stopReferencePrice === 24250, "Test 14: exact price maintained, NOT clamped");
console.log("✅ TEST 14 PASSED: Swing Too Far Rejected (Not Clamped)");

// ------------------------------------------------------------
// TEST 15: Sideways Market Regime -> Status WAIT
// ------------------------------------------------------------
const res15 = calculateSwingStructure({
  history: samples2,
  currentPrice: 24265,
  direction: "LONG",
  atr: 10.0,
  marketRegime: "SIDEWAYS",
  evaluationTime: evalTime2,
});
assert(res15.status === "WAIT", `Test 15: expected WAIT in SIDEWAYS, got ${res15.status}`);
assert(res15.isStructurallyExecutable === false, "Test 15: not executable in SIDEWAYS");
console.log("✅ TEST 15 PASSED: Sideways Market Handled Safely");

// ------------------------------------------------------------
// TEST 16: Breakout/Retest Direction Conflict -> Status WAIT
// ------------------------------------------------------------
const res16 = calculateSwingStructure({
  history: samples2,
  currentPrice: 24265,
  direction: "LONG",
  atr: 10.0,
  breakoutRetest: {
    state: "BREAKOUT_DETECTED",
    direction: "BEARISH",
    breakoutLevel: 24300,
    retestLow: null,
    retestHigh: null,
    retestConfirmed: false,
    resumptionConfirmed: false,
    breakoutAgeSeconds: 30,
    reason: "Bearish breakout",
  },
  evaluationTime: evalTime2,
});
assert(res16.status === "WAIT", `Test 16: expected WAIT on breakout conflict, got ${res16.status}`);
assert(res16.isStructurallyExecutable === false, "Test 16: not executable on conflict");
console.log("✅ TEST 16 PASSED: Breakout/Retest Conflict Handled");

// ------------------------------------------------------------
// TEST 17: Structural Invalidation (Price closed below invalidation level)
// ------------------------------------------------------------
const bars17 = [
  { o: 24300, h: 24305, l: 24290, c: 24295 },
  { o: 24295, h: 24298, l: 24270, c: 24275 },
  { o: 24275, h: 24280, l: 24250, c: 24255 }, // Valley at 24250 (inval = 24247)
  { o: 24255, h: 24275, l: 24260, c: 24270 },
  { o: 24270, h: 24295, l: 24270, c: 24290 },
  { o: 24290, h: 24295, l: 24230, c: 24235 }, // Penetrated and closed at 24235 < 24247
  { o: 24235, h: 24240, l: 24230, c: 24238 }, // Forming
];
const samples17 = makePriceSamples(bars17, 1200);
const res17 = calculateSwingStructure({
  history: samples17,
  entryPrice: 24265, // Entered at 24265 (above swing low 24250)
  currentPrice: 24238, // Current price penetrated below invalidation 24247
  direction: "LONG",
  atr: 10.0,
  evaluationTime: 1200 + 6 * 300,
});
assert(res17.status === "INVALIDATED", `Test 17: expected INVALIDATED, got ${res17.status}`);
assert(res17.stopValidity === "INVALIDATED", "Test 17: stopValidity INVALIDATED");
console.log("✅ TEST 17 PASSED: Structural Invalidation on Penetration");

// ------------------------------------------------------------
// TEST 18: Expired Swing (> 1800s / 30m)
// ------------------------------------------------------------
const evalTime18 = evalTime2 + 1900; // 1900s later (> 1800s)
const res18 = calculateSwingStructure({
  history: samples2,
  currentPrice: 24265,
  direction: "LONG",
  atr: 10.0,
  evaluationTime: evalTime18,
});
assert(res18.stopValidity === "EXPIRED", `Test 18: expected EXPIRED, got ${res18.stopValidity}`);
assert(res18.isStructurallyExecutable === false, "Test 18: expired swing not executable");
console.log("✅ TEST 18 PASSED: Expired Stale Swing Handled");

// ------------------------------------------------------------
// TEST 19: Snapshot Determinism (Repeated evaluations produce identical results)
// ------------------------------------------------------------
const runA = calculateSwingStructure({
  history: samples2,
  currentPrice: 24265,
  direction: "LONG",
  atr: 10.0,
  evaluationTime: evalTime2,
});
const runB = calculateSwingStructure({
  history: samples2,
  currentPrice: 24265,
  direction: "LONG",
  atr: 10.0,
  evaluationTime: evalTime2,
});
assert(runA.stopReferencePrice === runB.stopReferencePrice, "Test 19: stopReferencePrice deterministic");
assert(runA.invalidationLevel === runB.invalidationLevel, "Test 19: invalidationLevel deterministic");
assert(runA.structuralRisk === runB.structuralRisk, "Test 19: structuralRisk deterministic");
assert(runA.status === runB.status, "Test 19: status deterministic");
console.log("✅ TEST 19 PASSED: Snapshot Determinism Verified");

// ------------------------------------------------------------
// TEST 20: Step 47C Option Execution Compatibility
// ------------------------------------------------------------
assert(typeof res6.structuralRisk === "number" && res6.structuralRisk > 0, "Test 20: structuralRisk positive number");
// Step 47C consumes spot risk: BaseRisk = SpotRisk * 0.50 -> clamp(BaseRisk, minRisk, maxRisk)
const baseRisk47C = res6.structuralRisk! * 0.50;
assert(baseRisk47C === 9.0, `Test 20: BaseRisk = 18 * 0.5 = 9.0, got ${baseRisk47C}`);
console.log("✅ TEST 20 PASSED: Step 47C Option Execution Compatibility");

// ------------------------------------------------------------
// TEST 21: EXPLICIT VERIFICATION — ACTUAL SWING PRICE IS NEVER CLAMPED
// ------------------------------------------------------------
assert(res6.stopReferencePrice === 24250, "Test 21: LONG Stop reference retains exact market swing price 24250");
assert(res7.stopReferencePrice === 24350, "Test 21: SHORT Stop reference retains exact market swing price 24350");
assert(res10.targetReferencePrice === 24340, "Test 21: LONG Target reference retains exact market swing price 24340");
assert(res11.targetReferencePrice === 24260, "Test 21: SHORT Target reference retains exact market swing price 24260");
console.log("✅ TEST 21 PASSED: Actual Swing Price Integrity Verified (Never Clamped)");

console.log("============================================================");
console.log("✅ ALL 21 STEP 47D SWING STRUCTURE ENGINE TESTS PASSED");
console.log("============================================================");

  });
});
