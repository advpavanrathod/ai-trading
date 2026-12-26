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
  MIN_DISTANCE_PERCENT: 0.10,
};

function distancePercentFromVwap(row: OiRow | undefined): number | null {
  const vwap = row?.vwap10m;
  const ltp = row?.ltp;
  if (
    !row ||
    ltp === null ||
    ltp === undefined ||
    !Number.isFinite(ltp) ||
    vwap === null ||
    vwap === undefined ||
    !Number.isFinite(vwap) ||
    vwap <= 0
  ) {
    return null;
  }
  return ((ltp - vwap) / vwap) * 100;
}

function optionBias(row: OiRow | undefined): VwapBias {
  const distancePercent = distancePercentFromVwap(row);

  if (distancePercent === null) {
    return "NEUTRAL";
  }

  if (Math.abs(distancePercent) < OPTION_VWAP_CONFIG.MIN_DISTANCE_PERCENT) {
    return "NEUTRAL";
  }

  const optionIsAboveVwap = distancePercent > 0;

  if (row!.optionType === "CE") {
    return optionIsAboveVwap ? "BULLISH" : "BEARISH";
  }

  return optionIsAboveVwap ? "BEARISH" : "BULLISH";
}

/**
 * Evaluates ATM option 10M VWAP confirmation.
 * When `targetBias` is provided ("BULLISH" or "BEARISH"), evaluates the target
 * directional leg directly (CE for BULLISH, PE for BEARISH: LTP >= VWAP by >= 0.10%)
 * to stay aligned with backend Dual-VWAP confirmation.
 * Falls back to symmetrical CE/PE agreement when `targetBias` is omitted or NEUTRAL.
 */
export function calculateAtmVwapConfirmation(
  rows: OiRow[],
  atmStrike: number | null,
  targetBias?: VwapBias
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
  const ceVwap = ce?.vwap10m ?? null;
  const peVwap = pe?.vwap10m ?? null;

  if (targetBias === "BULLISH" || targetBias === "BEARISH") {
    const targetRow = targetBias === "BULLISH" ? ce : pe;
    const legLabel = targetBias === "BULLISH" ? "ATM CE" : "ATM PE";
    const pct = distancePercentFromVwap(targetRow);

    if (pct === null) {
      return {
        status: "WATCH",
        bias: "NEUTRAL",
        ceBias,
        peBias,
        ceVwap,
        peVwap,
        reason: `Waiting for ${legLabel} 10-minute VWAP history.`,
      };
    }

    if (pct >= OPTION_VWAP_CONFIG.MIN_DISTANCE_PERCENT) {
      return {
        status: "CONFIRMED",
        bias: targetBias,
        ceBias,
        peBias,
        ceVwap,
        peVwap,
        reason: `${legLabel} confirms ${targetBias.toLowerCase()} pressure (+${pct.toFixed(2)}% above 10-minute VWAP).`,
      };
    }

    return {
      status: "WATCH",
      bias: "NEUTRAL",
      ceBias,
      peBias,
      ceVwap,
      peVwap,
      reason: `${legLabel} (${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%) has not cleared 10-minute VWAP by +${OPTION_VWAP_CONFIG.MIN_DISTANCE_PERCENT.toFixed(2)}%.`,
    };
  }

  if (ceBias === "NEUTRAL" || peBias === "NEUTRAL") {
    return {
      ...unavailable,
      ceBias,
      peBias,
      ceVwap,
      peVwap,
      reason: "ATM CE/PE VWAP needs directional separation from its own VWAP.",
    };
  }

  if (ceBias !== peBias) {
    return {
      status: "WATCH",
      bias: "NEUTRAL",
      ceBias,
      peBias,
      ceVwap,
      peVwap,
      reason: "ATM CE and PE disagree around their 10-minute VWAP.",
    };
  }

  return {
    status: "CONFIRMED",
    bias: ceBias,
    ceBias,
    peBias,
    ceVwap,
    peVwap,
    reason: `ATM CE and PE both confirm ${ceBias.toLowerCase()} pressure versus 10-minute VWAP.`,
  };
}
