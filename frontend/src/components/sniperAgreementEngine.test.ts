import { describe, expect, it } from "vitest";
import {
  calculateSniperAgreement,
  inferAtmOiAgreement,
  type SniperAgreementInput,
} from "./sniperAgreementEngine";

function baseInput(): SniperAgreementInput {
  return {
    direction: "LONG",
    marketRegime: "TRENDING_UP",
    structure15m: "BULLISH",
    momentum5m: "BULLISH",
    oiSignal: "LONG_BUILDUP",
    oiPriceConfirmed: true,
    oiPriceReason: "Price rising with OI expansion.",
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
      score: 90,
      reason: "Strong participation.",
    },
    dataReady: true,
    dangerousMarket: false,
    reversalCooldown: false,
    existingEngineVeto: false,
  };
}

describe("sniperAgreementEngine", () => {
  it("arms a clean 8/8 bullish setup", () => {
    const result = calculateSniperAgreement(baseInput());

    expect(result.state).toBe("SNIPER_ARMED");
    expect(result.direction).toBe("LONG");
    expect(result.agreementCount).toBe(8);
    expect(result.score).toBe(100);
  });

  it("arms a 7/8 setup when one non-critical leg is neutral", () => {
    const input = {
      ...baseInput(),
      breakoutRetest: "NONE" as const,
      breakoutRetestConfirmed: undefined,
    };

    const result = calculateSniperAgreement(input);

    expect(result.state).toBe("SNIPER_ARMED");
    expect(result.agreementCount).toBe(7);
    expect(result.score).toBe(95);
  });

  it("does not arm 6/8 even when score is otherwise respectable", () => {
    const input = {
      ...baseInput(),
      breakoutRetest: "NONE" as const,
      atmVwapBias: "NEUTRAL" as const,
      atmVwapConfirmed: undefined,
    };

    const result = calculateSniperAgreement(input);

    expect(result.state).toBe("WATCH");
    expect(result.agreementCount).toBe(6);
  });

  it("hard-vetoes low liquidity", () => {
    const input = {
      ...baseInput(),
      liquidity: {
        state: "MEDIUM" as const,
        score: 65,
        reason: "Participation is only moderate.",
      },
    };

    const result = calculateSniperAgreement(input);

    expect(result.state).toBe("AVOID");
    expect(result.hardVetoes).toContain("LIQUIDITY_MEDIUM");
  });

  it("hard-vetoes dangerous market conditions", () => {
    const result = calculateSniperAgreement({
      ...baseInput(),
      dangerousMarket: true,
    });

    expect(result.state).toBe("AVOID");
    expect(result.hardVetoes).toContain("DANGEROUS_MARKET");
  });

  it("returns DATA_NOT_READY when live data is not ready", () => {
    const result = calculateSniperAgreement({
      ...baseInput(),
      dataReady: false,
    });

    expect(result.state).toBe("DATA_NOT_READY");
    expect(result.direction).toBeNull();
  });

  it("rejects an opposing 15M structure", () => {
    const result = calculateSniperAgreement({
      ...baseInput(),
      structure15m: "BEARISH",
    });

    expect(result.state).toBe("WATCH");
    expect(result.agreementCount).toBe(7);
    expect(result.legs.find((l) => l.key === "STRUCTURE_15M")?.status).toBe("FAIL");
  });

  it("rejects opposing four-leg confirmation", () => {
    const result = calculateSniperAgreement({
      ...baseInput(),
      fourLegBias: "BEARISH",
      fourLegStable: true,
      fourLegConfirmed: true,
    });

    expect(result.state).toBe("WATCH");
    expect(result.legs.find((l) => l.key === "FOUR_LEG_STABILITY")?.status).toBe("FAIL");
  });

  it("requires directional OI/price confirmation", () => {
    const result = calculateSniperAgreement({
      ...baseInput(),
      oiPriceConfirmed: false,
      oiSignal: "NEUTRAL",
    });

    expect(result.state).toBe("WATCH");
    expect(result.legs.find((l) => l.key === "OI_PRICE")?.status).toBe("NEUTRAL");
  });

  it("rejects a sideways market when EARLY_MOMENTUM confirmation is incomplete", () => {
    const result = calculateSniperAgreement({
      ...baseInput(),
      marketRegime: "SIDEWAYS",
      volumeRatio: 0.9,
      volumeConfirmed: false,
    });

    expect(result.state).toBe("WATCH");
    expect(result.legs.find((l) => l.key === "MARKET_REGIME")?.status).toBe("NEUTRAL");
  });

  it("allows EARLY_MOMENTUM bypass when MARKET_REGIME is SIDEWAYS or STRUCTURE_15M is NEUTRAL with score >= 85", () => {
    const sidewaysBypass = calculateSniperAgreement({
      ...baseInput(),
      marketRegime: "SIDEWAYS",
    });
    expect(sidewaysBypass.state).toBe("SNIPER_ARMED");
    expect(sidewaysBypass.score).toBe(85);
    expect(sidewaysBypass.agreementCount).toBe(7);

    const neutral15mBypass = calculateSniperAgreement({
      ...baseInput(),
      structure15m: "NEUTRAL",
    });
    expect(neutral15mBypass.state).toBe("SNIPER_ARMED");
    expect(neutral15mBypass.score).toBe(90);
    expect(neutral15mBypass.agreementCount).toBe(7);
  });

  it("can infer ATM CE/PE OI agreement without inventing a signal", () => {
    const rows = [
      {
        strike: 25000,
        optionType: "CE" as const,
        token: "1",
        ltp: 100,
        oi: 1000,
        volume: 500,
        oneMin: { oiChange: 100, priceChange: 5, signal: "LONG_BUILDUP" as const },
        instant: { oiChange: 10, priceChange: 1, signal: "LONG_BUILDUP" as const },
        fiveMin: { oiChange: 150, priceChange: 8, signal: "LONG_BUILDUP" as const },
        oiEvent: {
          event: "LONG_BUILDUP" as const,
          strength: "NORMAL" as const,
          confidence: 80,
          priceChange: 5,
          priceChangePct: 5,
          oiChange: 100,
          oiChangePct: 10,
          volumeChange: 100,
          volumeRatio: 1.5,
          reason: "test",
        },
      },
      {
        strike: 25000,
        optionType: "PE" as const,
        token: "2",
        ltp: 80,
        oi: 900,
        volume: 450,
        oneMin: { oiChange: -80, priceChange: -4, signal: "SHORT_COVERING" as const },
        instant: { oiChange: -10, priceChange: -1, signal: "SHORT_COVERING" as const },
        fiveMin: { oiChange: -120, priceChange: -6, signal: "SHORT_COVERING" as const },
        oiEvent: {
          event: "SHORT_COVERING" as const,
          strength: "NORMAL" as const,
          confidence: 75,
          priceChange: -4,
          priceChangePct: -5,
          oiChange: -80,
          oiChangePct: -8,
          volumeChange: 90,
          volumeRatio: 1.4,
          reason: "test",
        },
      },
    ];

    const result = inferAtmOiAgreement(rows, 25000, "LONG");

    expect(result.confirmed).toBe(true);
    expect(result.signal).toBe("LONG_BUILDUP");
  });

  it("does not treat neutral ATM OI as confirmation", () => {
    const rows = [
      {
        strike: 25000,
        optionType: "CE" as const,
        token: "1",
        ltp: 100,
        oi: 1000,
        volume: 500,
        oneMin: { oiChange: 0, priceChange: 0, signal: "NEUTRAL" as const },
        instant: { oiChange: 0, priceChange: 0, signal: "NEUTRAL" as const },
        fiveMin: { oiChange: 0, priceChange: 0, signal: "NEUTRAL" as const },
        oiEvent: {
          event: "NONE" as const,
          strength: "NORMAL" as const,
          confidence: 0,
          priceChange: 0,
          priceChangePct: 0,
          oiChange: 0,
          oiChangePct: 0,
          volumeChange: 0,
          volumeRatio: 1,
          reason: "test",
        },
      },
      {
        strike: 25000,
        optionType: "PE" as const,
        token: "2",
        ltp: 80,
        oi: 900,
        volume: 450,
        oneMin: { oiChange: 0, priceChange: 0, signal: "NEUTRAL" as const },
        instant: { oiChange: 0, priceChange: 0, signal: "NEUTRAL" as const },
        fiveMin: { oiChange: 0, priceChange: 0, signal: "NEUTRAL" as const },
        oiEvent: {
          event: "NONE" as const,
          strength: "NORMAL" as const,
          confidence: 0,
          priceChange: 0,
          priceChangePct: 0,
          oiChange: 0,
          oiChangePct: 0,
          volumeChange: 0,
          volumeRatio: 1,
          reason: "test",
        },
      },
    ];

    const result = inferAtmOiAgreement(rows, 25000, "LONG");

    expect(result.confirmed).toBe(false);
    expect(result.signal).toBeNull();
  });

  // ==========================================================
  // STEP 39 — 3M IMPULSE & RVOL TESTS
  // ==========================================================

  it("strengthens momentum leg when 5M momentum and 3M impulse both agree", () => {
    const input = {
      ...baseInput(),
      momentum5m: "BULLISH" as const,
      impulse3m: {
        direction: "BULLISH" as const,
        change: 8.5,
        percent: 0.035,
        strength: "STRONG",
        isReady: true,
      },
      volumeRatio: 1.45,
      rvolLevel: "ELEVATED" as const,
    };

    const result = calculateSniperAgreement(input);
    const momentumLeg = result.legs.find((l) => l.key === "MOMENTUM_5M");
    const volumeLeg = result.legs.find((l) => l.key === "VOLUME");

    expect(momentumLeg?.status).toBe("PASS");
    expect(momentumLeg?.points).toBe(15);
    expect(momentumLeg?.reason).toContain("5M momentum and 3M impulse confirm LONG");
    expect(volumeLeg?.status).toBe("PASS");
    expect(volumeLeg?.points).toBe(10);
    expect(volumeLeg?.reason).toContain("1.45x RVOL");
    expect(result.state).toBe("SNIPER_ARMED");
  });

  it("awards partial momentum credit (8/15) on minor 3M pullback inside aligned 15M+5M TRENDING regime", () => {
    const input = {
      ...baseInput(),
      marketRegime: "TRENDING_UP" as const,
      structure15m: "BULLISH" as const,
      momentum5m: "BULLISH" as const,
      impulse3m: {
        direction: "BEARISH" as const,
        change: -6.0,
        percent: -0.025,
        strength: "NORMAL",
        isReady: true,
      },
    };

    const result = calculateSniperAgreement(input);
    const momentumLeg = result.legs.find((l) => l.key === "MOMENTUM_5M");

    expect(momentumLeg?.status).toBe("NEUTRAL");
    expect(momentumLeg?.points).toBe(8);
    expect(momentumLeg?.reason).toContain("partial credit (8/15)");

    // Outside aligned TRENDING regime, counter-impulse still gets 0 pts
    const unaligned = calculateSniperAgreement({
      ...input,
      marketRegime: "SIDEWAYS" as const,
    });
    const unalignedLeg = unaligned.legs.find((l) => l.key === "MOMENTUM_5M");
    expect(unalignedLeg?.status).toBe("NEUTRAL");
    expect(unalignedLeg?.points).toBe(0);
    expect(unalignedLeg?.reason).toContain("counter-impulse conflict");
  });

  it("enables early 3M impulse when 5M is neutral and 15M structure is aligned", () => {
    const input = {
      ...baseInput(),
      structure15m: "BULLISH" as const,
      momentum5m: "NEUTRAL" as const,
      impulse3m: {
        direction: "BULLISH" as const,
        change: 7.0,
        percent: 0.03,
        strength: "STRONG",
        isReady: true,
      },
    };

    const result = calculateSniperAgreement(input);
    const momentumLeg = result.legs.find((l) => l.key === "MOMENTUM_5M");

    expect(momentumLeg?.status).toBe("PASS");
    expect(momentumLeg?.points).toBe(15);
    expect(momentumLeg?.reason).toContain("Early 3-minute impulse confirms LONG");
  });

  it("prevents 3M impulse from overriding opposing 15M context", () => {
    const input = {
      ...baseInput(),
      structure15m: "BEARISH" as const,
      momentum5m: "NEUTRAL" as const,
      impulse3m: {
        direction: "BULLISH" as const,
        change: 7.0,
        percent: 0.03,
        strength: "STRONG",
        isReady: true,
      },
    };

    const result = calculateSniperAgreement(input);
    const momentumLeg = result.legs.find((l) => l.key === "MOMENTUM_5M");

    expect(momentumLeg?.status).toBe("NEUTRAL");
    expect(momentumLeg?.points).toBe(0);
    expect(momentumLeg?.reason).toContain("cannot override opposing 15-minute context");
    // Also critical gate STRUCTURE_15M fails
    expect(result.state).toBe("WATCH");
  });

  it("marks VOLUME leg as NEUTRAL when RVOL is below threshold (<1.05)", () => {
    const input = {
      ...baseInput(),
      volumeRatio: 0.72,
      rvolLevel: "LOW" as const,
    };

    const result = calculateSniperAgreement(input);
    const volumeLeg = result.legs.find((l) => l.key === "VOLUME");

    expect(volumeLeg?.status).toBe("NEUTRAL");
    expect(volumeLeg?.points).toBe(0);
    expect(volumeLeg?.reason).toContain("below normal");
  });

  it("treats non-opposing unconfirmed ATM VWAP and Breakout/Retest as NEUTRAL instead of FAIL", () => {
    const result = calculateSniperAgreement({
      ...baseInput(),
      atmVwapBias: "NEUTRAL",
      atmVwapConfirmed: false,
      breakoutRetest: "NONE",
      breakoutRetestConfirmed: false,
    });

    expect(result.legs.find((l) => l.key === "ATM_VWAP")?.status).toBe("NEUTRAL");
    expect(result.legs.find((l) => l.key === "BREAKOUT_RETEST")?.status).toBe("NEUTRAL");

    const failedRetestDrift = calculateSniperAgreement({
      ...baseInput(),
      breakoutRetest: "FAILED",
      breakoutRetestConfirmed: false,
    });
    expect(failedRetestDrift.legs.find((l) => l.key === "BREAKOUT_RETEST")?.status).toBe("NEUTRAL");

    const failedRetestSideways = calculateSniperAgreement({
      ...baseInput(),
      marketRegime: "SIDEWAYS",
      breakoutRetest: "FAILED",
      breakoutRetestConfirmed: false,
    });
    expect(failedRetestSideways.legs.find((l) => l.key === "BREAKOUT_RETEST")?.status).toBe("FAIL");
  });

  it("applies squeezeBonus consistently and clamps score to [0, 100]", () => {
    const withoutBonus = calculateSniperAgreement({
      ...baseInput(),
      breakoutRetest: "NONE",
      breakoutRetestConfirmed: false,
      volumeRatio: 1.1,
      volumeConfirmed: true,
    });

    const withBonus = calculateSniperAgreement({
      ...baseInput(),
      breakoutRetest: "NONE",
      breakoutRetestConfirmed: false,
      volumeRatio: 1.1,
      volumeConfirmed: true,
      squeezeBonus: 10,
    });

    expect(withBonus.score).toBe(Math.min(100, withoutBonus.score + 10));

    const clamped = calculateSniperAgreement({
      ...baseInput(),
      squeezeBonus: 25,
    });
    expect(clamped.score).toBe(100);
  });
});
