import type { OiRow, RecommendedContract } from "../types";

/**
 * Returns the oldest valid `lastUpdateTs` among the ATM rows and the
 * selected/recommended contract.
 * - Returns `0` if any critical contract lacks a valid positive timestamp
 *   (so `evaluateDataFreshness` immediately treats it as STALE).
 * - Returns `null` if no critical rows are present yet.
 */
export function getCriticalOptionTimestampSec(
  rows: OiRow[],
  atmStrike: number | null,
  selectedContract: RecommendedContract | null
): number | null {
  const criticalRows = rows.filter(
    (row) =>
      (atmStrike !== null && row.strike === atmStrike) ||
      (selectedContract !== null &&
        row.strike === selectedContract.strike &&
        row.optionType === selectedContract.option_type)
  );

  if (criticalRows.length === 0) {
    return null;
  }

  let oldest = Infinity;
  for (const row of criticalRows) {
    const ts = row.lastUpdateTs;
    if (typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0) {
      return 0;
    }
    if (ts < oldest) {
      oldest = ts;
    }
  }

  return Number.isFinite(oldest) ? oldest : 0;
}
