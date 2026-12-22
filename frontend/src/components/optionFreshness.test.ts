import { describe, expect, it } from "vitest";
import type { OiRow, RecommendedContract } from "../types";
import { getCriticalOptionTimestampSec } from "./optionFreshness";
import { evaluateDataFreshness } from "./signalPersistenceEngine";

function makeRow(
  strike: number,
  optionType: "CE" | "PE",
  lastUpdateTs: number | null | undefined
): OiRow {
  return {
    strike,
    optionType,
    token: `${strike}-${optionType}`,
    ltp: 100,
    lastUpdateTs,
    oi: 1000,
    volume: 500,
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

function makeContract(strike: number, option_type: "CE" | "PE"): RecommendedContract {
  return {
    strike,
    option_type,
    symbol: `NIFTY ${strike} ${option_type}`,
    moneyness: "ATM",
    ltp: 100,
    vwap10m: 98,
    rvol: 1.5,
    delta_oi_15m: 100,
    selection_reason: "test",
    entry_price: 100,
    max_chase_price: 102,
    stop_loss: 90,
    sl_points: 10,
    sl_pct: 10,
    target_1: 115,
    target_2: 125,
    suggested_qty: 65,
    capital_required: 6500,
    max_risk_inr: 650,
  };
}

describe("getCriticalOptionTimestampSec", () => {
  const now = 1_700_000_000;

  it("returns STALE via evaluateDataFreshness when a critical token goes silent", () => {
    const rows = [
      makeRow(25450, "CE", now - 1),
      makeRow(25450, "PE", now - 25), // silent ATM leg
      makeRow(25600, "CE", now - 1),
    ];
    const ts = getCriticalOptionTimestampSec(rows, 25450, makeContract(25450, "CE"));
    expect(ts).toBe(now - 25);

    const freshness = evaluateDataFreshness(ts, now, now - 1, {
      FRESH_THRESHOLD_SECONDS: 7,
      AGING_THRESHOLD_SECONDS: 15,
    });
    expect(freshness.status).toBe("STALE");
    expect(freshness.optionFreshness).toBe("STALE");
    expect(freshness.isActionable).toBe(false);
    expect(freshness.ageSeconds).toBe(25);
  });

  it("returns 0 (STALE) when any ATM or selected contract lacks lastUpdateTs", () => {
    const rows = [
      makeRow(25450, "CE", now - 1),
      makeRow(25450, "PE", undefined), // missing timestamp
      makeRow(25600, "CE", now - 1),
    ];
    const ts = getCriticalOptionTimestampSec(rows, 25450, makeContract(25450, "CE"));
    expect(ts).toBe(0);

    const freshness = evaluateDataFreshness(ts, now, now - 1, {
      FRESH_THRESHOLD_SECONDS: 7,
      AGING_THRESHOLD_SECONDS: 15,
    });
    expect(freshness.status).toBe("STALE");
    expect(freshness.isActionable).toBe(false);
  });

  it("ignores stale non-ATM / non-selected rows when ATM and selected contracts are fresh", () => {
    const rows = [
      makeRow(25450, "CE", now - 1),
      makeRow(25450, "PE", now - 2),
      makeRow(25400, "CE", now - 3), // selected contract
      makeRow(25600, "PE", now - 600), // far OTM silent row
    ];
    const ts = getCriticalOptionTimestampSec(rows, 25450, makeContract(25400, "CE"));
    expect(ts).toBe(now - 3);
  });

  it("returns null when no critical rows match yet", () => {
    const rows = [makeRow(25600, "PE", now - 1)];
    expect(getCriticalOptionTimestampSec(rows, 25450, null)).toBeNull();
  });
});
