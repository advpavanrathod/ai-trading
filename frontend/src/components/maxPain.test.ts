import { describe, expect, it } from "vitest";
import type { OiRow } from "../types";
import { calculateMaxPain } from "./maxPain";

function makeRow(strike: number, optionType: "CE" | "PE", oi: number, day_delta_oi = 0): OiRow {
  return {
    strike,
    optionType,
    token: `${strike}-${optionType}`,
    ltp: 100,
    oi,
    day_delta_oi,
    volume: 1000,
    instant: { oiChange: 0, priceChange: 0, signal: "NEUTRAL" },
    oneMin: { oiChange: 0, priceChange: 0, signal: "NEUTRAL" },
    fiveMin: { oiChange: 0, priceChange: 0, signal: "NEUTRAL" },
    oiEvent: {
      event: "NONE",
      strength: "NORMAL",
      confidence: 0,
      priceChange: 0,
      priceChangePct: 0,
      oiChange: 0,
      oiChangePct: 0,
      volumeChange: 0,
      volumeRatio: 0,
      reason: "",
    },
  };
}

describe("calculateMaxPain", () => {
  it("returns null for empty or zero-OI rows", () => {
    expect(calculateMaxPain([])).toBeNull();
    expect(calculateMaxPain([makeRow(25400, "CE", 0), makeRow(25400, "PE", 0)])).toBeNull();
  });

  it("selects the strike minimizing intrinsic option-buyer payout using total oi", () => {
    const rows = [
      makeRow(25300, "CE", 100, 999999),
      makeRow(25300, "PE", 500, -999999),
      makeRow(25400, "CE", 400, 0),
      makeRow(25400, "PE", 400, 0),
      makeRow(25500, "CE", 500, 0),
      makeRow(25500, "PE", 100, 0),
    ];
    // Payout(25300) = 100*400 + 200*100 = 60,000
    // Payout(25400) = 100*100 + 100*100 = 20,000  <-- min
    // Payout(25500) = 200*100 + 100*400 = 60,000
    expect(calculateMaxPain(rows)).toBe(25400);
  });

  it("handles asymmetric OI properly", () => {
    const rows = [
      makeRow(25300, "CE", 1000),
      makeRow(25300, "PE", 100),
      makeRow(25400, "CE", 100),
      makeRow(25400, "PE", 100),
      makeRow(25500, "CE", 100),
      makeRow(25500, "PE", 100),
    ];
    // Payout(25300) = 100*100 + 200*100 = 30,000  <-- min
    // Payout(25400) = 100*1000 + 100*100 = 110,000
    // Payout(25500) = 200*1000 + 100*100 = 210,000
    expect(calculateMaxPain(rows)).toBe(25300);
  });
});
