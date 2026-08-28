import {
  calculatePriceActionConfirmation,
  calculateTimeframeAlignment,
  type PriceSample,
} from "./priceActionEngine";

const start = 1_700_000_000;

function samples(prices: number[]): PriceSample[] {
  return prices.map((price, index) => ({
    price,
    timestamp: start + index * 60,
  }));
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

// ------------------------------------------------------------
// TEST 1: Direct calculateTimeframeAlignment unit logic
// ------------------------------------------------------------
assert(
  calculateTimeframeAlignment("BULLISH", "BULLISH", "BULLISH") === "STRONG_BULLISH",
  "expected 3-way bullish alignment to be STRONG_BULLISH"
);
assert(
  calculateTimeframeAlignment("BULLISH", "BULLISH", "BEARISH") === "BULLISH",
  "expected 15M+5M bullish with 1M bearish noise to remain BULLISH"
);
assert(
  calculateTimeframeAlignment("BULLISH", "BULLISH", "NEUTRAL") === "BULLISH",
  "expected 15M+5M bullish with 1M flat to remain BULLISH"
);
assert(
  calculateTimeframeAlignment("BULLISH", "BEARISH", "BULLISH") === "TIMEFRAME_CONFLICT",
  "expected 15M vs 5M conflict to be TIMEFRAME_CONFLICT"
);
assert(
  calculateTimeframeAlignment("BEARISH", "BEARISH", "BEARISH") === "STRONG_BEARISH",
  "expected 3-way bearish alignment to be STRONG_BEARISH"
);
assert(
  calculateTimeframeAlignment("BEARISH", "BEARISH", "BULLISH") === "BEARISH",
  "expected 15M+5M bearish with 1M bullish bounce noise to remain BEARISH"
);
assert(
  calculateTimeframeAlignment("BEARISH", "BULLISH", "BEARISH") === "TIMEFRAME_CONFLICT",
  "expected 15M bearish vs 5M bullish to be TIMEFRAME_CONFLICT"
);

// ------------------------------------------------------------
// TEST 2: Strong Bullish Confirmation (15M Bullish, 5M Bullish, 1M Bullish)
// Clean 15M trend: +45 points over 15M, +15 over 5M, +5 over 1M.
// ------------------------------------------------------------
const strongBullishHistory = samples(Array.from({ length: 16 }, (_, index) => 24_000 + index * 3));
const strongBullish = calculatePriceActionConfirmation({
  overallBias: "BULLISH",
  currentPrice: 24_045,
  history: strongBullishHistory,
});
assert(strongBullish.status === "CONFIRMED", `expected trending bullish confirmation, got ${strongBullish.reason}`);
assert(strongBullish.fifteenMinDirection === "BULLISH", "expected bullish 15M direction");
assert(strongBullish.fiveMinDirection === "BULLISH", "expected bullish 5M direction");
assert(strongBullish.timeframeAlignment === "STRONG_BULLISH" || strongBullish.timeframeAlignment === "BULLISH", "expected bullish alignment");

// ------------------------------------------------------------
// TEST 3: Bullish Context with 1-Minute Pullback Noise
// 15M: 24000 -> 24050 (+50, BULLISH)
// 5M: 24035 -> 24050 (+15, BULLISH)
// 1M: 24055 -> 24050 (-5, BEARISH short-term noise)
// MUST NOT turn bearish; MUST preserve higher-timeframe bullish context.
// ------------------------------------------------------------
const pullbackPrices = [
  24000, 24005, 24010, 24015, 24020, 24025, 24030, 24032,
  24034, 24035, 24038, 24042, 24046, 24050, 24055, 24050,
];
const pullbackBullish = calculatePriceActionConfirmation({
  overallBias: "BULLISH",
  currentPrice: 24050,
  history: samples(pullbackPrices),
});
assert(pullbackBullish.fifteenMinDirection === "BULLISH", "expected 15M BULLISH");
assert(pullbackBullish.fiveMinDirection === "BULLISH", "expected 5M BULLISH");
assert(pullbackBullish.oneMinDirection === "BEARISH", "expected 1M BEARISH pullback");
assert(pullbackBullish.timeframeAlignment === "BULLISH", "expected BULLISH alignment despite 1M pullback");
assert(pullbackBullish.status === "CONFIRMED", `expected confirmation with absorbed noise, got ${pullbackBullish.reason}`);

// ------------------------------------------------------------
// TEST 4: Timeframe Conflict (15M Bearish vs 5M Bullish)
// 15M: 24060 -> 24015 (-45, BEARISH)
// 5M: 23995 -> 24015 (+20, BULLISH counter-trend bounce)
// ------------------------------------------------------------
const conflictPrices = [
  24060, 24055, 24050, 24045, 24040, 24035, 24025, 24015,
  24010, 24005, 23995, 24000, 24005, 24010, 24012, 24015,
];
const conflictResult = calculatePriceActionConfirmation({
  overallBias: "BULLISH",
  currentPrice: 24015,
  history: samples(conflictPrices),
});
assert(conflictResult.fifteenMinDirection === "BEARISH", "expected 15M BEARISH");
assert(conflictResult.fiveMinDirection === "BULLISH", "expected 5M BULLISH");
assert(conflictResult.timeframeAlignment === "TIMEFRAME_CONFLICT", "expected TIMEFRAME_CONFLICT");
assert(conflictResult.status === "WAIT", "expected WAIT on timeframe conflict");

// ------------------------------------------------------------
// TEST 5: Sideways Chop Regime
// A 35-point, low-efficiency range must block directional OI confirmation.
// ------------------------------------------------------------
const sidewaysHistory = samples([
  24_000, 24_020, 24_035, 24_010, 24_030, 24_005, 24_025, 24_015,
  24_032, 24_002, 24_028, 24_008, 24_034, 24_012, 24_020, 24_005,
]);
const sideways = calculatePriceActionConfirmation({
  overallBias: "BULLISH",
  currentPrice: 24_005,
  history: sidewaysHistory,
});
assert(sideways.status === "WAIT", "expected sideways market to wait");
assert(sideways.marketRegime === "SIDEWAYS", "expected sideways regime");

// ------------------------------------------------------------
// TEST 6: Reversal Cooldown
// An aligned reversal is still held during the cooldown after an opposite confirmation.
// ------------------------------------------------------------
const bearishHistory = samples(Array.from({ length: 16 }, (_, index) => 24_030 - index * 3));
const cooldown = calculatePriceActionConfirmation({
  overallBias: "BEARISH",
  currentPrice: 23_985,
  history: bearishHistory,
  confirmationState: {
    lastConfirmedBias: "BULLISH",
    lastConfirmedAt: start + 14 * 60,
  },
});
assert(cooldown.status === "WAIT", "expected reversal cooldown to block the immediate flip");
assert(cooldown.cooldownRemainingSeconds > 0, "expected active cooldown");

console.log("✅ PRICE ACTION STEP 36 MULTI-TIMEFRAME TESTS PASSED");
