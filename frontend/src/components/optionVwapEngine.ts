import type { OiRow } from "../types";

export type VwapBias = "BULLISH" | "BEARISH" | "NEUTRAL";
export type VwapConfirmationStatus = "CONFIRMED" | "WATCH";

export type AtmVwapConfirmation = {
  status: VwapConfirmationStatus;
  bias: VwapBias;
  ceBias: VwapBias;
  peBias: VwapBias;
  ceVwap: number | null;
  peVwap: number | null;
  reason: string;
};

export const OPTION_VWAP_CONFIG = {
  MIN_DISTANCE_PERCENT: 0.15,
};

function optionBias(row: OiRow | undefined): VwapBias {
  const vwap = row?.vwap10m;

  if (!row || vwap === null || vwap === undefined || vwap <= 0) {
    return "NEUTRAL";
  }

  const distancePercent = ((row.ltp - vwap) / vwap) * 100;

  if (Math.abs(distancePercent) < OPTION_VWAP_CONFIG.MIN_DISTANCE_PERCENT) {
    return "NEUTRAL";
  }

  const optionIsAboveVwap = distancePercent > 0;

  if (row.optionType === "CE") {
    return optionIsAboveVwap ? "BULLISH" : "BEARISH";
  }

  return optionIsAboveVwap ? "BEARISH" : "BULLISH";
}

/**
 * Confirms an underlying-NIFTY direction only when the ATM CE and PE agree
 * after each option is compared with its own volume-weighted price.
 */
export function calculateAtmVwapConfirmation(
  rows: OiRow[],
  atmStrike: number | null
): AtmVwapConfirmation {
  const unavailable: AtmVwapConfirmation = {
    status: "WATCH",
    bias: "NEUTRAL",
    ceBias: "NEUTRAL",
    peBias: "NEUTRAL",
    ceVwap: null,
    peVwap: null,
    reason: "Waiting for ATM option VWAP volume history.",
  };

  if (atmStrike === null) return unavailable;

  const ce = rows.find((row) => row.strike === atmStrike && row.optionType === "CE");
  const pe = rows.find((row) => row.strike === atmStrike && row.optionType === "PE");
  const ceBias = optionBias(ce);
  const peBias = optionBias(pe);

  if (ceBias === "NEUTRAL" || peBias === "NEUTRAL") {
    return {
      ...unavailable,
      ceBias,
      peBias,
      ceVwap: ce?.vwap10m ?? null,
      peVwap: pe?.vwap10m ?? null,
      reason: "ATM CE/PE VWAP needs directional separation from its own VWAP.",
    };
  }

  if (ceBias !== peBias) {
    return {
      status: "WATCH",
      bias: "NEUTRAL",
      ceBias,
      peBias,
      ceVwap: ce?.vwap10m ?? null,
      peVwap: pe?.vwap10m ?? null,
      reason: "ATM CE and PE disagree around their 10-minute VWAP.",
    };
  }

  return {
    status: "CONFIRMED",
    bias: ceBias,
    ceBias,
    peBias,
    ceVwap: ce?.vwap10m ?? null,
    peVwap: pe?.vwap10m ?? null,
    reason: `ATM CE and PE both confirm ${ceBias.toLowerCase()} pressure versus 10-minute VWAP.`,
  };
}
