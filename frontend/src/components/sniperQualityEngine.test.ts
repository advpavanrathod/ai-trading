import { describe, expect, it } from "vitest";

import {
  calculateSniperQuality,
  type SniperQualityInput,
} from "./sniperQualityEngine";

function baseInput(
  overrides: Partial<SniperQualityInput> = {}
): SniperQualityInput {
  return {
    direction: "LONG",

    agreementState: "SNIPER_ARMED",
    agreementCount: 8,

    marketRegime: "TRENDING_UP",

    structure15m: "BULLISH",
    momentum5m: "BULLISH",

    oiSignal: "LONG_BUILDUP",
    oiPriceConfirmed: true,

    volumeRatio: 1.8,
    volumeConfirmed: true,

    atmVwapBias: "BULLISH",
    atmVwapConfirmed: true,

    fourLegBias: "BULLISH",
    fourLegStable: true,
    fourLegConfirmed: true,

    breakoutRetest: "BULLISH",
    breakoutRetestConfirmed: true,

    liquidity: {
      state: "HIGH",
      score: 95,
      reason: "Strong liquidity",
    },

    dataReady: true,

    dangerousMarket: false,
    reversalCooldown: false,

    ...overrides,
  };
}

describe("sniperQualityEngine", () => {
  it("returns a high-quality LONG setup for a clean sniper setup", () => {
    const result = calculateSniperQuality(baseInput());

    expect(result.state).toBe("QUALIFIED");
    expect(result.direction).toBe("LONG");
    expect(result.score).toBeGreaterThanOrEqual(80);
    expect(result.score).toBeLessThanOrEqual(100);
    expect(result.triggerReady).toBe(true);
  });

  it("returns a high-quality SHORT setup when all signals are bearish", () => {
    const result = calculateSniperQuality(
      baseInput({
        direction: "SHORT",
        marketRegime: "TRENDING_DOWN",
        structure15m: "BEARISH",
        momentum5m: "BEARISH",
        oiSignal: "SHORT_BUILDUP",
        atmVwapBias: "BEARISH",
        fourLegBias: "BEARISH",
        breakoutRetest: "BEARISH",
      })
    );

    expect(result.state).toBe("QUALIFIED");
    expect(result.direction).toBe("SHORT");
    expect(result.score).toBeGreaterThanOrEqual(80);
    expect(result.triggerReady).toBe(true);
  });

  it("does not qualify when sniper agreement is only WATCH, but exposes developing score", () => {
    const result = calculateSniperQuality(
      baseInput({
        agreementState: "WATCH",
        agreementCount: 6,
        volumeRatio: 0.8,
        breakoutRetest: "NONE",
        breakoutRetestConfirmed: false,
      })
    );

    expect(result.state).toBe("WATCH");
    expect(result.triggerReady).toBe(false);
    expect(result.score).toBe(85);
  });

  it("hard-vetoes AVOID agreement state", () => {
    const result = calculateSniperQuality(
      baseInput({
        agreementState: "AVOID",
      })
    );

    expect(result.state).toBe("AVOID");
    expect(result.triggerReady).toBe(false);
    expect(result.score).toBe(0);
  });

  it("returns DATA_NOT_READY when upstream data is not ready", () => {
    const result = calculateSniperQuality(
      baseInput({
        dataReady: false,
      })
    );

    expect(result.state).toBe("DATA_NOT_READY");
    expect(result.triggerReady).toBe(false);
  });

  it("hard-vetoes dangerous market conditions", () => {
    const result = calculateSniperQuality(
      baseInput({
        dangerousMarket: true,
      })
    );

    expect(result.state).toBe("AVOID");
    expect(result.triggerReady).toBe(false);
    expect(result.score).toBe(0);
  });

  it("hard-vetoes reversal cooldown", () => {
    const result = calculateSniperQuality(
      baseInput({
        reversalCooldown: true,
      })
    );

    expect(result.state).toBe("AVOID");
    expect(result.triggerReady).toBe(false);
    expect(result.score).toBe(0);
  });

  it("rejects low liquidity even when technical signals are strong", () => {
    const result = calculateSniperQuality(
      baseInput({
        liquidity: {
          state: "LOW",
          score: 20,
          reason: "Insufficient liquidity",
        },
      })
    );

    expect(result.state).toBe("AVOID");
    expect(result.triggerReady).toBe(false);
  });

  it("does not qualify when 15M structure opposes the trade direction", () => {
    const result = calculateSniperQuality(
      baseInput({
        structure15m: "BEARISH",
      })
    );

    expect(result.state).toBe("WATCH");
    expect(result.triggerReady).toBe(false);
  });

  it("does not qualify when 5M momentum opposes the trade direction", () => {
    const result = calculateSniperQuality(
      baseInput({
        momentum5m: "BEARISH",
      })
    );

    expect(result.state).toBe("WATCH");
    expect(result.triggerReady).toBe(false);
  });

  it("does not qualify without directional OI/price confirmation", () => {
    const result = calculateSniperQuality(
      baseInput({
        oiPriceConfirmed: false,
      })
    );

    expect(result.state).toBe("WATCH");
    expect(result.triggerReady).toBe(false);
  });

  it("does not qualify when ATM VWAP opposes the trade", () => {
    const result = calculateSniperQuality(
      baseInput({
        atmVwapBias: "BEARISH",
        atmVwapConfirmed: true,
      })
    );

    expect(result.state).toBe("WATCH");
    expect(result.triggerReady).toBe(false);
  });

  it("does not qualify when four-leg confirmation opposes the trade", () => {
    const result = calculateSniperQuality(
      baseInput({
        fourLegBias: "BEARISH",
        fourLegStable: true,
        fourLegConfirmed: true,
      })
    );

    expect(result.state).toBe("WATCH");
    expect(result.triggerReady).toBe(false);
  });

  it("does not block a clean aligned trend when breakout-retest opposes, but blocks when sideways", () => {
    const driftResult = calculateSniperQuality(
      baseInput({
        breakoutRetest: "BEARISH",
        breakoutRetestConfirmed: true,
      })
    );
    expect(driftResult.state).toBe("QUALIFIED");
    expect(driftResult.triggerReady).toBe(true);

    const sidewaysResult = calculateSniperQuality(
      baseInput({
        marketRegime: "SIDEWAYS",
        breakoutRetest: "BEARISH",
        breakoutRetestConfirmed: true,
      })
    );
    expect(sidewaysResult.state).toBe("WATCH");
    expect(sidewaysResult.triggerReady).toBe(false);
  });

  it("does not qualify a sideways market without EARLY_MOMENTUM confirmation", () => {
    const result = calculateSniperQuality(
      baseInput({
        marketRegime: "SIDEWAYS",
        volumeRatio: 0.9,
        volumeConfirmed: false,
      })
    );

    expect(result.state).toBe("WATCH");
    expect(result.triggerReady).toBe(false);
  });

  it("qualifies a sideways market under strict EARLY_MOMENTUM bypass (score >= 85)", () => {
    const result = calculateSniperQuality(
      baseInput({
        marketRegime: "SIDEWAYS",
      })
    );

    expect(result.state).toBe("QUALIFIED");
    expect(result.triggerReady).toBe(true);
    expect(result.score).toBe(85);
  });

  it("allows early 3M impulse when 5M is NEUTRAL and 15M is NEUTRAL, but blocks opposing 15M", () => {
    const neutral15m = calculateSniperQuality(
      baseInput({
        momentum5m: "NEUTRAL",
        impulse3m: "BULLISH",
        structure15m: "NEUTRAL",
      })
    );
    const neutralFactor = neutral15m.factors.find((f) => f.key === "MOMENTUM_5M");
    expect(neutralFactor?.status).toBe("PASS");
    expect(neutralFactor?.points).toBe(15);

    const opposing15m = calculateSniperQuality(
      baseInput({
        momentum5m: "NEUTRAL",
        impulse3m: "BULLISH",
        structure15m: "BEARISH",
      })
    );
    const opposingFactor = opposing15m.factors.find((f) => f.key === "MOMENTUM_5M");
    expect(opposingFactor?.status).toBe("NEUTRAL");
    expect(opposingFactor?.points).toBe(0);
  });

  it("does not qualify neutral OI signal", () => {
    const result = calculateSniperQuality(
      baseInput({
        oiSignal: "NEUTRAL",
        oiPriceConfirmed: false,
      })
    );

    expect(result.state).toBe("WATCH");
    expect(result.triggerReady).toBe(false);
  });

  it("accepts SHORT_COVERING as directional confirmation for LONG", () => {
    const result = calculateSniperQuality(
      baseInput({
        direction: "LONG",
        oiSignal: "SHORT_COVERING",
      })
    );

    expect(result.state).toBe("QUALIFIED");
    expect(result.direction).toBe("LONG");
  });

  it("accepts LONG_UNWINDING as directional confirmation for SHORT", () => {
    const result = calculateSniperQuality(
      baseInput({
        direction: "SHORT",
        marketRegime: "TRENDING_DOWN",
        structure15m: "BEARISH",
        momentum5m: "BEARISH",
        oiSignal: "LONG_UNWINDING",
        atmVwapBias: "BEARISH",
        fourLegBias: "BEARISH",
        breakoutRetest: "BEARISH",
      })
    );

    expect(result.state).toBe("QUALIFIED");
    expect(result.direction).toBe("SHORT");
  });

  it("keeps score within 0-100", () => {
    const result = calculateSniperQuality(baseInput());

    expect(result.score).toBeGreaterThanOrEqual(0);
    expect(result.score).toBeLessThanOrEqual(100);
  });

  it("provides reasons for the quality decision", () => {
    const result = calculateSniperQuality(baseInput());

    expect(result.reason.length).toBeGreaterThan(0);
    expect(result.factors.length).toBeGreaterThan(0);
  });

  // ==========================================================
  // STEP 39 — QUALITY 3M IMPULSE & RVOL TESTS
  // ==========================================================

  it("qualifies when 5M momentum and 3M impulse both support the direction", () => {
    const result = calculateSniperQuality(
      baseInput({
        momentum5m: "BULLISH",
        impulse3m: {
          direction: "BULLISH",
          change: 8.0,
          strength: "STRONG",
        },
        volumeRatio: 1.4,
        rvolLevel: "ELEVATED",
      })
    );

    expect(result.state).toBe("QUALIFIED");
    const momentumFactor = result.factors.find((f) => f.key === "MOMENTUM_5M");
    const volumeFactor = result.factors.find((f) => f.key === "VOLUME");

    expect(momentumFactor?.status).toBe("PASS");
    expect(momentumFactor?.points).toBe(15);
    expect(momentumFactor?.maxPoints).toBe(15);
    expect(momentumFactor?.reason).toContain("5M momentum and 3M impulse support LONG");
    expect(volumeFactor?.status).toBe("PASS");
    expect(volumeFactor?.points).toBe(10);
    expect(volumeFactor?.reason).toContain("1.40x average");
  });

  it("awards partial momentum quality score (8/15) on minor 3M pullback inside aligned 15M+5M TRENDING regime", () => {
    const result = calculateSniperQuality(
      baseInput({
        marketRegime: "TRENDING_UP",
        structure15m: "BULLISH",
        momentum5m: "BULLISH",
        impulse3m: "BEARISH",
      })
    );

    const momentumFactor = result.factors.find((f) => f.key === "MOMENTUM_5M");
    expect(momentumFactor?.status).toBe("NEUTRAL");
    expect(momentumFactor?.points).toBe(8);
    expect(momentumFactor?.reason).toContain("partial credit (8/15)");

    const unaligned = calculateSniperQuality(
      baseInput({
        marketRegime: "SIDEWAYS",
        momentum5m: "BULLISH",
        impulse3m: "BEARISH",
      })
    );
    const unalignedFactor = unaligned.factors.find((f) => f.key === "MOMENTUM_5M");
    expect(unalignedFactor?.status).toBe("NEUTRAL");
    expect(unalignedFactor?.points).toBe(0);
    expect(unalignedFactor?.reason).toContain("counter-impulse conflict");
  });

  it("gives 0 volume score when relative volume is below normal (<1.05)", () => {
    const result = calculateSniperQuality(
      baseInput({
        volumeRatio: 0.65,
        rvolLevel: "LOW",
      })
    );

    const volumeFactor = result.factors.find((f) => f.key === "VOLUME");
    expect(volumeFactor?.status).toBe("NEUTRAL");
    expect(volumeFactor?.points).toBe(0);
    expect(volumeFactor?.reason).toContain("Relative volume is below normal");
  });

  it("sums factor maxPoints to exactly 100 and qualifies cleanly at 100/100", () => {
    const result = calculateSniperQuality(baseInput());
    const maxSum = result.factors.reduce((sum, f) => sum + f.maxPoints, 0);
    expect(maxSum).toBe(100);
    expect(result.score).toBe(100);
    expect(result.state).toBe("QUALIFIED");
  });
});