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

const bullish = calculateAtmVwapConfirmation([
  row("CE", 102, 100),
  row("PE", 98, 100),
], 24200);
assert(bullish.status === "CONFIRMED" && bullish.bias === "BULLISH", "expected CE/PE bullish VWAP confirmation");

const conflict = calculateAtmVwapConfirmation([
  row("CE", 102, 100),
  row("PE", 102, 100),
], 24200);
assert(conflict.status === "WATCH", "expected conflicting option VWAP readings to wait");

console.log("Option VWAP confirmation tests passed");
