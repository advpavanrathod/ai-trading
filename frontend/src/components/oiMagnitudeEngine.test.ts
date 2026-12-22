import { describe, it } from "vitest";
import {
  calculateContractOiMetrics,
  calculateAtmOiAgreement,
  inferAtmOiAgreement,
} from "./oiMagnitudeEngine";
import type { OiRow, OiSignal } from "../types";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function makeRow(
  strike: number,
  optionType: "CE" | "PE",
  oi: number,
  signal: OiSignal,
  oiChange1m: number,
  oiChange5m?: number
): OiRow {
  return {
    strike,
    optionType,
    token: `${strike}_${optionType}`,
    ltp: 100,
    oi,
    volume: 50000,
    instant: { oiChange: oiChange1m, priceChange: 1.0, signal },
    oneMin: { oiChange: oiChange1m, priceChange: 1.0, signal },
    fiveMin: { oiChange: oiChange5m ?? oiChange1m * 3, priceChange: 3.0, signal },
    oiEvent: {
      event: (signal === "NEUTRAL" || signal === "PENDING" || signal === "NONE") ? "NONE" : signal,
      strength: "NORMAL",
      confidence: 75,
      priceChange: 1.0,
      priceChangePct: 1.0,
      oiChange: oiChange1m,
      oiChangePct: (oiChange1m / oi) * 100,
      volumeChange: 5000,
      volumeRatio: 1.2,
      reason: "OI test",
    },
    oiChange: oiChange1m,
    oiChangePct: (oiChange1m / oi) * 100,
  };
}

describe("oiMagnitudeEngine", () => {
  it("passes all 20 Step 42 continuous OI magnitude & accel tests", () => {
console.log("============================================================");
console.log("PAVAN AI — STEP 42 CONTINUOUS OI MAGNITUDE & ACCEL UNIT TESTS");
console.log("============================================================");

// ------------------------------------------------------------
// TEST 1: Flat OI (Magnitude ~0.0, Acceleration ~0.0)
// ------------------------------------------------------------
const flatCe = makeRow(24000, "CE", 500000, "NEUTRAL", 0, 0);
const m1 = calculateContractOiMetrics(flatCe);
assert(m1 !== null, "Test 1: expected valid metrics");
assert(m1.magnitude < 0.15, `Test 1: expected magnitude < 0.15, got ${m1.magnitude}`);
assert(m1.accelerationTrend === "FLAT" || m1.accelerationTrend === "STEADY", "Test 1: expected FLAT/STEADY");
console.log("✅ TEST 1 PASSED: Flat OI");

// ------------------------------------------------------------
// TEST 2: Weak OI Magnitude (Change ~0.3%)
// ------------------------------------------------------------
const weakCe = makeRow(24000, "CE", 500000, "LONG_BUILDUP", 1500); // 0.3%
const m2 = calculateContractOiMetrics(weakCe);
assert(m2 !== null, "Test 2: expected valid metrics");
assert(m2.magnitude >= 0.05 && m2.magnitude < 0.25, `Test 2: expected weak magnitude, got ${m2.magnitude}`);
console.log("✅ TEST 2 PASSED: Weak OI Magnitude");

// ------------------------------------------------------------
// TEST 3: Moderate OI Magnitude (Change ~1.8%)
// ------------------------------------------------------------
const modCe = makeRow(24000, "CE", 500000, "LONG_BUILDUP", 9000); // 1.8%
const m3 = calculateContractOiMetrics(modCe);
assert(m3 !== null, "Test 3: expected valid metrics");
assert(m3.magnitude >= 0.40 && m3.magnitude < 0.70, `Test 3: expected moderate magnitude, got ${m3.magnitude}`);
console.log("✅ TEST 3 PASSED: Moderate OI Magnitude");

// ------------------------------------------------------------
// TEST 4: Strong OI Magnitude (Change >= 3.5%)
// ------------------------------------------------------------
const strongCe = makeRow(24000, "CE", 500000, "LONG_BUILDUP", 20000); // 4.0%
const m4 = calculateContractOiMetrics(strongCe);
assert(m4 !== null, "Test 4: expected valid metrics");
assert(m4.magnitude >= 0.85, `Test 4: expected strong magnitude >= 0.85, got ${m4.magnitude}`);
console.log("✅ TEST 4 PASSED: Strong OI Magnitude");

// ------------------------------------------------------------
// TEST 5: Bullish Directional Agreement (CE Long Buildup + PE Short Buildup)
// ------------------------------------------------------------
const bullCe = makeRow(24000, "CE", 500000, "LONG_BUILDUP", 8000);
const bullPe = makeRow(24000, "PE", 500000, "SHORT_BUILDUP", 8000);
const res5 = calculateAtmOiAgreement([bullCe, bullPe], 24000, "LONG");
assert(res5.confirmed === true, "Test 5: expected confirmed true for LONG");
assert(res5.netPressure > 0.3, `Test 5: expected positive net pressure, got ${res5.netPressure}`);
assert(res5.signal === "LONG_BUILDUP", "Test 5: expected LONG_BUILDUP signal");
console.log("✅ TEST 5 PASSED: Bullish Directional OI Agreement");

// ------------------------------------------------------------
// TEST 6: Bearish Directional Agreement (CE Short Buildup + PE Long Buildup)
// ------------------------------------------------------------
const bearCe = makeRow(24000, "CE", 500000, "SHORT_BUILDUP", 8000);
const bearPe = makeRow(24000, "PE", 500000, "LONG_BUILDUP", 8000);
const res6 = calculateAtmOiAgreement([bearCe, bearPe], 24000, "SHORT");
assert(res6.confirmed === true, "Test 6: expected confirmed true for SHORT");
assert(res6.netPressure < -0.3, `Test 6: expected negative net pressure, got ${res6.netPressure}`);
assert(res6.signal === "SHORT_BUILDUP", "Test 6: expected SHORT_BUILDUP signal");
console.log("✅ TEST 6 PASSED: Bearish Directional OI Agreement");

// ------------------------------------------------------------
// TEST 7: Strong Opposing CE/PE Pressure (Blocks Agreement)
// CE is strongly bullish (Long Buildup), but PE is strongly bearish (Long Buildup)
// ------------------------------------------------------------
const oppCe = makeRow(24000, "CE", 500000, "LONG_BUILDUP", 15000);
const oppPe = makeRow(24000, "PE", 500000, "LONG_BUILDUP", 15000); // PE Long Buildup opposes NIFTY upside
const res7 = calculateAtmOiAgreement([oppCe, oppPe], 24000, "LONG");
assert(res7.confirmed === false, "Test 7: expected opposing flow to block confirmation");
console.log("✅ TEST 7 PASSED: Strong Opposing CE/PE Pressure");

// ------------------------------------------------------------
// TEST 8: Accelerating Bullish Pressure (1M rate > 5M rate)
// ------------------------------------------------------------
const accelCe = makeRow(24000, "CE", 500000, "LONG_BUILDUP", 10000, 15000); // 1M = 10000 vs 5M/5 = 3000
const m8 = calculateContractOiMetrics(accelCe);
assert(m8 !== null, "Test 8: valid metrics");
assert(m8.acceleration > 0.25, `Test 8: expected acceleration > 0.25, got ${m8.acceleration}`);
assert(m8.accelerationTrend === "ACCELERATING", `Test 8: expected ACCELERATING, got ${m8.accelerationTrend}`);
console.log("✅ TEST 8 PASSED: Accelerating Bullish Pressure");

// ------------------------------------------------------------
// TEST 9: Accelerating Bearish Pressure
// ------------------------------------------------------------
const accelBear = makeRow(24000, "CE", 500000, "SHORT_BUILDUP", 10000, 15000);
const m9 = calculateContractOiMetrics(accelBear);
assert(m9 !== null, "Test 9: valid metrics");
assert(m9.acceleration > 0.25, `Test 9: expected acceleration > 0.25, got ${m9.acceleration}`);
console.log("✅ TEST 9 PASSED: Accelerating Bearish Pressure");

// ------------------------------------------------------------
// TEST 10: Decelerating Pressure (1M rate < 5M rate)
// ------------------------------------------------------------
const decelCe = makeRow(24000, "CE", 500000, "LONG_BUILDUP", 1000, 20000); // 1M = 1000 vs 5M/5 = 4000
const m10 = calculateContractOiMetrics(decelCe);
assert(m10 !== null, "Test 10: valid metrics");
assert(m10.acceleration < -0.25, `Test 10: expected deceleration < -0.25, got ${m10.acceleration}`);
assert(m10.accelerationTrend === "DECELERATING", `Test 10: expected DECELERATING, got ${m10.accelerationTrend}`);
console.log("✅ TEST 10 PASSED: Decelerating Pressure");

// ------------------------------------------------------------
// TEST 11: Pressure Reversal (1M sign flips relative to 5M)
// ------------------------------------------------------------
const revCe = makeRow(24000, "CE", 500000, "LONG_UNWINDING", -5000, 15000); // 1M unwinding vs 5M buildup
const m11 = calculateContractOiMetrics(revCe);
assert(m11 !== null, "Test 11: valid metrics");
assert(m11.accelerationTrend === "REVERSING", `Test 11: expected REVERSING, got ${m11.accelerationTrend}`);
console.log("✅ TEST 11 PASSED: Pressure Reversal");

// ------------------------------------------------------------
// TEST 12: Noisy Micro-fluctuations (< 10 contracts)
// ------------------------------------------------------------
const noiseCe = makeRow(24000, "CE", 500000, "LONG_BUILDUP", 5, 10);
const m12 = calculateContractOiMetrics(noiseCe);
assert(m12 !== null, "Test 12: valid metrics");
assert(m12.magnitude <= 0.15, `Test 12: expected noise filtered to magnitude <= 0.15, got ${m12.magnitude}`);
console.log("✅ TEST 12 PASSED: Noisy OI Filtered");

// ------------------------------------------------------------
// TEST 13: Abnormal Single Spike Clamping
// Huge spike of +50,000 contracts is safely clamped to 1.0 magnitude
// ------------------------------------------------------------
const spikeCe = makeRow(24000, "CE", 200000, "LONG_BUILDUP", 50000);
const m13 = calculateContractOiMetrics(spikeCe);
assert(m13 !== null, "Test 13: valid metrics");
assert(m13.magnitude === 1.0, `Test 13: expected clamped magnitude 1.0, got ${m13.magnitude}`);
console.log("✅ TEST 13 PASSED: Abnormal Single Spike Clamped");

// ------------------------------------------------------------
// TEST 14: Insufficient History (0 OI or undefined row)
// ------------------------------------------------------------
const m14 = calculateContractOiMetrics(undefined);
assert(m14 === null, "Test 14: expected null on undefined row");
const res14 = calculateAtmOiAgreement([], 24000, "LONG");
assert(res14.confirmed === false, "Test 14: expected confirmed false on empty rows");
console.log("✅ TEST 14 PASSED: Insufficient History Resilience");

// ------------------------------------------------------------
// TEST 15: Missing CE Data (PE alone with strong conviction)
// PE Put writing (SHORT_BUILDUP) +15,000 contracts confirms LONG if CE is missing/neutral
// ------------------------------------------------------------
const peOnly = makeRow(24000, "PE", 500000, "SHORT_BUILDUP", 15000);
const res15 = calculateAtmOiAgreement([peOnly], 24000, "LONG");
assert(res15.confirmed === true, "Test 15: expected strong PE conviction to confirm LONG");
console.log("✅ TEST 15 PASSED: Missing CE Data Handled Safely");

// ------------------------------------------------------------
// TEST 16: Missing PE Data (CE alone with strong conviction)
// CE Call buying (LONG_BUILDUP) +15,000 contracts confirms LONG if PE is missing/neutral
// ------------------------------------------------------------
const ceOnly = makeRow(24000, "CE", 500000, "LONG_BUILDUP", 15000);
const res16 = calculateAtmOiAgreement([ceOnly], 24000, "LONG");
assert(res16.confirmed === true, "Test 16: expected strong CE conviction to confirm LONG");
console.log("✅ TEST 16 PASSED: Missing PE Data Handled Safely");

// ------------------------------------------------------------
// TEST 17: Stale Data Fallback (0 changes across all rows)
// ------------------------------------------------------------
const staleCe = makeRow(24000, "CE", 500000, "NONE", 0, 0);
const stalePe = makeRow(24000, "PE", 500000, "NONE", 0, 0);
const res17 = calculateAtmOiAgreement([staleCe, stalePe], 24000, "LONG");
assert(res17.confirmed === false, "Test 17: expected stale data to not confirm");
console.log("✅ TEST 17 PASSED: Stale Data Fallback");

// ------------------------------------------------------------
// TEST 18: Neutral Market State
// ------------------------------------------------------------
const neutralCe = makeRow(24000, "CE", 500000, "NEUTRAL", 100, 200);
const neutralPe = makeRow(24000, "PE", 500000, "NEUTRAL", 100, 200);
const res18 = calculateAtmOiAgreement([neutralCe, neutralPe], 24000, "LONG");
assert(res18.confirmed === false, "Test 18: expected neutral market to return unconfirmed");
console.log("✅ TEST 18 PASSED: Neutral Market State");

// ------------------------------------------------------------
// TEST 19: OI Strength without Price Confirmation
// inferAtmOiAgreement confirms OI, but downstream sniperAgreement requires directional price alignment
// ------------------------------------------------------------
const strongBullCe = makeRow(24000, "CE", 500000, "LONG_BUILDUP", 18000);
const strongBullPe = makeRow(24000, "PE", 500000, "SHORT_BUILDUP", 18000);
const res19 = inferAtmOiAgreement([strongBullCe, strongBullPe], 24000, "LONG");
assert(res19.confirmed === true, "Test 19: expected ATM OI agreement confirmed");
assert(typeof res19.magnitude === "number" && res19.magnitude > 0.5, "Test 19: expected magnitude > 0.5");
console.log("✅ TEST 19 PASSED: OI Strength Available for Price Pairing");

// ------------------------------------------------------------
// TEST 20: Price Confirmation without Sufficient OI Confirmation
// When OI is weak/neutral, inferAtmOiAgreement returns confirmed = false
// ------------------------------------------------------------
const res20 = inferAtmOiAgreement([neutralCe, neutralPe], 24000, "LONG");
assert(res20.confirmed === false, "Test 20: expected confirmed false on weak OI");
console.log("✅ TEST 20 PASSED: Insufficient OI Prevents False Confirmation");

console.log("============================================================");
console.log("✅ ALL 20 STEP 42 CONTINUOUS OI MAGNITUDE & ACCEL TESTS PASSED");
console.log("============================================================");

  });
});
