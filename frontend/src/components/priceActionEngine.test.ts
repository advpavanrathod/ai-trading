import {
  calculatePriceActionConfirmation,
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

// Clean 15M trend: +45 points over 15M and +15 over 5M.
const bullishHistory = samples(Array.from({ length: 16 }, (_, index) => 24_000 + index * 3));
const bullish = calculatePriceActionConfirmation({
  overallBias: "BULLISH",
  currentPrice: 24_045,
  history: bullishHistory,
});
assert(bullish.status === "CONFIRMED", `expected trending bullish confirmation, got ${bullish.reason}`);
assert(bullish.fifteenMinDirection === "BULLISH", "expected bullish 15M direction");

// A 35-point, low-efficiency range must block directional OI confirmation.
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

// An aligned reversal is still held during the cooldown after an opposite confirmation.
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

console.log("✅ PRICE ACTION STEP 35.19 TESTS PASSED");
