export const SNIPER_DIRECTION_CONFIG = {
  EARLY_ENTRY_MIN_RVOL: 1.5,
};

export interface EarlyEntryDirectionContext {
  fifteenMinDirection?: "BULLISH" | "BEARISH" | "NEUTRAL" | null;
  fiveMinDirection?: "BULLISH" | "BEARISH" | "NEUTRAL" | null;
  optionConfirmed?: boolean;
  optionRvol?: number | null;
  minRvol?: number;
}

export function resolveSniperDirection(
  backendAuthoritativeBias: string | null | undefined,
  priceActionMatchesBackend: boolean,
  earlyEntry?: EarlyEntryDirectionContext
): "LONG" | "SHORT" | null {
  if (
    backendAuthoritativeBias !== "BULLISH" &&
    backendAuthoritativeBias !== "BEARISH"
  ) {
    return null;
  }

  if (priceActionMatchesBackend) {
    return backendAuthoritativeBias === "BULLISH" ? "LONG" : "SHORT";
  }

  if (!earlyEntry) {
    return null;
  }

  const minRvol =
    typeof earlyEntry.minRvol === "number" && Number.isFinite(earlyEntry.minRvol)
      ? earlyEntry.minRvol
      : SNIPER_DIRECTION_CONFIG.EARLY_ENTRY_MIN_RVOL;

  const isFifteenMinNeutral = earlyEntry.fifteenMinDirection === "NEUTRAL";
  const isFiveMinMatching = earlyEntry.fiveMinDirection === backendAuthoritativeBias;
  const hasHighRvol =
    typeof earlyEntry.optionRvol === "number" &&
    Number.isFinite(earlyEntry.optionRvol) &&
    earlyEntry.optionRvol >= minRvol;

  if (
    isFifteenMinNeutral &&
    isFiveMinMatching &&
    earlyEntry.optionConfirmed === true &&
    hasHighRvol
  ) {
    return backendAuthoritativeBias === "BULLISH" ? "LONG" : "SHORT";
  }

  return null;
}
