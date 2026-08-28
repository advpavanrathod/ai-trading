import { calculateOverallNiftyBias } from "./OverallNiftyBias";
import type { OiEvent, OiRow, OiSignal } from "../types";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const noEvent: OiEvent = {
  event: "NONE",
  strength: "NORMAL",
  confidence: 0,
  priceChange: null,
  priceChangePct: null,
  oiChange: null,
  oiChangePct: null,
  volumeChange: null,
  volumeRatio: null,
  reason: "Test fixture",
};

function row(
  strike: number,
  optionType: "CE" | "PE",
  signal: OiSignal
): OiRow {
  return {
    strike,
    optionType,
    token: `${strike}-${optionType}`,
    ltp: 0,
    oi: 0,
    volume: 0,
    instant: { oiChange: null, priceChange: null, signal: "NONE" },
    oneMin: { oiChange: 1, priceChange: 1, signal },
    fiveMin: { oiChange: 1, priceChange: 1, signal },
    oiEvent: noEvent,
  };
}

// A CE short buildup and a PE long buildup have different option-premium
// labels but both imply a bearish move in the underlying NIFTY.
const bearishRows: OiRow[] = [24000, 24050, 24100, 24150, 24200, 24250, 24300]
  .flatMap((strike) => [
    row(strike, "CE", "SHORT_BUILDUP"),
    row(strike, "PE", "LONG_BUILDUP"),
  ]);

const result = calculateOverallNiftyBias(bearishRows, 24150);

assert(result.bias === "BEARISH", "expected bearish underlying bias");
assert(result.confidence === 100, "expected full directional confidence");
assert(result.score === -24, `expected score -24, got ${result.score}`);
assert(result.maxScore === 24, `expected max score 24, got ${result.maxScore}`);
assert(result.activeContracts === 28, `expected 28 active signals, got ${result.activeContracts}`);

console.log("Overall NIFTY bias option-to-underlying mapping test passed");
