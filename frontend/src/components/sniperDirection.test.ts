import { describe, expect, it } from "vitest";
import { resolveSniperDirection } from "./sniperDirection";

describe("resolveSniperDirection", () => {
  it("returns LONG when backend is BULLISH and price action matches", () => {
    expect(resolveSniperDirection("BULLISH", true)).toBe("LONG");
  });

  it("returns SHORT when backend is BEARISH and price action matches", () => {
    expect(resolveSniperDirection("BEARISH", true)).toBe("SHORT");
  });

  it("returns null when price action does not match backend", () => {
    expect(resolveSniperDirection("BULLISH", false)).toBeNull();
    expect(resolveSniperDirection("BEARISH", false)).toBeNull();
  });

  it("returns null when backend bias is NEUTRAL or missing", () => {
    expect(resolveSniperDirection("NEUTRAL", true)).toBeNull();
    expect(resolveSniperDirection(null, true)).toBeNull();
    expect(resolveSniperDirection(undefined, true)).toBeNull();
  });

  it("allows EARLY_ENTRY when 15M is NEUTRAL, 5M matches, optionConfirmed is true, and RVOL >= 1.5", () => {
    expect(
      resolveSniperDirection("BULLISH", false, {
        fifteenMinDirection: "NEUTRAL",
        fiveMinDirection: "BULLISH",
        optionConfirmed: true,
        optionRvol: 1.5,
      })
    ).toBe("LONG");

    expect(
      resolveSniperDirection("BEARISH", false, {
        fifteenMinDirection: "NEUTRAL",
        fiveMinDirection: "BEARISH",
        optionConfirmed: true,
        optionRvol: 2.1,
      })
    ).toBe("SHORT");
  });

  it("blocks EARLY_ENTRY when 15M actively opposes even with high RVOL and option confirmation", () => {
    expect(
      resolveSniperDirection("BULLISH", false, {
        fifteenMinDirection: "BEARISH",
        fiveMinDirection: "BULLISH",
        optionConfirmed: true,
        optionRvol: 3.0,
      })
    ).toBeNull();

    expect(
      resolveSniperDirection("BEARISH", false, {
        fifteenMinDirection: "BULLISH",
        fiveMinDirection: "BEARISH",
        optionConfirmed: true,
        optionRvol: 3.0,
      })
    ).toBeNull();
  });

  it("blocks EARLY_ENTRY when option is unconfirmed, 5M does not match, or RVOL is below threshold", () => {
    expect(
      resolveSniperDirection("BULLISH", false, {
        fifteenMinDirection: "NEUTRAL",
        fiveMinDirection: "BULLISH",
        optionConfirmed: false,
        optionRvol: 2.5,
      })
    ).toBeNull();

    expect(
      resolveSniperDirection("BULLISH", false, {
        fifteenMinDirection: "NEUTRAL",
        fiveMinDirection: "NEUTRAL",
        optionConfirmed: true,
        optionRvol: 2.5,
      })
    ).toBeNull();

    expect(
      resolveSniperDirection("BULLISH", false, {
        fifteenMinDirection: "NEUTRAL",
        fiveMinDirection: "BULLISH",
        optionConfirmed: true,
        optionRvol: 1.49,
      })
    ).toBeNull();
  });

  it("respects configurable minRvol override for EARLY_ENTRY", () => {
    expect(
      resolveSniperDirection("BULLISH", false, {
        fifteenMinDirection: "NEUTRAL",
        fiveMinDirection: "BULLISH",
        optionConfirmed: true,
        optionRvol: 1.3,
        minRvol: 1.25,
      })
    ).toBe("LONG");

    expect(
      resolveSniperDirection("BULLISH", false, {
        fifteenMinDirection: "NEUTRAL",
        fiveMinDirection: "BULLISH",
        optionConfirmed: true,
        optionRvol: 1.7,
        minRvol: 2.0,
      })
    ).toBeNull();
  });
});
