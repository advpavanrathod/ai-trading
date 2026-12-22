import { describe, it } from "vitest";
import { calculateFourLegPremiumDelta } from "./fourLegPremiumEngine";
import { calculateFourLegConfirmation } from "./fourLegConfirmationEngine";
import type { OiRow } from "../types";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function makeContract(
  strike: number,
  optionType: "CE" | "PE",
  ltp: number,
  oneMinPriceChange: number,
  signal: any = "NEUTRAL"
): OiRow {
  return {
    strike,
    optionType,
    token: `${strike}_${optionType}`,
    ltp,
    oi: 100000,
    volume: 50000,
    vwap10m: ltp,
    instant: { priceChange: oneMinPriceChange, oiChange: 0, signal },
    oneMin: { priceChange: oneMinPriceChange, oiChange: 0, signal },
    fiveMin: { priceChange: oneMinPriceChange * 2, oiChange: 0, signal },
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

describe("fourLegPremiumEngine", () => {
  it("passes all 21 Step 46 four-leg premium & symmetry tests", () => {
console.log("============================================================");
console.log("PAVAN AI — STEP 46 FOUR-LEG NET PREMIUM DELTA & SYMMETRY TESTS");
console.log("============================================================");

// ------------------------------------------------------------
// TEST 1: Balanced Bullish Four-Leg Pressure
// CE rises (+5), PE falls (-5) -> Net Delta = 5 - (-5) = +10
// ------------------------------------------------------------
const rows1 = [
  makeContract(24300, "CE", 150, +5.0, "LONG_BUILDUP"),
  makeContract(24300, "PE", 140, -5.0, "SHORT_BUILDUP"),
  makeContract(24200, "CE", 220, +5.0, "LONG_BUILDUP"),
  makeContract(24200, "PE", 90, -5.0, "SHORT_BUILDUP"),
];
const res1 = calculateFourLegPremiumDelta(rows1, 24300);
assert(res1.netPremiumDelta === 10.0, `Test 1: expected netDelta 10.0, got ${res1.netPremiumDelta}`);
assert(res1.pressureSymmetry >= 0.95, `Test 1: expected symmetry ~1.0, got ${res1.pressureSymmetry}`);
assert(res1.directionalPressure > 0.9, `Test 1: expected high bullish directional pressure, got ${res1.directionalPressure}`);
console.log("✅ TEST 1 PASSED: Balanced Bullish Four-Leg Pressure");

// ------------------------------------------------------------
// TEST 2: Balanced Bearish Four-Leg Pressure
// CE falls (-5), PE rises (+5) -> Net Delta = -5 - (5) = -10
// ------------------------------------------------------------
const rows2 = [
  makeContract(24300, "CE", 150, -5.0, "SHORT_BUILDUP"),
  makeContract(24300, "PE", 140, +5.0, "LONG_BUILDUP"),
  makeContract(24200, "CE", 220, -5.0, "SHORT_BUILDUP"),
  makeContract(24200, "PE", 90, +5.0, "LONG_BUILDUP"),
];
const res2 = calculateFourLegPremiumDelta(rows2, 24300);
assert(res2.netPremiumDelta === -10.0, `Test 2: expected netDelta -10.0, got ${res2.netPremiumDelta}`);
assert(res2.pressureSymmetry >= 0.95, `Test 2: expected symmetry ~1.0, got ${res2.pressureSymmetry}`);
assert(res2.directionalPressure < -0.9, `Test 2: expected high bearish directional pressure, got ${res2.directionalPressure}`);
console.log("✅ TEST 2 PASSED: Balanced Bearish Four-Leg Pressure");

// ------------------------------------------------------------
// TEST 3: Asymmetric Bullish Pressure (CE moves +8, PE moves -2)
// Net Delta = 8 - (-2) = +10, Symmetry should be moderate-high (0.7-0.85)
// ------------------------------------------------------------
const rows3 = [
  makeContract(24300, "CE", 150, +8.0),
  makeContract(24300, "PE", 140, -2.0),
  makeContract(24200, "CE", 220, +8.0),
  makeContract(24200, "PE", 90, -2.0),
];
const res3 = calculateFourLegPremiumDelta(rows3, 24300);
assert(res3.netPremiumDelta === 10.0, `Test 3: expected 10.0, got ${res3.netPremiumDelta}`);
assert(res3.pressureSymmetry >= 0.70 && res3.pressureSymmetry < 0.90, `Test 3: expected moderate symmetry, got ${res3.pressureSymmetry}`);
console.log("✅ TEST 3 PASSED: Asymmetric Bullish Pressure");

// ------------------------------------------------------------
// TEST 4: Asymmetric Bearish Pressure (CE moves -2, PE moves +8)
// ------------------------------------------------------------
const rows4 = [
  makeContract(24300, "CE", 150, -2.0),
  makeContract(24300, "PE", 140, +8.0),
  makeContract(24200, "CE", 220, -2.0),
  makeContract(24200, "PE", 90, +8.0),
];
const res4 = calculateFourLegPremiumDelta(rows4, 24300);
assert(res4.netPremiumDelta === -10.0, `Test 4: expected -10.0, got ${res4.netPremiumDelta}`);
assert(res4.pressureSymmetry >= 0.70 && res4.pressureSymmetry < 0.90, `Test 4: symmetry in range`);
console.log("✅ TEST 4 PASSED: Asymmetric Bearish Pressure");

// ------------------------------------------------------------
// TEST 5: Strong CE Opposition (Both CE and PE rising, e.g. IV spike)
// CE moves +5, PE moves +5 -> Net Delta = 5 - 5 = 0, Symmetry low (< 0.3)
// ------------------------------------------------------------
const rows5 = [
  makeContract(24300, "CE", 150, +5.0),
  makeContract(24300, "PE", 140, +5.0),
  makeContract(24200, "CE", 220, +5.0),
  makeContract(24200, "PE", 90, +5.0),
];
const res5 = calculateFourLegPremiumDelta(rows5, 24300);
assert(res5.netPremiumDelta === 0.0, `Test 5: netDelta 0`);
assert(res5.pressureSymmetry <= 0.30, `Test 5: expected low symmetry for conflicting flow, got ${res5.pressureSymmetry}`);
console.log("✅ TEST 5 PASSED: Strong CE/PE Opposition (IV Spike) Handled");

// ------------------------------------------------------------
// TEST 6: Strong PE Opposition (Both CE and PE falling, e.g. IV crush)
// CE moves -5, PE moves -5 -> Net Delta = 0, Symmetry low (< 0.3)
// ------------------------------------------------------------
const rows6 = [
  makeContract(24300, "CE", 150, -5.0),
  makeContract(24300, "PE", 140, -5.0),
  makeContract(24200, "CE", 220, -5.0),
  makeContract(24200, "PE", 90, -5.0),
];
const res6 = calculateFourLegPremiumDelta(rows6, 24300);
assert(res6.netPremiumDelta === 0.0, `Test 6: netDelta 0`);
assert(res6.pressureSymmetry <= 0.30, `Test 6: low symmetry`);
console.log("✅ TEST 6 PASSED: Strong PE/CE Opposition (IV Crush) Handled");

// ------------------------------------------------------------
// TEST 7: Flat Premiums (All delta = 0.0)
// ------------------------------------------------------------
const rows7 = [
  makeContract(24300, "CE", 150, 0.0),
  makeContract(24300, "PE", 140, 0.0),
  makeContract(24200, "CE", 220, 0.0),
  makeContract(24200, "PE", 90, 0.0),
];
const res7 = calculateFourLegPremiumDelta(rows7, 24300);
assert(res7.netPremiumDelta === 0.0, `Test 7: expected 0 netDelta`);
assert(res7.pressureSymmetry === 0.50, `Test 7: neutral symmetry`);
assert(res7.directionalPressure === 0.0, `Test 7: zero directional pressure`);
console.log("✅ TEST 7 PASSED: Flat Premiums Handled");

// ------------------------------------------------------------
// TEST 8: Zero Delta with Tiny Noise (< 0.05)
// ------------------------------------------------------------
const rows8 = [
  makeContract(24300, "CE", 150, +0.02),
  makeContract(24300, "PE", 140, -0.02),
  makeContract(24200, "CE", 220, +0.02),
  makeContract(24200, "PE", 90, -0.02),
];
const res8 = calculateFourLegPremiumDelta(rows8, 24300);
assert(Math.abs(res8.netPremiumDelta) <= 0.1, "Test 8: tiny delta");
console.log("✅ TEST 8 PASSED: Tiny Noise Zero Delta Handled");

// ------------------------------------------------------------
// TEST 9: Abnormal Premium Spike Clamped
// ------------------------------------------------------------
const rows9 = [
  makeContract(24300, "CE", 150, +50.0),
  makeContract(24300, "PE", 140, -50.0),
  makeContract(24200, "CE", 220, +50.0),
  makeContract(24200, "PE", 90, -50.0),
];
const res9 = calculateFourLegPremiumDelta(rows9, 24300);
assert(Math.abs(res9.directionalPressure) <= 1.0, "Test 9: directional pressure clamped to 1.0");
console.log("✅ TEST 9 PASSED: Abnormal Premium Spike Clamped");

// ------------------------------------------------------------
// TEST 10: Missing CE Contracts
// ------------------------------------------------------------
const rows10 = [
  makeContract(24300, "PE", 140, -5.0),
  makeContract(24200, "PE", 90, -5.0),
];
const res10 = calculateFourLegPremiumDelta(rows10, 24300);
assert(res10.isAvailable === false, "Test 10: unavailable when CE is missing");
console.log("✅ TEST 10 PASSED: Missing CE Handled Safely");

// ------------------------------------------------------------
// TEST 11: Missing PE Contracts
// ------------------------------------------------------------
const rows11 = [
  makeContract(24300, "CE", 150, +5.0),
  makeContract(24200, "CE", 220, +5.0),
];
const res11 = calculateFourLegPremiumDelta(rows11, 24300);
assert(res11.isAvailable === false, "Test 11: unavailable when PE is missing");
console.log("✅ TEST 11 PASSED: Missing PE Handled Safely");

// ------------------------------------------------------------
// TEST 12: Insufficient History / Empty Rows
// ------------------------------------------------------------
const res12 = calculateFourLegPremiumDelta([], 24300);
assert(res12.isAvailable === false, "Test 12: empty rows unavailable");
assert(res12.netPremiumDelta === 0, "Test 12: zero delta");
console.log("✅ TEST 12 PASSED: Empty Rows Handled");

// ------------------------------------------------------------
// TEST 13: Stale Option Data (Price change undefined/null)
// ------------------------------------------------------------
const rows13: OiRow[] = [
  { ...makeContract(24300, "CE", 150, 0), oneMin: { priceChange: null as any, oiChange: 0, signal: "NEUTRAL" as const } },
  makeContract(24300, "PE", 140, 0),
  makeContract(24200, "CE", 220, 0),
  makeContract(24200, "PE", 90, 0),
];
const res13 = calculateFourLegPremiumDelta(rows13, 24300);
assert(Number.isFinite(res13.netPremiumDelta), "Test 13: finite result");
console.log("✅ TEST 13 PASSED: Stale Option Data Handled");

// ------------------------------------------------------------
// TEST 14: One-Sided Update (CE moves +5, PE unchanged 0)
// ------------------------------------------------------------
const rows14 = [
  makeContract(24300, "CE", 150, +5.0),
  makeContract(24300, "PE", 140, 0.0),
  makeContract(24200, "CE", 220, +5.0),
  makeContract(24200, "PE", 90, 0.0),
];
const res14 = calculateFourLegPremiumDelta(rows14, 24300);
assert(res14.netPremiumDelta === 5.0, "Test 14: netDelta 5.0");
assert(res14.pressureSymmetry >= 0.50 && res14.pressureSymmetry <= 0.65, "Test 14: one-sided symmetry in [0.50, 0.65]");
console.log("✅ TEST 14 PASSED: One-Sided Update Handled");

// ------------------------------------------------------------
// TEST 15: Direction Conflict with Underlying
// ------------------------------------------------------------
const rows15 = [
  makeContract(24300, "CE", 150, -3.0),
  makeContract(24300, "PE", 140, +3.0),
  makeContract(24200, "CE", 220, -3.0),
  makeContract(24200, "PE", 90, +3.0),
];
const res15 = calculateFourLegPremiumDelta(rows15, 24300);
assert(res15.netPremiumDelta === -6.0, "Test 15: negative net delta");
assert(res15.directionalPressure < 0, "Test 15: negative directional pressure");
console.log("✅ TEST 15 PASSED: Direction Conflict Handled");

// ------------------------------------------------------------
// TEST 16: Existing Stability Failure Remains Failed
// ------------------------------------------------------------
// FourLegConfirmationEngine should NOT pass if legs disagree, even with positive netPremiumDelta
const rows16 = [
  makeContract(24300, "CE", 150, +10.0, "LONG_BUILDUP"),
  makeContract(24300, "PE", 140, -10.0, "LONG_BUILDUP"), // PE disagrees (Bearish for NIFTY)
  makeContract(24200, "CE", 220, +10.0, "LONG_BUILDUP"),
  makeContract(24200, "PE", 90, -10.0, "SHORT_BUILDUP"),
];
const conf16 = calculateFourLegConfirmation(rows16, 24300);
assert(conf16.direction !== "BULLISH", "Test 16: conflicting OI leg must prevent BULLISH confirmation");
console.log("✅ TEST 16 PASSED: Structural Integrity Guarded (No Override)");

// ------------------------------------------------------------
// TEST 17: Existing Structure Failure Remains Failed (Missing core leg)
// ------------------------------------------------------------
const rows17 = [
  makeContract(24300, "CE", 150, +10.0, "LONG_BUILDUP"),
  makeContract(24200, "CE", 220, +10.0, "LONG_BUILDUP"),
];
const conf17 = calculateFourLegConfirmation(rows17, 24300);
assert(conf17.direction === "INSUFFICIENT" || conf17.direction === "NEUTRAL", "Test 17: missing legs cannot confirm");
console.log("✅ TEST 17 PASSED: Missing Core Legs Prevent Confirmation");

// ------------------------------------------------------------
// TEST 18: Repeated Identical Snapshot Does Not Accumulate
// ------------------------------------------------------------
const runA = calculateFourLegPremiumDelta(rows1, 24300);
const runB = calculateFourLegPremiumDelta(rows1, 24300);
assert(runA.netPremiumDelta === runB.netPremiumDelta, "Test 18: identical netDelta");
assert(runA.pressureSymmetry === runB.pressureSymmetry, "Test 18: identical symmetry");
console.log("✅ TEST 18 PASSED: Determinism Verified");

// ------------------------------------------------------------
// TEST 19: Bullish Net Premium Delta Integration
// ------------------------------------------------------------
const conf19 = calculateFourLegConfirmation(rows1, 24300);
assert(conf19.netPremiumDelta === 10.0, `Test 19: expected 10.0, got ${conf19.netPremiumDelta}`);
assert(conf19.direction === "BULLISH", "Test 19: confirmed BULLISH");
console.log("✅ TEST 19 PASSED: Bullish Integration Verified");

// ------------------------------------------------------------
// TEST 20: Bearish Net Premium Delta Integration
// ------------------------------------------------------------
const conf20 = calculateFourLegConfirmation(rows2, 24300);
assert(conf20.netPremiumDelta === -10.0, `Test 20: expected -10.0, got ${conf20.netPremiumDelta}`);
assert(conf20.direction === "BEARISH", "Test 20: confirmed BEARISH");
console.log("✅ TEST 20 PASSED: Bearish Integration Verified");

// ------------------------------------------------------------
// TEST 21: Bearish Symmetry Uses ATM + 100
// ------------------------------------------------------------
const rowsBearishSym = [
  makeContract(24300, "CE", 150, -6.0, "SHORT_BUILDUP"),
  makeContract(24300, "PE", 140, +6.0, "LONG_BUILDUP"),
  makeContract(24400, "CE", 95, -6.0, "SHORT_BUILDUP"),
  makeContract(24400, "PE", 210, +6.0, "LONG_BUILDUP"),
];
const res21 = calculateFourLegPremiumDelta(rowsBearishSym, 24300, "BEARISH");
assert(res21.netPremiumDelta === -12.0, `Test 21: expected -12.0 from ATM+100, got ${res21.netPremiumDelta}`);
console.log("✅ TEST 21 PASSED: Bearish ATM+100 Premium Symmetry Verified");

console.log("============================================================");
console.log("✅ ALL 21 STEP 46 FOUR-LEG PREMIUM & SYMMETRY TESTS PASSED");
console.log("============================================================");

  });
});
