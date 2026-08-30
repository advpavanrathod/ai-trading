import type { FourLegDirection } from "./fourLegConfirmationEngine";

export type StableDirection = "BULLISH" | "BEARISH";

export type FourLegStabilityState = {
  direction: StableDirection | null;
  consecutiveSnapshots: number;
  lastTimestamp: number | null;
};

export type FourLegStabilityResult = {
  direction: StableDirection | null;
  consecutiveSnapshots: number;
  requiredSnapshots: number;
  isStable: boolean;
  reason: string;
  nextState: FourLegStabilityState;
};

export const FOUR_LEG_STABILITY_CONFIG = {
  REQUIRED_CONSECUTIVE_SNAPSHOTS: 2,
};

const emptyState: FourLegStabilityState = {
  direction: null,
  consecutiveSnapshots: 0,
  lastTimestamp: null,
};

function asStableDirection(direction: FourLegDirection): StableDirection | null {
  return direction === "BULLISH" || direction === "BEARISH" ? direction : null;
}

/**
 * Tracks whether an already-confirmed four-leg direction persists across
 * distinct WebSocket snapshots. It is diagnostic-only; callers decide if and
 * when stability should become a trade gate.
 */
export function calculateFourLegStability({
  previousState,
  direction,
  timestamp,
}: {
  previousState: FourLegStabilityState | null | undefined;
  direction: FourLegDirection;
  timestamp: number | null;
}): FourLegStabilityResult {
  const previous = previousState ?? emptyState;
  const stableDirection = asStableDirection(direction);
  const requiredSnapshots = FOUR_LEG_STABILITY_CONFIG.REQUIRED_CONSECUTIVE_SNAPSHOTS;

  if (timestamp === null || !Number.isFinite(timestamp)) {
    return {
      direction: stableDirection,
      consecutiveSnapshots: 0,
      requiredSnapshots,
      isStable: false,
      reason: "Waiting for a timestamped live snapshot.",
      nextState: previous,
    };
  }

  if (timestamp === previous.lastTimestamp) {
    return {
      direction: previous.direction,
      consecutiveSnapshots: previous.consecutiveSnapshots,
      requiredSnapshots,
      isStable: previous.consecutiveSnapshots >= requiredSnapshots,
      reason: previous.direction === null
        ? "Four-leg structure is not directionally aligned."
        : `Awaiting a new snapshot to verify ${previous.direction.toLowerCase()} stability.`,
      nextState: previous,
    };
  }

  if (stableDirection === null) {
    return {
      direction: null,
      consecutiveSnapshots: 0,
      requiredSnapshots,
      isStable: false,
      reason: "Four-leg structure is mixed, neutral, or incomplete; stability reset.",
      nextState: { ...emptyState, lastTimestamp: timestamp },
    };
  }

  const consecutiveSnapshots = previous.direction === stableDirection
    ? previous.consecutiveSnapshots + 1
    : 1;
  const isStable = consecutiveSnapshots >= requiredSnapshots;

  return {
    direction: stableDirection,
    consecutiveSnapshots,
    requiredSnapshots,
    isStable,
    reason: isStable
      ? `${stableDirection} four-leg structure persisted for ${consecutiveSnapshots} snapshots.`
      : `${stableDirection} four-leg structure detected; awaiting one more snapshot.`,
    nextState: { direction: stableDirection, consecutiveSnapshots, lastTimestamp: timestamp },
  };
}
