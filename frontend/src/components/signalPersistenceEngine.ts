// PAVAN AI — SIGNAL FRESHNESS & PERSISTENCE / HYSTERESIS ENGINE (STEP 43)
// Deterministic freshness evaluation, persistence state machine,
// and hysteresis dampening without overriding safety-critical invalidations.

import type { AgreementDirection } from "./sniperAgreementEngine";

export type DataFreshness = "FRESH" | "AGING" | "STALE";

export type HysteresisState =
  | "INITIALIZING"
  | "CONFIRMING"
  | "PERSISTING"
  | "STALE_HOLD"
  | "REVERSING"
  | "INVALIDATED";

export interface FreshnessConfig {
  FRESH_THRESHOLD_SECONDS: number; // default: 5.0s
  AGING_THRESHOLD_SECONDS: number; // default: 15.0s
}

export const DEFAULT_FRESHNESS_CONFIG: FreshnessConfig = {
  FRESH_THRESHOLD_SECONDS: 5.0,
  AGING_THRESHOLD_SECONDS: 15.0,
};

export interface FreshnessEvaluation {
  status: DataFreshness;
  ageSeconds: number;
  spotFreshness: DataFreshness;
  optionFreshness: DataFreshness;
  isActionable: boolean;
  reason: string;
}

export interface SignalPersistenceConfig {
  REQUIRED_CONFIRMATIONS: number; // default: 2 consecutive snapshots
  MAX_OPPOSING_TOLERANCE: number;  // default: 1 transient opposing snapshot
  PERSISTENCE_TIMEOUT_SECONDS: number; // default: 15.0s
  STALE_GRACE_SECONDS: number; // default: 60.0s max data age for transient STALE hold
  FAST_PATH_ENABLED?: boolean; // default: true
  FAST_PATH_REQUIRED_CONFIRMATIONS?: number; // default: 1 snapshot
  FAST_PATH_MIN_QUALITY_SCORE?: number; // default: 90
  FAST_PATH_MIN_OPTION_RVOL?: number; // default: 2.0
}

export const DEFAULT_PERSISTENCE_CONFIG: SignalPersistenceConfig = {
  REQUIRED_CONFIRMATIONS: 2,
  MAX_OPPOSING_TOLERANCE: 1,
  PERSISTENCE_TIMEOUT_SECONDS: 15.0,
  STALE_GRACE_SECONDS: 60.0,
  FAST_PATH_ENABLED: true,
  FAST_PATH_REQUIRED_CONFIRMATIONS: 1,
  FAST_PATH_MIN_QUALITY_SCORE: 90,
  FAST_PATH_MIN_OPTION_RVOL: 2.0,
};

export interface SignalPersistenceState {
  candidateDirection: AgreementDirection | null;
  candidateSince: number;
  confirmationCount: number;
  streakCount: number;
  opposingCount: number;
  lastEvidenceAt: number;
  staleSince?: number | null;
  hysteresisState: HysteresisState;
  isConfirmed: boolean;
  requiredConfirmations?: number;
}

export const INITIAL_PERSISTENCE_STATE: SignalPersistenceState = {
  candidateDirection: null,
  candidateSince: 0,
  confirmationCount: 0,
  streakCount: 0,
  opposingCount: 0,
  lastEvidenceAt: 0,
  staleSince: null,
  hysteresisState: "INITIALIZING",
  isConfirmed: false,
  requiredConfirmations: DEFAULT_PERSISTENCE_CONFIG.REQUIRED_CONFIRMATIONS,
};

/**
 * Deterministic freshness evaluation for live WebSocket packets and components.
 */
export function evaluateDataFreshness(
  packetTimestamp: number | null | undefined,
  currentTimestamp: number,
  spotTimestamp?: number | null,
  config: FreshnessConfig = DEFAULT_FRESHNESS_CONFIG
): FreshnessEvaluation {
  if (
    typeof packetTimestamp !== "number" ||
    !Number.isFinite(packetTimestamp) ||
    packetTimestamp <= 0
  ) {
    return {
      status: "STALE",
      ageSeconds: Infinity,
      spotFreshness: "STALE",
      optionFreshness: "STALE",
      isActionable: false,
      reason: "Packet timestamp is missing or invalid.",
    };
  }

  // Handle slight client/server clock drift
  const packetAge = Math.max(0, currentTimestamp - packetTimestamp);
  const spotAge =
    typeof spotTimestamp === "number" && Number.isFinite(spotTimestamp) && spotTimestamp > 0
      ? Math.max(0, currentTimestamp - spotTimestamp)
      : packetAge;

  const getFreshness = (age: number): DataFreshness => {
    if (age <= config.FRESH_THRESHOLD_SECONDS) return "FRESH";
    if (age <= config.AGING_THRESHOLD_SECONDS) return "AGING";
    return "STALE";
  };

  const optionFreshness = getFreshness(packetAge);
  const spotFreshness = getFreshness(spotAge);

  // Overall status: if either critical component is stale -> overall is stale
  let status: DataFreshness = "FRESH";
  if (optionFreshness === "STALE" || spotFreshness === "STALE") {
    status = "STALE";
  } else if (optionFreshness === "AGING" || spotFreshness === "AGING") {
    status = "AGING";
  }

  const staleSource =
    spotFreshness === "STALE" && optionFreshness === "STALE"
      ? "Spot & Option"
      : spotFreshness === "STALE"
        ? "Spot"
        : optionFreshness === "STALE"
          ? "Packet"
          : null;
  const reportedAge = Math.max(packetAge, spotAge);
  const isActionable = status === "FRESH" || status === "AGING";
  const reason =
    status === "FRESH"
      ? `Data stream is FRESH (age: ${packetAge.toFixed(1)}s).`
      : status === "AGING"
        ? `Data stream is AGING (age: ${reportedAge.toFixed(1)}s; trade caution advised).`
        : `${staleSource ?? "Data"} stream is STALE (age: ${reportedAge.toFixed(1)}s; live signals paused).`;

  return {
    status,
    ageSeconds: Number(reportedAge.toFixed(1)),
    spotFreshness,
    optionFreshness,
    isActionable,
    reason,
  };
}

export interface UpdatePersistenceInput {
  incomingDirection: AgreementDirection | null;
  timestamp: number;
  currentState: SignalPersistenceState;
  hasHardInvalidation?: boolean;
  invalidationReason?: string;
  freshness?: FreshnessEvaluation;
  qualityScore?: number | null;
  optionRvol?: number | null;
  config?: SignalPersistenceConfig;
}

/**
 * Pure state machine updating signal persistence, confirmation counts,
 * and hysteresis dampening while strictly enforcing hard invalidations.
 */
export function updateSignalPersistence(
  input: UpdatePersistenceInput
): SignalPersistenceState {
  const {
    incomingDirection,
    timestamp,
    currentState,
    hasHardInvalidation = false,
    freshness,
    qualityScore,
    optionRvol,
    config = DEFAULT_PERSISTENCE_CONFIG,
  } = input;

  const fastPathEnabled =
    config.FAST_PATH_ENABLED ?? DEFAULT_PERSISTENCE_CONFIG.FAST_PATH_ENABLED ?? true;
  const fastPathConfirmations =
    config.FAST_PATH_REQUIRED_CONFIRMATIONS ??
    DEFAULT_PERSISTENCE_CONFIG.FAST_PATH_REQUIRED_CONFIRMATIONS ??
    1;
  const fastPathMinQuality =
    config.FAST_PATH_MIN_QUALITY_SCORE ??
    DEFAULT_PERSISTENCE_CONFIG.FAST_PATH_MIN_QUALITY_SCORE ??
    90;
  const fastPathMinRvol =
    config.FAST_PATH_MIN_OPTION_RVOL ??
    DEFAULT_PERSISTENCE_CONFIG.FAST_PATH_MIN_OPTION_RVOL ??
    2.0;

  const isFastPathEligible =
    fastPathEnabled &&
    freshness?.status === "FRESH" &&
    typeof qualityScore === "number" &&
    Number.isFinite(qualityScore) &&
    qualityScore >= fastPathMinQuality &&
    typeof optionRvol === "number" &&
    Number.isFinite(optionRvol) &&
    optionRvol >= fastPathMinRvol;

  const effectiveRequiredConfirmations = isFastPathEligible
    ? Math.min(config.REQUIRED_CONFIRMATIONS, fastPathConfirmations)
    : config.REQUIRED_CONFIRMATIONS;

  // 1. SAFETY-CRITICAL OVERRIDE: Hard invalidation immediately clears candidate
  if (hasHardInvalidation) {
    return {
      candidateDirection: null,
      candidateSince: 0,
      confirmationCount: 0,
      streakCount: 0,
      opposingCount: 0,
      lastEvidenceAt: timestamp,
      staleSince: null,
      hysteresisState: "INVALIDATED",
      isConfirmed: false,
      requiredConfirmations: effectiveRequiredConfirmations,
    };
  }

  // 1b. Transient STALE grace window: freeze/hold confirmationCount while
  // blocking confirmation/execution (isConfirmed = false); reset once past grace.
  if (freshness?.status === "STALE") {
    const staleSince =
      typeof currentState.staleSince === "number" && currentState.staleSince > 0
        ? currentState.staleSince
        : timestamp;
    const staleOutageSeconds = Math.max(0, timestamp - staleSince);
    const withinStaleGrace =
      Number.isFinite(freshness.ageSeconds) &&
      freshness.ageSeconds <= config.STALE_GRACE_SECONDS &&
      staleOutageSeconds <= config.STALE_GRACE_SECONDS;

    if (withinStaleGrace) {
      if (!currentState.candidateDirection) {
        return currentState;
      }
      return {
        ...currentState,
        staleSince,
        hysteresisState: "STALE_HOLD",
        isConfirmed: false,
        requiredConfirmations: effectiveRequiredConfirmations,
      };
    }

    return {
      candidateDirection: null,
      candidateSince: 0,
      confirmationCount: 0,
      streakCount: 0,
      opposingCount: 0,
      lastEvidenceAt: timestamp,
      staleSince: null,
      hysteresisState: "INVALIDATED",
      isConfirmed: false,
      requiredConfirmations: effectiveRequiredConfirmations,
    };
  }

  const recoveringFromStale = currentState.hysteresisState === "STALE_HOLD";
  const staleOutageOnRecovery =
    typeof currentState.staleSince === "number" && currentState.staleSince > 0
      ? Math.max(0, timestamp - currentState.staleSince)
      : 0;

  // 2. Incoming direction is neutral or null
  if (!incomingDirection) {
    // Preserve STALE_HOLD count on the first fresh/aging tick inside the grace window
    // instead of wiping solely because lastEvidenceAt aged during the STALE pause.
    if (
      recoveringFromStale &&
      currentState.candidateDirection &&
      staleOutageOnRecovery <= config.STALE_GRACE_SECONDS
    ) {
      return {
        ...currentState,
        staleSince: null,
        opposingCount: 0,
        lastEvidenceAt: timestamp,
        hysteresisState:
          currentState.confirmationCount > 0 ? "CONFIRMING" : "INITIALIZING",
        isConfirmed: false,
        requiredConfirmations: effectiveRequiredConfirmations,
      };
    }

    // If neutral persists beyond timeout -> reset
    if (
      currentState.candidateDirection &&
      timestamp - currentState.lastEvidenceAt > config.PERSISTENCE_TIMEOUT_SECONDS
    ) {
      return {
        ...INITIAL_PERSISTENCE_STATE,
        lastEvidenceAt: timestamp,
        requiredConfirmations: effectiveRequiredConfirmations,
      };
    }

    // Retain candidate within timeout, but mark unconfirmed for new arming
    return {
      ...currentState,
      staleSince: null,
      opposingCount: 0,
      isConfirmed: false,
      requiredConfirmations: effectiveRequiredConfirmations,
    };
  }

  // 3. First candidate initialization
  if (!currentState.candidateDirection) {
    const isConfirmed = effectiveRequiredConfirmations <= 1;
    return {
      candidateDirection: incomingDirection,
      candidateSince: timestamp,
      confirmationCount: 1,
      streakCount: 1,
      opposingCount: 0,
      lastEvidenceAt: timestamp,
      staleSince: null,
      hysteresisState: isConfirmed ? "PERSISTING" : "CONFIRMING",
      isConfirmed,
      requiredConfirmations: effectiveRequiredConfirmations,
    };
  }

  // 4. Same direction continues (including recovery from STALE_HOLD)
  if (incomingDirection === currentState.candidateDirection) {
    const newConfirmationCount = currentState.confirmationCount + 1;
    const isConfirmed = newConfirmationCount >= effectiveRequiredConfirmations;
    return {
      ...currentState,
      confirmationCount: newConfirmationCount,
      streakCount: currentState.streakCount + 1,
      opposingCount: 0,
      lastEvidenceAt: timestamp,
      staleSince: null,
      hysteresisState: isConfirmed ? "PERSISTING" : "CONFIRMING",
      isConfirmed,
      requiredConfirmations: effectiveRequiredConfirmations,
    };
  }

  // 5. Opposing direction arrives (Hysteresis dampening vs Reversal)
  if (currentState.opposingCount < config.MAX_OPPOSING_TOLERANCE) {
    // Transient fluctuation absorbed by hysteresis
    return {
      ...currentState,
      staleSince: null,
      opposingCount: currentState.opposingCount + 1,
      hysteresisState: currentState.hysteresisState,
      isConfirmed: currentState.isConfirmed,
      requiredConfirmations: effectiveRequiredConfirmations,
    };
  }

  // Sustained opposing direction exceeds tolerance -> Genuine Reversal
  const isConfirmed = effectiveRequiredConfirmations <= 1;
  return {
    candidateDirection: incomingDirection,
    candidateSince: timestamp,
    confirmationCount: 1,
    streakCount: 1,
    opposingCount: 0,
    lastEvidenceAt: timestamp,
    staleSince: null,
    hysteresisState: isConfirmed ? "PERSISTING" : "REVERSING",
    isConfirmed,
    requiredConfirmations: effectiveRequiredConfirmations,
  };
}
