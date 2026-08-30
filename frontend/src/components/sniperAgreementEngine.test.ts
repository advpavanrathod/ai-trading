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
    expect(result.score).toBe(90);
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

  it("rejects a sideways market through the regime leg", () => {
    const result = calculateSniperAgreement({
      ...baseInput(),
      marketRegime: "SIDEWAYS",
    });

    expect(result.state).toBe("WATCH");
    expect(result.legs.find((l) => l.key === "MARKET_REGIME")?.status).toBe("NEUTRAL");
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
});
