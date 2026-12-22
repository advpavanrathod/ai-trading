import { describe, it } from "vitest";
import {
  calculateBreakoutRetest,
} from "./breakoutRetestEngine";
import type { PriceSample } from "./priceActionEngine";

const start = 1_700_000_000;

function samples(prices: number[], stepSeconds = 60): PriceSample[] {
  return prices.map((price, index) => ({
    price,
    timestamp: start + index * stepSeconds,
  }));
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

describe("breakoutRetestEngine", () => {
  it("passes all 16 Step 41 breakout retest tests", () => {
console.log("============================================================");
console.log("PAVAN AI — STEP 41 BREAKOUT RETEST STATE MACHINE UNIT TESTS");
console.log("============================================================");

// ------------------------------------------------------------
// TEST 1: No Breakout (Range-bound Consolidation)
// ------------------------------------------------------------
const rangePrices = [24000, 24005, 23998, 24002, 24004, 23999, 24001, 24003];
const test1 = calculateBreakoutRetest({
  history: samples(rangePrices),
  currentPrice: 24002,
  atr: 10.0,
});
assert(test1.state === "NO_BREAKOUT", `Test 1: expected NO_BREAKOUT, got ${test1.state}`);
assert(test1.direction === "NONE", `Test 1: expected direction NONE, got ${test1.direction}`);
assert(!test1.retestConfirmed, "Test 1: expected retestConfirmed false");
assert(!test1.resumptionConfirmed, "Test 1: expected resumptionConfirmed false");
console.log("✅ TEST 1 PASSED: No Breakout");

// ------------------------------------------------------------
// TEST 2: Bullish Breakout Detected
// Range 24000..24010 -> Breaks out to 24020 (buffer = 3.0 pts, ATR = 10.0)
// ------------------------------------------------------------
const bullBreakPrices = [24000, 24005, 24002, 24008, 24010, 24018, 24020];
const test2 = calculateBreakoutRetest({
  history: samples(bullBreakPrices),
  currentPrice: 24020,
  atr: 10.0,
});
assert(test2.state === "BREAKOUT_DETECTED", `Test 2: expected BREAKOUT_DETECTED, got ${test2.state}`);
assert(test2.direction === "BULLISH", `Test 2: expected BULLISH, got ${test2.direction}`);
assert(test2.breakoutLevel !== null && test2.breakoutLevel >= 24000, "Test 2: expected valid breakout level");
assert(!test2.retestConfirmed, "Test 2: expected retestConfirmed false");
console.log("✅ TEST 2 PASSED: Bullish Breakout Detected");

// ------------------------------------------------------------
// TEST 3: Bearish Breakout Detected
// Range 24050..24060 -> Breaks down to 24035
// ------------------------------------------------------------
const bearBreakPrices = [24055, 24060, 24052, 24050, 24051, 24040, 24035];
const test3 = calculateBreakoutRetest({
  history: samples(bearBreakPrices),
  currentPrice: 24035,
  atr: 10.0,
});
assert(test3.state === "BREAKOUT_DETECTED", `Test 3: expected BREAKOUT_DETECTED, got ${test3.state}`);
assert(test3.direction === "BEARISH", `Test 3: expected BEARISH, got ${test3.direction}`);
assert(test3.breakoutLevel !== null && test3.breakoutLevel <= 24052, "Test 3: expected valid breakdown level");
assert(!test3.retestConfirmed, "Test 3: expected retestConfirmed false");
console.log("✅ TEST 3 PASSED: Bearish Breakdown Detected");

// ------------------------------------------------------------
// TEST 4: Breakout Followed by Pullback into Retest Zone
// Baseline Range: 24000..24010 (high: 24010)
// Breakout to 24025 -> pulls back to 24011 (retest zone: [24007.5 - 24012.5])
// ------------------------------------------------------------
const pullbackPrices = [24000, 24005, 24002, 24010, 24025, 24024, 24018, 24009];
const test4 = calculateBreakoutRetest({
  history: samples(pullbackPrices),
  currentPrice: 24009,
  atr: 10.0,
});
assert(test4.state === "PULLBACK" || test4.state === "RETEST_CONFIRMED", `Test 4: expected PULLBACK/RETEST, got ${test4.state}`);
assert(test4.direction === "BULLISH", `Test 4: expected BULLISH, got ${test4.direction}`);
console.log("✅ TEST 4 PASSED: Breakout Followed by Pullback");

// ------------------------------------------------------------
// TEST 5: Bullish Retest Confirmation (Level Holds)
// Baseline Range high: 24010 -> Peak 24025 -> Trough at 24010 -> Bounces to 24015
// ------------------------------------------------------------
const bullRetestPrices = [24000, 24005, 24002, 24010, 24025, 24020, 24010, 24015];
const test5 = calculateBreakoutRetest({
  history: samples(bullRetestPrices),
  currentPrice: 24015,
  atr: 10.0,
});
assert(test5.state === "RETEST_CONFIRMED" || test5.state === "RESUMPTION_CONFIRMED", `Test 5: expected RETEST_CONFIRMED, got ${test5.state}`);
assert(test5.direction === "BULLISH", "Test 5: expected BULLISH");
assert(test5.retestConfirmed === true, "Test 5: expected retestConfirmed true");
console.log("✅ TEST 5 PASSED: Bullish Retest Confirmation");

// ------------------------------------------------------------
// TEST 6: Bearish Retest Confirmation (Level Holds / Rejects)
// Baseline Range low: 24050 -> Trough 24035 -> Bounces to 24050 -> Rejects down to 24045
// ------------------------------------------------------------
const bearRetestPrices = [24055, 24060, 24052, 24050, 24035, 24040, 24050, 24045];
const test6 = calculateBreakoutRetest({
  history: samples(bearRetestPrices),
  currentPrice: 24045,
  atr: 10.0,
});
assert(test6.state === "RETEST_CONFIRMED" || test6.state === "RESUMPTION_CONFIRMED", `Test 6: expected RETEST_CONFIRMED, got ${test6.state}`);
assert(test6.direction === "BEARISH", "Test 6: expected BEARISH");
assert(test6.retestConfirmed === true, "Test 6: expected retestConfirmed true");
console.log("✅ TEST 6 PASSED: Bearish Retest Confirmation");

// ------------------------------------------------------------
// TEST 7: Bullish Resumption Confirmation (Push away from Retest)
// Baseline Range high: 24010 -> Peak 24025 -> Retest trough 24010 -> Resumes to 24030
// ------------------------------------------------------------
const bullResumptionPrices = [24000, 24005, 24002, 24010, 24025, 24018, 24010, 24030];
const test7 = calculateBreakoutRetest({
  history: samples(bullResumptionPrices),
  currentPrice: 24030,
  atr: 10.0,
});
assert(test7.state === "RESUMPTION_CONFIRMED", `Test 7: expected RESUMPTION_CONFIRMED, got ${test7.state}`);
assert(test7.direction === "BULLISH", "Test 7: expected BULLISH");
assert(test7.resumptionConfirmed === true, "Test 7: expected resumptionConfirmed true");
assert(test7.retestConfirmed === true, "Test 7: expected retestConfirmed true");
console.log("✅ TEST 7 PASSED: Bullish Resumption Confirmation");

// ------------------------------------------------------------
// TEST 8: Bearish Resumption Confirmation (Push away from Retest)
// Baseline Range low: 24050 -> Trough 24035 -> Retest bounce 24050 -> Resumes to 24025
// ------------------------------------------------------------
const bearResumptionPrices = [24055, 24060, 24052, 24050, 24035, 24042, 24050, 24025];
const test8 = calculateBreakoutRetest({
  history: samples(bearResumptionPrices),
  currentPrice: 24025,
  atr: 10.0,
});
assert(test8.state === "RESUMPTION_CONFIRMED", `Test 8: expected RESUMPTION_CONFIRMED, got ${test8.state}`);
assert(test8.direction === "BEARISH", "Test 8: expected BEARISH");
assert(test8.resumptionConfirmed === true, "Test 8: expected resumptionConfirmed true");
assert(test8.retestConfirmed === true, "Test 8: expected retestConfirmed true");
console.log("✅ TEST 8 PASSED: Bearish Resumption Confirmation");

// ------------------------------------------------------------
// TEST 9: Invalidated Bullish Breakout (Deep plunge below invalidation boundary)
// Baseline high: 24010 -> Peak 24020 -> Collapses to 23990 (< 24010 - 6.0)
// ------------------------------------------------------------
const bullInvalidPrices = [24000, 24005, 24002, 24010, 24020, 24015, 24000, 23990];
const test9 = calculateBreakoutRetest({
  history: samples(bullInvalidPrices),
  currentPrice: 23990,
  atr: 10.0,
});
assert(test9.state === "NO_BREAKOUT", `Test 9: expected NO_BREAKOUT on invalidation, got ${test9.state}`);
assert(test9.direction === "NONE", "Test 9: expected direction NONE");
assert(!test9.retestConfirmed, "Test 9: expected retestConfirmed false");
console.log("✅ TEST 9 PASSED: Invalidated Bullish Breakout");

// ------------------------------------------------------------
// TEST 10: Invalidated Bearish Breakout (Sharp spike above invalidation boundary)
// Baseline low: 24050 -> Trough 24035 -> Spikes to 24070 (> 24050 + 6.0)
// ------------------------------------------------------------
const bearInvalidPrices = [24055, 24060, 24052, 24050, 24035, 24045, 24060, 24070];
const test10 = calculateBreakoutRetest({
  history: samples(bearInvalidPrices),
  currentPrice: 24070,
  atr: 10.0,
});
assert(test10.state === "NO_BREAKOUT", `Test 10: expected NO_BREAKOUT on invalidation, got ${test10.state}`);
assert(test10.direction === "NONE", "Test 10: expected direction NONE");
assert(!test10.retestConfirmed, "Test 10: expected retestConfirmed false");
console.log("✅ TEST 10 PASSED: Invalidated Bearish Breakout");

// ------------------------------------------------------------
// TEST 11: Stale Breakout Timeout (> 10 minutes)
// ------------------------------------------------------------
const staleSamples: PriceSample[] = [
  { price: 24000, timestamp: start },
  { price: 24005, timestamp: start + 60 },
  { price: 24010, timestamp: start + 120 },
  { price: 24025, timestamp: start + 180 }, // breakout at t=180
  { price: 24024, timestamp: start + 240 },
  { price: 24023, timestamp: start + 850 }, // 670s later (> 600s max lifetime)
];
const test11 = calculateBreakoutRetest({
  history: staleSamples,
  currentPrice: 24023,
  atr: 10.0,
});
assert(test11.state === "NO_BREAKOUT", `Test 11: expected stale timeout to return NO_BREAKOUT, got ${test11.state}`);
console.log("✅ TEST 11 PASSED: Stale Breakout Timeout");

// ------------------------------------------------------------
// TEST 12: Repeated Breakout Attempts (Tracks latest valid interaction)
// ------------------------------------------------------------
const repeatedPrices = [24000, 24005, 24010, 24002, 24012, 24020, 24012, 24025];
const test12 = calculateBreakoutRetest({
  history: samples(repeatedPrices),
  currentPrice: 24025,
  atr: 10.0,
});
assert(test12.state === "RESUMPTION_CONFIRMED" || test12.state === "RETEST_CONFIRMED" || test12.state === "BREAKOUT_DETECTED", "Test 12: expected valid breakout tracking");
assert(test12.direction === "BULLISH", "Test 12: expected BULLISH");
console.log("✅ TEST 12 PASSED: Repeated Breakout Attempts");

// ------------------------------------------------------------
// TEST 13: Flat/Choppy Market Stability
// ------------------------------------------------------------
const chopPrices = [24000, 24003, 23997, 24002, 24001, 23999, 24004, 23998];
const test13 = calculateBreakoutRetest({
  history: samples(chopPrices),
  currentPrice: 24000,
  atr: 8.0,
});
assert(test13.state === "NO_BREAKOUT", "Test 13: expected NO_BREAKOUT in chop");
assert(test13.direction === "NONE", "Test 13: expected direction NONE");
console.log("✅ TEST 13 PASSED: Flat/Choppy Market Stability");

// ------------------------------------------------------------
// TEST 14: Insufficient History Resilience
// ------------------------------------------------------------
const test14 = calculateBreakoutRetest({
  history: [{ price: 24000, timestamp: start }],
  currentPrice: 24000,
  atr: null,
});
assert(test14.state === "NO_BREAKOUT", "Test 14: expected safe fallback NO_BREAKOUT on 1 sample");
assert(!test14.retestConfirmed, "Test 14: retestConfirmed false");
console.log("✅ TEST 14 PASSED: Insufficient History Resilience");

// ------------------------------------------------------------
// TEST 15: Volatility Normalization Scaling
// High ATR (25.0) requires larger breakout buffer (clamp(25*0.3)=7.5 pts)
// +5 pt move does NOT trigger breakout under ATR 25.0
// ------------------------------------------------------------
const highVolPrices = [24000, 24005, 24000, 24005, 24002, 24008, 24010];
const test15 = calculateBreakoutRetest({
  history: samples(highVolPrices),
  currentPrice: 24010,
  atr: 25.0, // buffer = 7.5 pts (24005 + 7.5 = 24012.5) -> 24010 is not a breakout
});
assert(test15.state === "NO_BREAKOUT", `Test 15: expected 5pt move in high ATR to NOT breakout, got ${test15.state}`);
console.log("✅ TEST 15 PASSED: Volatility Normalization Scaling");

// ------------------------------------------------------------
// TEST 16: Direction Consistency / Conflict Handling
// Bearish breakdown should never produce BULLISH direction
// ------------------------------------------------------------
const test16 = calculateBreakoutRetest({
  history: samples(bearBreakPrices),
  currentPrice: 24035,
  atr: 10.0,
});
assert(test16.direction === "BEARISH", "Test 16: expected BEARISH direction only");
assert((test16.direction as string) !== "BULLISH", "Test 16: directional consistency preserved");
console.log("✅ TEST 16 PASSED: Direction Consistency & Conflict Handling");

console.log("============================================================");
console.log("✅ ALL 16 STEP 41 BREAKOUT RETEST TESTS PASSED");
console.log("============================================================");

  });
});
