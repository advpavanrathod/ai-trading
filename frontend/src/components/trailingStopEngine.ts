import type { OiRow, RecommendedContract } from "../types";

export interface TrackedTradeState {
  symbol: string;
  strike: number;
  optionType: "CE" | "PE";
  moneyness: "ATM" | "1-ITM";
  entryPrice: number;
  initialStopLoss: number;
  target1: number;
  target2: number;
  qty: number;
  peakLtp: number;
  t1Hit: boolean;
  enteredAt: number;
}

export interface TrailingStopEvaluation {
  currentLtp: number;
  optionVwap10m: number | null;
  peakLtp: number;
  t1Hit: boolean;
  t2Hit: boolean;
  trailingSl: number;
  slMode: "INITIAL" | "BREAKEVEN" | "TRAILING";
  slHit: boolean;
  pnlPoints: number;
  pnlInr: number;
}

function round2(value: number): number {
  return Number(value.toFixed(2));
}

export function createTrackedTrade(
  contract: RecommendedContract,
  liveLtp?: number | null,
  enteredAt: number = Date.now()
): TrackedTradeState {
  const entry =
    typeof liveLtp === "number" && Number.isFinite(liveLtp) && liveLtp > 0
      ? round2(liveLtp)
      : round2(contract.entry_price);

  return {
    symbol: contract.symbol,
    strike: contract.strike,
    optionType: contract.option_type,
    moneyness: contract.moneyness,
    entryPrice: entry,
    initialStopLoss: round2(contract.stop_loss),
    target1: round2(contract.target_1),
    target2: round2(contract.target_2),
    qty: contract.suggested_qty,
    peakLtp: entry,
    t1Hit: entry >= contract.target_1,
    enteredAt,
  };
}

export function findTrackedOptionRow(
  trade: TrackedTradeState,
  optionRows?: OiRow[] | null
): OiRow | null {
  if (!optionRows || optionRows.length === 0) {
    return null;
  }
  return (
    optionRows.find(
      (r) => r.strike === trade.strike && r.optionType === trade.optionType
    ) ?? null
  );
}

/**
 * Dynamic Trailing Stop-Loss rules:
 * - Before 1.0R: initial Stop Loss
 * - Once peak LTP >= 1.0R (entry + 2/3 * (T1 - entry)): move Trailing SL to Entry Price (Breakeven)
 * - Above Target 1: trail Trailing SL at max(Entry Price, Option 10M VWAP, Entry + 0.80 * (Peak_LTP - Entry))
 */
export function evaluateTrailingStop(
  trade: TrackedTradeState,
  liveLtp: number | null | undefined,
  optionVwap10m: number | null | undefined
): TrailingStopEvaluation {
  const currentLtp =
    typeof liveLtp === "number" && Number.isFinite(liveLtp) && liveLtp > 0
      ? round2(liveLtp)
      : trade.entryPrice;

  const vwap =
    typeof optionVwap10m === "number" &&
    Number.isFinite(optionVwap10m) &&
    optionVwap10m > 0
      ? round2(optionVwap10m)
      : null;

  const peakLtp = round2(Math.max(trade.peakLtp, currentLtp));
  const oneRPrice = trade.entryPrice + (trade.target1 - trade.entryPrice) * (2 / 3);
  const oneRHit = peakLtp >= oneRPrice;
  const t1Hit = trade.t1Hit || peakLtp >= trade.target1;
  const t2Hit = peakLtp >= trade.target2;

  let trailingSl = trade.initialStopLoss;
  let slMode: TrailingStopEvaluation["slMode"] = "INITIAL";

  if (t1Hit) {
    if (peakLtp > trade.target1) {
      const profitTrail = trade.entryPrice + 0.8 * (peakLtp - trade.entryPrice);
      const vwapFloor = vwap ?? 0;
      trailingSl = round2(Math.max(trade.entryPrice, vwapFloor, profitTrail));
      slMode = "TRAILING";
    } else {
      trailingSl = trade.entryPrice;
      slMode = "BREAKEVEN";
    }
  } else if (oneRHit) {
    trailingSl = trade.entryPrice;
    slMode = "BREAKEVEN";
  }

  const slHit = currentLtp <= trailingSl;
  const pnlPoints = round2(currentLtp - trade.entryPrice);
  const pnlInr = round2(pnlPoints * trade.qty);

  return {
    currentLtp,
    optionVwap10m: vwap,
    peakLtp,
    t1Hit,
    t2Hit,
    trailingSl,
    slMode,
    slHit,
    pnlPoints,
    pnlInr,
  };
}
