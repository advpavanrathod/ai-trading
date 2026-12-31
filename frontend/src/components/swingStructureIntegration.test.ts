import { describe, it } from "vitest";
import {
  calculateSwingStructure,
} from "./swingStructureEngine";
import { calculateExecutionPlan } from "./sniperExecutionEngine";
import { calculateOptionExecutionPlan } from "./optionExecutionEngine";
import { calculateSniperDecision } from "./sniperDecisionEngine";
import type { PriceSample } from "./priceActionEngine";
import type { SniperTriggerResult } from "./sniperTriggerEngine";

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

const validBarsLong = [
  { o: 24300, h: 24305, l: 24290, c: 24295 }, // Bar 0 (1200)
  { o: 24295, h: 24298, l: 24270, c: 24275 }, // Bar 1 (1500)
  { o: 24275, h: 24280, l: 24250, c: 24255 }, // Bar 2 (1800 Valley at 24250)
  { o: 24255, h: 24275, l: 24260, c: 24270 }, // Bar 3 (2100)
  { o: 24270, h: 24330, l: 24270, c: 24320 }, // Bar 4 (2400 Peak at 24330)
  { o: 24320, h: 24315, l: 24295, c: 24300 }, // Bar 5 (2700)
  { o: 24300, h: 24305, l: 24290, c: 24295 }, // Bar 6 (3000)
  { o: 24295, h: 24300, l: 24290, c: 24295 }, // Bar 7 (3300 Forming)
];

const mockRows: any[] = [
  {
    strike: 24250,
    optionType: "CE",
    token: "24250CE",
    ltp: 180.0,
    oi: 20000,
    volume: 50000,
    vwap10m: 178.0,
    instant: { oiChange: 100, priceChange: 2, signal: "LONG_BUILDUP" },
    oneMin: { oiChange: 500, priceChange: 5, signal: "LONG_BUILDUP" },
    fiveMin: { oiChange: 1500, priceChange: 10, signal: "LONG_BUILDUP" },
  },
  {
    strike: 24250,
    optionType: "PE",
    token: "24250PE",
    ltp: 45.0,
    oi: 15000,
    volume: 30000,
    vwap10m: 46.0,
    instant: { oiChange: -50, priceChange: -1, signal: "LONG_UNWINDING" },
    oneMin: { oiChange: -200, priceChange: -3, signal: "LONG_UNWINDING" },
    fiveMin: { oiChange: -600, priceChange: -6, signal: "LONG_UNWINDING" },
  },
  {
    strike: 24300,
    optionType: "CE",
    token: "24300CE",
    ltp: 140.0,
    oi: 50000,
    volume: 100000,
    vwap10m: 139.0,
    instant: { oiChange: 200, priceChange: 3, signal: "LONG_BUILDUP" },
    oneMin: { oiChange: 800, priceChange: 6, signal: "LONG_BUILDUP" },
    fiveMin: { oiChange: 2000, priceChange: 12, signal: "LONG_BUILDUP" },
  },
  {
    strike: 24300,
    optionType: "PE",
    token: "24300PE",
    ltp: 85.0,
    oi: 45000,
    volume: 90000,
    vwap10m: 86.0,
    instant: { oiChange: -100, priceChange: -2, signal: "LONG_UNWINDING" },
    oneMin: { oiChange: -400, priceChange: -5, signal: "LONG_UNWINDING" },
    fiveMin: { oiChange: -1000, priceChange: -8, signal: "LONG_UNWINDING" },
  },
];

const agreementPass: any = {
  state: "SNIPER_ARMED",
  direction: "LONG",
  agreementCount: 8,
  ratio: 1.0,
  bullishFactors: ["1M", "3M", "5M", "15M", "OI_TOTAL", "OI_1M", "FOUR_LEG", "FOUR_LEG_SYM"],
  bearishFactors: [],
  neutralFactors: [],
  disagreeingFactors: [],
  reason: "All 8 factors align bullish",
  breakdown: {} as any,
};

const qualityPass: any = {
  state: "QUALIFIED",
  grade: "A+",
  score: 92,
  isActionable: true,
  confidence: "VERY_HIGH",
  passedGatesCount: 8,
  totalGatesCount: 8,
  failedGates: [],
  reasons: ["Grade A+ confirmed"],
  breakdown: {} as any,
};

const triggerPass: SniperTriggerResult = {
  state: "ENTRY_READY",
  direction: "LONG",
  triggerType: "BREAKOUT_RETEST",
  entryPrice: 24265,
  entryLow: 24262,
  entryHigh: 24268,
  stopLoss: 24247,
  target1: 24330,
  target2: 24345,
  risk: 18,
  reward1: 65,
  reward2: 80,
  riskReward1: 3.61,
  riskReward2: 4.44,
  triggerReady: true,
  reason: "Trigger ready",
  factors: [],
};

describe("swingStructureIntegration", () => {
  it("passes all Step 47D-B end-to-end integration tests", () => {
console.log("============================================================");
console.log("PAVAN AI — STEP 47D-B END-TO-END INTEGRATION TESTS");
console.log("============================================================");

// ------------------------------------------------------------
// TEST 1: LONG + Valid 5M Structure -> Full Trade Ready
// ------------------------------------------------------------
const samplesLong = makePriceSamples(validBarsLong, 1200);
const evalTimeLong = 3000;
const swingLong = calculateSwingStructure({
  history: samplesLong,
  currentPrice: 24265,
  direction: "LONG",
  entryPrice: 24265,
  atr: 10.0,
  evaluationTime: evalTimeLong,
});
assert(swingLong.isStructurallyExecutable === true, `Test 1: swingLong must be executable, reason: ${swingLong.reason}`);

const execPlan1 = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24265,
  atr: 10.0,
  trigger: triggerPass,
  swingStructure: swingLong,
});
assert(execPlan1.isExecutable === true, "Test 1: execPlan1 isExecutable true");
assert(execPlan1.stopReferencePrice === 24250, "Test 1: SL ref at swing low 24250");
assert(execPlan1.invalidationPrice === 24247, "Test 1: invalidation at 24247");

const optPlan1 = calculateOptionExecutionPlan({
  direction: "LONG",
  spotPrice: 24265,
  atmStrike: 24250,
  rows: mockRows,
  spotExecutionPlan: execPlan1,
  isTriggerReady: true,
});
assert(optPlan1.isExecutable === true, `Test 1: optPlan1 isExecutable true, reason: ${optPlan1.reason}`);
assert(optPlan1.contract === "NIFTY 24250 CE", "Test 1: LONG selects ATM CE");
assert(optPlan1.strike === 24250, "Test 1: Strike 24250");

const decision1 = calculateSniperDecision({
  agreementState: "SNIPER_ARMED",
  agreement: agreementPass,
  quality: qualityPass,
  trigger: triggerPass,
  executionPlan: execPlan1,
  optionExecutionPlan: optPlan1,
  dataReady: true,
  persistenceConfirmed: true,
  dangerousMarket: false,
  reversalCooldown: false,
});
assert(decision1.state === "TRADE_READY", `Test 1: expected TRADE_READY, got ${decision1.state}`);
console.log("✅ TEST 1 PASSED: LONG + Valid 5M Structure -> Full Trade Ready");

// ------------------------------------------------------------
// TEST 2: CRITICAL NO-FALLBACK TEST — Agreement 8/8, Quality 92, Trigger READY, but NO 5M Structure -> Execution Plan WAITING_FOR_STRUCTURE
// ------------------------------------------------------------
const execPlanNoStruct = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24265,
  atr: 10.0,
  trigger: triggerPass,
  swingStructure: null, // NO 5M SWING STRUCTURE
});
assert(execPlanNoStruct.isExecutable === false, "Test 2: execPlanNoStruct must NOT be executable");
assert(execPlanNoStruct.state === "WAITING_FOR_STRUCTURE", `Test 2: state must be WAITING_FOR_STRUCTURE, got ${execPlanNoStruct.state}`);

const optPlanNoStruct = calculateOptionExecutionPlan({
  direction: "LONG",
  spotPrice: 24265,
  atmStrike: 24250,
  rows: mockRows,
  spotExecutionPlan: execPlanNoStruct,
  isTriggerReady: true,
});
assert(optPlanNoStruct.isExecutable === false, "Test 2: Option execution plan must NOT be executable when structural plan is missing");
console.log("✅ TEST 2 PASSED: Critical No-Fallback Rule Verified (Execution & Option Plans Blocked without 5M Structure)");

// ------------------------------------------------------------
// TEST 3: SHORT selects ATM PE
// ------------------------------------------------------------
const optPlanShort = calculateOptionExecutionPlan({
  direction: "SHORT",
  spotPrice: 24295,
  atmStrike: 24300,
  rows: mockRows,
  spotExecutionPlan: { ...execPlan1, direction: "SHORT" },
  isTriggerReady: true,
});
assert(optPlanShort.optionType === "PE", "Test 3: SHORT selects ATM PE");
assert(optPlanShort.strike === 24300, "Test 3: ATM PE strike 24300");
console.log("✅ TEST 3 PASSED: SHORT Selects ATM PE");

// ------------------------------------------------------------
// TEST 4: NIFTY Structural Target is NOT Option Premium Target
// ------------------------------------------------------------
assert(optPlan1.target1 !== execPlan1.target1, "Test 4: option target is strictly isolated from spot target");
console.log("✅ TEST 4 PASSED: NIFTY Target Points NOT Converted to Option Rupees");

// ------------------------------------------------------------
// TEST 5: Sideways Market Regime -> Final State WAIT
// ------------------------------------------------------------
const swingSideways = calculateSwingStructure({
  history: samplesLong,
  currentPrice: 24265,
  direction: "LONG",
  marketRegime: "SIDEWAYS",
  atr: 10.0,
  evaluationTime: evalTimeLong,
});
assert(swingSideways.isStructurallyExecutable === false, "Test 5: sideways not executable");
const execSideways = calculateExecutionPlan({
  direction: "LONG",
  currentPrice: 24265,
  atr: 10.0,
  trigger: triggerPass,
  swingStructure: swingSideways,
});
assert(execSideways.isExecutable === false, "Test 5: execSideways isExecutable false");
assert(execSideways.state === "WAITING_FOR_STRUCTURE", "Test 5: state WAITING_FOR_STRUCTURE");
console.log("✅ TEST 5 PASSED: Sideways Market Regime -> WAIT");

// ------------------------------------------------------------
// TEST 6: Quality < 75 Gate Override -> Final State WAIT
// ------------------------------------------------------------
const decisionLowQuality = calculateSniperDecision({
  agreementState: "SNIPER_ARMED",
  agreement: agreementPass,
  quality: { ...qualityPass, score: 70, isActionable: false, grade: "B", state: "NEUTRAL" },
  trigger: triggerPass,
  executionPlan: execPlan1,
  dataReady: true,
  dangerousMarket: false,
  reversalCooldown: false,
});
assert(decisionLowQuality.state === "WAIT", `Test 6: expected WAIT for quality < 75, got ${decisionLowQuality.state}`);
console.log("✅ TEST 6 PASSED: Quality < 75 Gate Override");

// ------------------------------------------------------------
// TEST 7: Agreement < 7/8 Gate Override -> Final State WAIT
// ------------------------------------------------------------
const decisionLowAgreement = calculateSniperDecision({
  agreementState: "WATCH",
  agreement: { ...agreementPass, agreementCount: 6, state: "WATCH" },
  quality: qualityPass,
  trigger: triggerPass,
  executionPlan: execPlan1,
  dataReady: true,
  dangerousMarket: false,
  reversalCooldown: false,
});
assert(decisionLowAgreement.state === "WAIT", `Test 7: expected WAIT for agreement < 7/8, got ${decisionLowAgreement.state}`);
console.log("✅ TEST 7 PASSED: Agreement < 7/8 Gate Override");

// ------------------------------------------------------------
// TEST 8: Actual Swing Price Integrity (Never Clamped)
// ------------------------------------------------------------
assert(execPlan1.stopReferencePrice === 24250, "Test 8: exact swing low 24250 preserved");
console.log("✅ TEST 8 PASSED: Actual Swing Price Integrity (Never Clamped)");

console.log("============================================================");
console.log("✅ ALL STEP 47D-B END-TO-END INTEGRATION TESTS PASSED");
console.log("============================================================");

  });
});
