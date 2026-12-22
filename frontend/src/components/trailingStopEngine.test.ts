import { describe, expect, it } from "vitest";
import type { RecommendedContract } from "../types";
import { createTrackedTrade, evaluateTrailingStop } from "./trailingStopEngine";

function sampleContract(): RecommendedContract {
  return {
    strike: 25650,
    option_type: "CE",
    symbol: "NIFTY 25650 CE",
    moneyness: "1-ITM",
    ltp: 150,
    vwap10m: 140,
    rvol: 1.45,
    delta_oi_15m: -20000,
    selection_reason: "1-ITM default",
    entry_price: 150,
    max_chase_price: 152.25,
    stop_loss: 135,
    sl_points: 15,
    sl_pct: 10,
    target_1: 172.5,
    target_2: 187.5,
    suggested_qty: 65,
    capital_required: 9750,
    max_risk_inr: 975,
  };
}

describe("trailingStopEngine", () => {
  it("keeps initial Stop Loss before 1.0R and moves to Breakeven at 1.0R", () => {
    const trade = createTrackedTrade(sampleContract(), 150, 1000);
    // Entry=150, SL=135 (1R = 15 pts -> 165.0), T1=172.5 (1.5R)
    const evalBefore = evaluateTrailingStop(trade, 164, 152);

    expect(evalBefore.t1Hit).toBe(false);
    expect(evalBefore.trailingSl).toBe(135);
    expect(evalBefore.slMode).toBe("INITIAL");
    expect(evalBefore.pnlPoints).toBe(14);
    expect(evalBefore.pnlInr).toBe(910);

    const evalAt1R = evaluateTrailingStop(trade, 165, 148);
    expect(evalAt1R.t1Hit).toBe(false);
    expect(evalAt1R.trailingSl).toBe(150);
    expect(evalAt1R.slMode).toBe("BREAKEVEN");
  });

  it("keeps Trailing SL at Entry Price (Breakeven) when LTP hits Target 1", () => {
    const trade = createTrackedTrade(sampleContract(), 150, 1000);
    const evalAtT1 = evaluateTrailingStop(trade, 172.5, 148);

    expect(evalAtT1.t1Hit).toBe(true);
    expect(evalAtT1.trailingSl).toBe(150);
    expect(evalAtT1.slMode).toBe("BREAKEVEN");
  });

  it("trails SL at max(Entry, Option 10M VWAP, Entry + 0.80 * (Peak - Entry)) above T1", () => {
    const base = createTrackedTrade(sampleContract(), 150, 1000);
    // Peak reaches 200 -> 150 + 0.80 * 50 = 190 > VWAP 178 > Entry 150
    const evalAbove = evaluateTrailingStop(base, 200, 178);
    expect(evalAbove.t1Hit).toBe(true);
    expect(evalAbove.t2Hit).toBe(true);
    expect(evalAbove.slMode).toBe("TRAILING");
    expect(evalAbove.trailingSl).toBe(190);

    // If Option 10M VWAP is higher (192), VWAP wins the max()
    const evalVwap = evaluateTrailingStop(
      { ...base, peakLtp: evalAbove.peakLtp, t1Hit: evalAbove.t1Hit },
      195,
      192
    );
    expect(evalVwap.peakLtp).toBe(200);
    expect(evalVwap.trailingSl).toBe(192);
    expect(evalVwap.slHit).toBe(false);

    // Retracing down through 192 triggers slHit while keeping t1Hit latched
    const evalExit = evaluateTrailingStop(
      { ...base, peakLtp: evalAbove.peakLtp, t1Hit: evalAbove.t1Hit },
      191,
      192
    );
    expect(evalExit.slHit).toBe(true);
    expect(evalExit.t1Hit).toBe(true);
  });
});
