import { describe, expect, it } from "vitest";

import {
  calculateSniperTrigger,
  type SniperTriggerInput,
} from "./sniperTriggerEngine";

function baseInput(
  overrides: Partial<SniperTriggerInput> = {}
): SniperTriggerInput {
  return {
    direction: "LONG",

    quality: {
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
    },

    currentPrice: 1010,
    triggerPrice: 1000,

    retestLow: 995,
    retestHigh: 1005,

    extensionATR: 0.5,

    atr: 10,

    triggerConfirmed: true,
    retestConfirmed: true,

    chaseRisk: false,

    ...overrides,
  };
}

describe("sniperTriggerEngine", () => {
  it("creates an ENTRY_READY LONG setup", () => {
    const result = calculateSniperTrigger(
      baseInput()
    );

    expect(result.state).toBe("ENTRY_READY");
    expect(result.direction).toBe("LONG");
    expect(result.triggerReady).toBe(true);

    expect(result.entryPrice).not.toBeNull();
    expect(result.stopLoss).not.toBeNull();
    expect(result.target1).not.toBeNull();
    expect(result.target2).not.toBeNull();
  });

  it("creates an ENTRY_READY SHORT setup", () => {
    const result = calculateSniperTrigger(
      baseInput({
        direction: "SHORT",

        quality: {
          ...baseInput().quality,
          direction: "SHORT",
          marketRegime: "TRENDING_DOWN",
          structure15m: "BEARISH",
          momentum5m: "BEARISH",
          oiSignal: "SHORT_BUILDUP",
          atmVwapBias: "BEARISH",
          fourLegBias: "BEARISH",
          breakoutRetest: "BEARISH",
        },
      })
    );

    expect(result.state).toBe("ENTRY_READY");
    expect(result.direction).toBe("SHORT");
    expect(result.triggerReady).toBe(true);
  });

  it("returns DATA_NOT_READY when quality data is unavailable", () => {
    const result = calculateSniperTrigger(
      baseInput({
        quality: {
          ...baseInput().quality,
          dataReady: false,
        },
      })
    );

    expect(result.state).toBe("DATA_NOT_READY");
    expect(result.triggerReady).toBe(false);
  });

  it("hard-vetoes AVOID", () => {
    const result = calculateSniperTrigger(
      baseInput({
        quality: {
          ...baseInput().quality,
          agreementState: "AVOID",
        },
      })
    );

    expect(result.state).toBe("AVOID");
    expect(result.triggerReady).toBe(false);
  });

  it("does not trigger when agreement is WATCH", () => {
    const result = calculateSniperTrigger(
      baseInput({
        quality: {
          ...baseInput().quality,
          agreementState: "WATCH",
        },
      })
    );

    expect(result.state).toBe("WAIT");
    expect(result.triggerReady).toBe(false);
  });

 it("does not trigger when quality is not qualified", () => {
  const result = calculateSniperTrigger(
    baseInput({
      quality: {
        ...baseInput().quality,
        oiPriceConfirmed: false,
      },
    })
  );

  expect(result.state).toBe("WAIT");
  expect(result.triggerReady).toBe(false);
});

  it("requires a trigger price", () => {
    const result = calculateSniperTrigger(
      baseInput({
        triggerPrice: null,
      })
    );

    expect(result.state).toBe("WAIT");
    expect(result.triggerReady).toBe(false);
  });

  it("allows 1.5x ATR extension within the widened 1.75x breakout window", () => {
    const result = calculateSniperTrigger(
      baseInput({
        extensionATR: 1.5,
      })
    );

    expect(result.state).toBe("ENTRY_READY");
    expect(result.triggerReady).toBe(true);
  });

  it("rejects an overextended move (> 1.75x ATR)", () => {
    const result = calculateSniperTrigger(
      baseInput({
        extensionATR: 1.85,
      })
    );

    expect(result.state).toBe("WAIT");
    expect(result.triggerReady).toBe(false);
  });

  it("rejects explicit chase risk", () => {
    const result = calculateSniperTrigger(
      baseInput({
        chaseRisk: true,
      })
    );

    expect(result.state).toBe("WAIT");
    expect(result.triggerReady).toBe(false);
  });

  it("rejects opposing 15M structure", () => {
    const result = calculateSniperTrigger(
      baseInput({
        quality: {
          ...baseInput().quality,
          structure15m: "BEARISH",
        },
      })
    );

    expect(result.state).toBe("WAIT");
    expect(result.triggerReady).toBe(false);
  });

  it("rejects opposing 5M momentum", () => {
    const result = calculateSniperTrigger(
      baseInput({
        quality: {
          ...baseInput().quality,
          momentum5m: "BEARISH",
        },
      })
    );

    expect(result.state).toBe("WAIT");
    expect(result.triggerReady).toBe(false);
  });

  it("requires directional OI/price confirmation", () => {
    const result = calculateSniperTrigger(
      baseInput({
        quality: {
          ...baseInput().quality,
          oiPriceConfirmed: false,
        },
      })
    );

    expect(result.state).toBe("WAIT");
    expect(result.triggerReady).toBe(false);
  });

  it("requires VWAP confirmation", () => {
    const result = calculateSniperTrigger(
      baseInput({
        quality: {
          ...baseInput().quality,
          atmVwapConfirmed: false,
        },
      })
    );

    expect(result.state).toBe("WAIT");
    expect(result.triggerReady).toBe(false);
  });

  it("prefers breakout-retest trigger", () => {
    const result = calculateSniperTrigger(
      baseInput()
    );

    expect(result.triggerType).toBe(
      "BREAKOUT_RETEST"
    );
  });

  it("waits when no trigger is confirmed", () => {
    const result = calculateSniperTrigger(
      baseInput({
        triggerConfirmed: false,
        retestConfirmed: false,
      })
    );

    expect(result.state).toBe("WAIT");
    expect(result.triggerReady).toBe(false);
  });

  it("accepts a confirmed momentum breakout", () => {
    const result = calculateSniperTrigger(
      baseInput({
        quality: {
          ...baseInput().quality,
          breakoutRetestConfirmed: false,
        },
        triggerConfirmed: true,
        retestConfirmed: false,
      })
    );

    expect(result.state).toBe("ENTRY_READY");
    expect(result.triggerType).toBe(
      "MOMENTUM_BREAKOUT"
    );
  });

  it("uses explicit invalidation price when supplied", () => {
    const result = calculateSniperTrigger(
      baseInput({
        invalidationPrice: 985,
      })
    );

    expect(result.state).toBe("ENTRY_READY");
    expect(result.stopLoss).toBe(985);
  });

  it("uses ATR when explicit invalidation is absent", () => {
    const result = calculateSniperTrigger(
      baseInput({
        invalidationPrice: null,
      })
    );

    expect(result.state).toBe("ENTRY_READY");
    expect(result.stopLoss).not.toBeNull();
  });

  it("rejects LONG invalidation above entry", () => {
    const result = calculateSniperTrigger(
      baseInput({
        invalidationPrice: 1020,
      })
    );

    expect(result.state).toBe("WAIT");
    expect(result.triggerReady).toBe(false);
  });

  it("rejects SHORT invalidation below entry", () => {
    const result = calculateSniperTrigger(
      baseInput({
        direction: "SHORT",

        quality: {
          ...baseInput().quality,
          direction: "SHORT",
          marketRegime: "TRENDING_DOWN",
          structure15m: "BEARISH",
          momentum5m: "BEARISH",
          oiSignal: "SHORT_BUILDUP",
          atmVwapBias: "BEARISH",
          fourLegBias: "BEARISH",
          breakoutRetest: "BEARISH",
        },

        invalidationPrice: 990,
      })
    );

    expect(result.state).toBe("WAIT");
    expect(result.triggerReady).toBe(false);
  });

  it("calculates positive risk and rewards", () => {
    const result = calculateSniperTrigger(
      baseInput()
    );

    expect(result.risk).toBeGreaterThan(0);
    expect(result.reward1).toBeGreaterThan(0);
    expect(result.reward2).toBeGreaterThan(
      result.reward1
    );
  });

  it("maintains minimum risk reward", () => {
    const result = calculateSniperTrigger(
      baseInput()
    );

    expect(result.riskReward1).toBeGreaterThanOrEqual(
      1.5
    );
  });

  it("keeps the entry inside the retest zone", () => {
    const result = calculateSniperTrigger(
      baseInput({
        currentPrice: 1002,
        retestLow: 995,
        retestHigh: 1005,
      })
    );

    expect(result.entryPrice).toBeGreaterThanOrEqual(
      995
    );

    expect(result.entryPrice).toBeLessThanOrEqual(
      1005
    );
  });

  it("provides decision reasons", () => {
    const result = calculateSniperTrigger(
      baseInput()
    );

    expect(result.reason.length).toBeGreaterThan(0);
    expect(result.factors.length).toBeGreaterThan(0);
  });

  it("keeps risk reward values finite", () => {
    const result = calculateSniperTrigger(
      baseInput()
    );

    expect(Number.isFinite(result.riskReward1)).toBe(
      true
    );

    expect(Number.isFinite(result.riskReward2)).toBe(
      true
    );
  });

  it("does not reject 1.5R trigger due to IEEE-754 rounding drift at 25190.05", () => {
    const result = calculateSniperTrigger(
      baseInput({
        direction: "SHORT",
        quality: {
          ...baseInput().quality,
          direction: "SHORT",
          marketRegime: "TRENDING_DOWN",
          structure15m: "BEARISH",
          momentum5m: "BEARISH",
          oiSignal: "SHORT_BUILDUP",
          atmVwapBias: "BEARISH",
          fourLegBias: "BEARISH",
          breakoutRetest: "BEARISH",
          breakoutRetestConfirmed: true,
        },
        currentPrice: 25190.05,
        triggerPrice: 25190.05,
        retestLow: 25190.05,
        retestHigh: 25190.05,
        atr: 10,
        invalidationPrice: null,
        triggerConfirmed: true,
        retestConfirmed: true,
        chaseRisk: false,
      })
    );

    expect(result.state).toBe("ENTRY_READY");
    expect(result.triggerReady).toBe(true);
    expect(result.riskReward1).toBe(1.5);
  });
});