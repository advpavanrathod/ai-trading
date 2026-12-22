export function resolveSniperDirection(
  backendAuthoritativeBias: string | null | undefined,
  priceActionMatchesBackend: boolean
): "LONG" | "SHORT" | null {
  if (!priceActionMatchesBackend) {
    return null;
  }
  if (backendAuthoritativeBias === "BULLISH") {
    return "LONG";
  }
  if (backendAuthoritativeBias === "BEARISH") {
    return "SHORT";
  }
  return null;
}
