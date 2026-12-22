import type { OiRow } from "../types";

/**
 * Computes Max Pain strike from total `oi` (never `day_delta_oi`):
 *   Total Payout(S) = sum_{K < S} (S - K) * CE_OI(K) + sum_{K > S} (K - S) * PE_OI(K)
 * Returns null if no valid strikes have positive OI.
 */
export function calculateMaxPain(rows: OiRow[]): number | null {
  const byStrike = new Map<number, { ceOi: number; peOi: number }>();

  for (const row of rows) {
    if (
      typeof row.strike !== "number" ||
      !Number.isFinite(row.strike) ||
      typeof row.oi !== "number" ||
      !Number.isFinite(row.oi) ||
      row.oi <= 0
    ) {
      continue;
    }

    const bucket = byStrike.get(row.strike) ?? { ceOi: 0, peOi: 0 };
    if (row.optionType === "CE") bucket.ceOi += row.oi;
    else if (row.optionType === "PE") bucket.peOi += row.oi;
    byStrike.set(row.strike, bucket);
  }

  const strikes = Array.from(byStrike.keys()).sort((a, b) => a - b);
  if (strikes.length === 0) {
    return null;
  }

  let minPayout = Infinity;
  let maxPainStrike: number | null = null;

  for (const candidate of strikes) {
    let payout = 0;
    for (const strike of strikes) {
      const oi = byStrike.get(strike)!;
      if (strike < candidate) {
        payout += (candidate - strike) * oi.ceOi;
      } else if (strike > candidate) {
        payout += (strike - candidate) * oi.peOi;
      }
    }

    if (payout < minPayout) {
      minPayout = payout;
      maxPainStrike = candidate;
    }
  }

  return maxPainStrike;
}
