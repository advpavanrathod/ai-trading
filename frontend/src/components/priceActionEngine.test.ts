import { describe, it } from "vitest";
import {
  calculatePriceActionConfirmation,
  calculateTimeframeAlignment,
  PRICE_ACTION_CONFIG,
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

describe("priceActionEngine", () => {
  it("passes all price action & Step 40 dynamic volatility / ATR checks", () => {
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
// TEST 6: Reversal Cooldown (Strong Breakout Bypass)
// With REVERSAL_COOLDOWN_STRONG_BREAKOUT_BYPASS enabled, a strong 1.5x+ breakdown
// bypasses the cooldown immediately.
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
assert(
  cooldown.status === "CONFIRMED",
  `expected REVERSAL_COOLDOWN_STRONG_BREAKOUT_BYPASS to confirm strong breakdown, got ${cooldown.status} (${cooldown.reason})`
);
assert(
  cooldown.cooldownRemainingSeconds === 0,
  `expected cooldown bypass to zero out remaining seconds, got ${cooldown.cooldownRemainingSeconds}`
);

// ============================================================
// STEP 40: DYNAMIC VOLATILITY & ATR UNIT TESTS
// ============================================================

// ------------------------------------------------------------
// TEST 7: Insufficient completed 1M bars (<14) uses fixed fallback thresholds
// ------------------------------------------------------------
const shortHistory = samples(Array.from({ length: 8 }, (_, index) => 24_000 + index * 4));
const shortResult = calculatePriceActionConfirmation({
  overallBias: "BULLISH",
  currentPrice: 24_032,
  history: shortHistory,
});
assert(shortResult.atr === null, "expected ATR to be null when fewer than 14 completed bars exist");
assert(shortResult.volatilityState === "UNAVAILABLE", "expected volatilityState UNAVAILABLE on short history");
assert(shortResult.thresholds?.oneMin === 4, "expected 1M threshold fallback to 4.0 pts");
assert(shortResult.thresholds?.threeMin === 6, "expected 3M threshold fallback to 6.0 pts");
assert(shortResult.thresholds?.fiveMin === 9, "expected 5M threshold fallback to 9.0 pts");
assert(shortResult.thresholds?.fifteenMin === 18, "expected 15M threshold fallback to 18.0 pts");

// ------------------------------------------------------------
// TEST 8: Low Volatility History (ATR ~3.0-5.0 pts)
// 16 bars with 3 pts move per bar -> ATR = 3.0 pts -> VolatilityState = LOW
// ------------------------------------------------------------
const lowVolResult = calculatePriceActionConfirmation({
  overallBias: "BULLISH",
  currentPrice: 24_048,
  history: strongBullishHistory, // 16 bars with 3 pts per bar
});
assert(typeof lowVolResult.atr === "number" && lowVolResult.atr > 0, "expected valid numerical ATR");
assert(lowVolResult.volatilityState === "LOW", `expected LOW volatilityState, got ${lowVolResult.volatilityState}`);
// clamp(3.0 * 0.4 = 1.2, 2.5, 10.0) = 2.5
assert(lowVolResult.thresholds?.oneMin === 2.5, `expected bounded 1M threshold 2.5, got ${lowVolResult.thresholds?.oneMin}`);
// clamp(3.0 * 0.6 = 1.8, 4.0, 15.0) = 4.0
assert(lowVolResult.thresholds?.threeMin === 4.0, `expected bounded 3M threshold 4.0, got ${lowVolResult.thresholds?.threeMin}`);
// clamp(3.0 * 0.9 = 2.7, 6.0, 22.5) = 6.0
assert(lowVolResult.thresholds?.fiveMin === 6.0, `expected bounded 5M threshold 6.0, got ${lowVolResult.thresholds?.fiveMin}`);
// clamp(3.0 * 1.8 = 5.4, 12.0, 45.0) = 12.0
assert(lowVolResult.thresholds?.fifteenMin === 12.0, `expected bounded 15M threshold 12.0, got ${lowVolResult.thresholds?.fifteenMin}`);

// ------------------------------------------------------------
// TEST 9: High Volatility History (ATR ~20.0 pts)
// 16 bars with 20 pts move per bar -> ATR = 20.0 pts -> VolatilityState = HIGH
// ------------------------------------------------------------
const highVolHistory = samples(Array.from({ length: 16 }, (_, index) => 24_000 + index * 20));
const highVolResult = calculatePriceActionConfirmation({
  overallBias: "BULLISH",
  currentPrice: 24_300,
  history: highVolHistory,
});
assert(highVolResult.volatilityState === "HIGH", `expected HIGH volatilityState, got ${highVolResult.volatilityState}`);
assert(typeof highVolResult.atr === "number" && highVolResult.atr >= 18.0, "expected ATR >= 18.0 pts");
// clamp(20.0 * 0.4 = 8.0, 2.5, 10.0) = 8.0
assert(highVolResult.thresholds?.oneMin === 8.0, `expected 1M threshold 8.0, got ${highVolResult.thresholds?.oneMin}`);
// clamp(20.0 * 0.6 = 12.0, 4.0, 15.0) = 12.0
assert(highVolResult.thresholds?.threeMin === 12.0, `expected 3M threshold 12.0, got ${highVolResult.thresholds?.threeMin}`);
// clamp(20.0 * 0.9 = 18.0, 6.0, 22.5) = 18.0
assert(highVolResult.thresholds?.fiveMin === 18.0, `expected 5M threshold 18.0, got ${highVolResult.thresholds?.fiveMin}`);
// clamp(20.0 * 1.8 = 36.0, 12.0, 45.0) = 36.0
assert(highVolResult.thresholds?.fifteenMin === 36.0, `expected 15M threshold 36.0, got ${highVolResult.thresholds?.fifteenMin}`);

// ------------------------------------------------------------
// TEST 10: High Volatility Noise Filtering
// Under high volatility (ATR=20, 1M threshold=8.0), a +5 pt noise move does NOT trigger 1M bullish.
// ------------------------------------------------------------
const noisePrices = Array.from({ length: 15 }, (_, index) => 24_000 + (index % 2 === 0 ? 20 : -20));
noisePrices.push(24_025); // +5 pt noise move from prior sample (24020 -> 24025)
const noiseResult = calculatePriceActionConfirmation({
  overallBias: "BULLISH",
  currentPrice: 24_025,
  history: samples(noisePrices),
});
assert(noiseResult.volatilityState === "HIGH", "expected HIGH volatility state");
assert(noiseResult.thresholds?.oneMin && noiseResult.thresholds.oneMin >= 8.0, "expected 1M threshold >= 8.0");
assert(noiseResult.oneMinDirection === "NEUTRAL", "expected +5 pt move under high volatility to be treated as NEUTRAL noise");
  });

  it("uses reduced configurable DIRECTION_REVERSAL_BUFFER (default 0.5) for earlier 5M turns", () => {
    assert(
      PRICE_ACTION_CONFIG.DIRECTION_REVERSAL_BUFFER === 0.5,
      `expected default DIRECTION_REVERSAL_BUFFER to be 0.5, got ${PRICE_ACTION_CONFIG.DIRECTION_REVERSAL_BUFFER}`
    );

    // 16 samples with small variance so 15M/5M history is built cleanly;
    // ATR=3.0 => low-vol bounded 5M threshold is 6.0 pts.
    // With buffer 0.5, a +7.0 pt 5M move should turn BULLISH (whereas +2.0 buffer needed >= 8.0).
    const basePrices = [
      24_000, 24_003, 24_006, 24_009, 24_012, 24_015, 24_018, 24_021,
      24_024, 24_027, 24_030, 24_031, 24_032, 24_033, 24_035, 24_037,
    ];
    const history = samples(basePrices); // 5M change: 24037 - 24030 = +7.0

    const defaultResult = calculatePriceActionConfirmation({
      overallBias: "BULLISH",
      currentPrice: 24_037,
      history,
    });
    assert(
      defaultResult.fiveMinDirection === "BULLISH",
      `expected 5M direction BULLISH with 0.5 buffer on +7.0 move (threshold ${defaultResult.thresholds?.fiveMin}), got ${defaultResult.fiveMinDirection}`
    );

    const widerBufferResult = calculatePriceActionConfirmation({
      overallBias: "BULLISH",
      currentPrice: 24_037,
      history,
      directionReversalBuffer: 2,
    });
    assert(
      widerBufferResult.fiveMinDirection === "NEUTRAL",
      `expected 5M direction NEUTRAL with 2.0 buffer on +7.0 move (threshold ${widerBufferResult.thresholds?.fiveMin}), got ${widerBufferResult.fiveMinDirection}`
    );
  });
});
