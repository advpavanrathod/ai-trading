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
  STALE_GRACE_SECONDS: number; // default: 25.0s max data age for transient STALE hold
}

export const DEFAULT_PERSISTENCE_CONFIG: SignalPersistenceConfig = {
  REQUIRED_CONFIRMATIONS: 2,
  MAX_OPPOSING_TOLERANCE: 1,
  PERSISTENCE_TIMEOUT_SECONDS: 15.0,
  STALE_GRACE_SECONDS: 25.0,
};

export interface SignalPersistenceState {
  candidateDirection: AgreementDirection | null;
  candidateSince: number;
  confirmationCount: number;
  streakCount: number;
  opposingCount: number;
  lastEvidenceAt: number;
  hysteresisState: HysteresisState;
  isConfirmed: boolean;
}

export const INITIAL_PERSISTENCE_STATE: SignalPersistenceState = {
  candidateDirection: null,
  candidateSince: 0,
  confirmationCount: 0,
  streakCount: 0,
  opposingCount: 0,
  lastEvidenceAt: 0,
  hysteresisState: "INITIALIZING",
  isConfirmed: false,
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
    config = DEFAULT_PERSISTENCE_CONFIG,
  } = input;

  // 1. SAFETY-CRITICAL OVERRIDE: Hard invalidation immediately clears candidate
  if (hasHardInvalidation) {
    return {
      candidateDirection: null,
      candidateSince: 0,
      confirmationCount: 0,
      streakCount: 0,
      opposingCount: 0,
      lastEvidenceAt: timestamp,
      hysteresisState: "INVALIDATED",
      isConfirmed: false,
    };
  }

  // 1b. Transient STALE grace window: freeze/hold confirmationCount while
  // blocking confirmation/execution (isConfirmed = false); reset once past grace.
  if (freshness?.status === "STALE") {
    const withinStaleGrace =
      Number.isFinite(freshness.ageSeconds) &&
      freshness.ageSeconds <= config.STALE_GRACE_SECONDS;

    if (withinStaleGrace) {
      if (!currentState.candidateDirection) {
        return currentState;
      }
      return {
        ...currentState,
        hysteresisState: "STALE_HOLD",
        isConfirmed: false,
      };
    }

    return {
      candidateDirection: null,
      candidateSince: 0,
      confirmationCount: 0,
      streakCount: 0,
      opposingCount: 0,
      lastEvidenceAt: timestamp,
      hysteresisState: "INVALIDATED",
      isConfirmed: false,
    };
  }

  // 2. Incoming direction is neutral or null
  if (!incomingDirection) {
    // If neutral persists beyond timeout -> reset
    if (
      currentState.candidateDirection &&
      timestamp - currentState.lastEvidenceAt > config.PERSISTENCE_TIMEOUT_SECONDS
    ) {
      return {
        ...INITIAL_PERSISTENCE_STATE,
        lastEvidenceAt: timestamp,
      };
    }

    // Retain candidate within timeout, but mark unconfirmed for new arming
    return {
      ...currentState,
      opposingCount: 0,
      isConfirmed: false,
    };
  }

  // 3. First candidate initialization
  if (!currentState.candidateDirection) {
    const isConfirmed = config.REQUIRED_CONFIRMATIONS <= 1;
    return {
      candidateDirection: incomingDirection,
      candidateSince: timestamp,
      confirmationCount: 1,
      streakCount: 1,
      opposingCount: 0,
      lastEvidenceAt: timestamp,
      hysteresisState: isConfirmed ? "PERSISTING" : "CONFIRMING",
      isConfirmed,
    };
  }

  // 4. Same direction continues
  if (incomingDirection === currentState.candidateDirection) {
    const newConfirmationCount = currentState.confirmationCount + 1;
    const isConfirmed = newConfirmationCount >= config.REQUIRED_CONFIRMATIONS;
    return {
      ...currentState,
      confirmationCount: newConfirmationCount,
      streakCount: currentState.streakCount + 1,
      opposingCount: 0,
      lastEvidenceAt: timestamp,
      hysteresisState: isConfirmed ? "PERSISTING" : "CONFIRMING",
      isConfirmed,
    };
  }

  // 5. Opposing direction arrives (Hysteresis dampening vs Reversal)
  if (currentState.opposingCount < config.MAX_OPPOSING_TOLERANCE) {
    // Transient fluctuation absorbed by hysteresis
    return {
      ...currentState,
      opposingCount: currentState.opposingCount + 1,
      hysteresisState: currentState.hysteresisState,
      isConfirmed: currentState.isConfirmed,
    };
  }

  // Sustained opposing direction exceeds tolerance -> Genuine Reversal
  const isConfirmed = config.REQUIRED_CONFIRMATIONS <= 1;
  return {
    candidateDirection: incomingDirection,
    candidateSince: timestamp,
    confirmationCount: 1,
    streakCount: 1,
    opposingCount: 0,
    lastEvidenceAt: timestamp,
    hysteresisState: isConfirmed ? "PERSISTING" : "REVERSING",
    isConfirmed,
  };
}
