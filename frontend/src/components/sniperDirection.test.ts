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
});
