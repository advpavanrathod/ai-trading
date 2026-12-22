import { describe, it } from "vitest";
import { calculateAtmVwapConfirmation } from "./optionVwapEngine";
import type { OiRow } from "../types";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function row(optionType: "CE" | "PE", ltp: number, vwap10m: number): OiRow {
  return {
    strike: 24200, optionType, token: optionType, ltp, vwap10m, oi: 0, volume: 0,
    instant: { oiChange: null, priceChange: null, signal: "NONE" },
    oneMin: { oiChange: null, priceChange: null, signal: "NONE" },
    fiveMin: { oiChange: null, priceChange: null, signal: "NONE" },
    oiEvent: { event: "NONE", strength: "NORMAL", confidence: 0, priceChange: null, priceChangePct: null, oiChange: null, oiChangePct: null, volumeChange: null, volumeRatio: null, reason: "test" },
  };
}

describe("optionVwapEngine", () => {
  it("confirms CE/PE bullish VWAP confirmation", () => {
    const bullish = calculateAtmVwapConfirmation([
      row("CE", 102, 100),
      row("PE", 98, 100),
    ], 24200);
    assert(bullish.status === "CONFIRMED" && bullish.bias === "BULLISH", "expected CE/PE bullish VWAP confirmation");
  });

  it("stays WATCH on conflicting option VWAP readings without bias", () => {
    const conflict = calculateAtmVwapConfirmation([
      row("CE", 102, 100),
      row("PE", 102, 100),
    ], 24200);
    assert(conflict.status === "WATCH", "expected conflicting option VWAP readings without bias to wait");
  });

  it("confirms target CE (+0.12%) even when PE is also above VWAP", () => {
    const targetBullish = calculateAtmVwapConfirmation([
      row("CE", 100.12, 100),
      row("PE", 102, 100),
    ], 24200, "BULLISH");
    assert(targetBullish.status === "CONFIRMED" && targetBullish.bias === "BULLISH", "expected target CE (+0.12%) to confirm BULLISH even when PE is also above VWAP");
  });

  it("keeps target PE +0.05% (< 0.10%) in WATCH", () => {
    const targetBearishBelowThreshold = calculateAtmVwapConfirmation([
      row("CE", 98, 100),
      row("PE", 100.05, 100),
    ], 24200, "BEARISH");
    assert(targetBearishBelowThreshold.status === "WATCH", "expected PE +0.05% (< 0.10%) to stay WATCH");
  });
});
