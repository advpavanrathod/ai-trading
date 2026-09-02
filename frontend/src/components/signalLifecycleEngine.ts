// ============================================================
// PAVAN AI — PHASE 14
// SIGNAL LIFECYCLE ENGINE
//
// Purpose:
//   Convert the existing market/signal information into a
//   deterministic lifecycle:
//
//     FORMING
//     CONFIRMED
//     TRIGGERED
//     WEAKENING
//     INVALIDATED
//     WAIT
//     DATA_NOT_READY
//
// IMPORTANT:
//   This is an execution-quality layer.
//   It does NOT replace:
//     - marketSignal
//     - priceActionEngine
//     - sniperAgreementEngine
//     - sniperQualityEngine
//     - sniperTriggerEngine
//
// It only interprets their current state.
//
// No trading orders are generated here.
// ============================================================

export type SignalLifecycleState =
  | "FORMING"
  | "CONFIRMED"
  | "TRIGGERED"
  | "WEAKENING"
  | "INVALIDATED"
  | "WAIT"
  | "DATA_NOT_READY";

export type LifecycleDirection =
  | "BULLISH"
  | "BEARISH"
  | "NEUTRAL";

export type DivergenceType =
  | "NONE"
  | "BULLISH_PRICE_OI_WEAKNESS"
  | "BEARISH_PRICE_OI_WEAKNESS"
  | "BULLISH_PRICE_VOLUME_WEAKNESS"
  | "BEARISH_PRICE_VOLUME_WEAKNESS"
  | "OI_WITHOUT_PRICE"
  | "PRICE_WITHOUT_OI";

export type EntryQuality =
  | "EXCELLENT"
  | "GOOD"
  | "FAIR"
  | "POOR"
  | "AVOID";

export interface SignalLifecycleInput {
  direction?: string | null;
  bias?: string | null;

  score?: number | null;
  confidence?: number | null;

  structure5m?: string | null;
  impulse3m?: string | null;
  execution1m?: string | null;
  alignment?: string | null;

  oiFlow?: string | null;
  relativeVolume?: string | null;

  oiChangePct?: number | null;
  oiAcceleration?: number | null;
  oiPersistenceScore?: number | null;
  volumeRatio?: number | null;

  priceChange1m?: number | null;
  priceChange3m?: number | null;

  previousScore?: number | null;
  previousConfidence?: number | null;

  triggerReady?: boolean;
  tradeReady?: boolean;

  dataReady?: boolean;

  priceFresh?: boolean;
  websocketConnected?: boolean;
}

export interface SignalLifecycleResult {
  state: SignalLifecycleState;

  direction: LifecycleDirection;

  score: number;
  confidence: number;

  entryQuality: EntryQuality;

  divergence: DivergenceType;

  persistence: number;

  confirmationCount: number;

  freshMomentum: boolean;
  oiConfirmed: boolean;
  volumeConfirmed: boolean;

  weakening: boolean;
  invalidated: boolean;

  reason: string;

  warnings: string[];
}

function finite(
  value: number | null | undefined
): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value)
  );
}

function clamp(
  value: number,
  min = 0,
  max = 100
): number {
  return Math.max(
    min,
    Math.min(max, value)
  );
}

function normalizeDirection(
  value?: string | null
): LifecycleDirection {
  const text =
    String(value ?? "").toUpperCase();

  if (
    text.includes("BULL") ||
    text === "LONG" ||
    text === "UP"
  ) {
    return "BULLISH";
  }

  if (
    text.includes("BEAR") ||
    text === "SHORT" ||
    text === "DOWN"
  ) {
    return "BEARISH";
  }

  return "NEUTRAL";
}

function directionalMatch(
  value: string | null | undefined,
  direction: LifecycleDirection
): boolean {
  if (!value || direction === "NEUTRAL") {
    return false;
  }

  const text =
    value.toUpperCase();

  if (direction === "BULLISH") {
    return (
      text.includes("BULL") ||
      text.includes("LONG") ||
      text.includes("UP")
    );
  }

  return (
    text.includes("BEAR") ||
    text.includes("SHORT") ||
    text.includes("DOWN")
  );
}

function calculateDivergence(
  input: SignalLifecycleInput,
  direction: LifecycleDirection
): DivergenceType {
  const oi =
    finite(input.oiChangePct)
      ? input.oiChangePct
      : null;

  const volume =
    finite(input.volumeRatio)
      ? input.volumeRatio
      : null;

  const price3 =
    finite(input.priceChange3m)
      ? input.priceChange3m
      : null;

  const price1 =
    finite(input.priceChange1m)
      ? input.priceChange1m
      : null;

  /*
   * Strong price movement but weak OI.
   */
  if (
    direction === "BULLISH" &&
    ((price3 !== null && price3 > 0) ||
      (price1 !== null && price1 > 0)) &&
    oi !== null &&
    oi < 0
  ) {
    return "BULLISH_PRICE_OI_WEAKNESS";
  }

  if (
    direction === "BEARISH" &&
    ((price3 !== null && price3 < 0) ||
      (price1 !== null && price1 < 0)) &&
    oi !== null &&
    oi < 0
  ) {
    return "BEARISH_PRICE_OI_WEAKNESS";
  }

  /*
   * Price movement without useful volume participation.
   */
  if (
    direction === "BULLISH" &&
    ((price3 !== null && price3 > 0) ||
      (price1 !== null && price1 > 0)) &&
    volume !== null &&
    volume < 0.7
  ) {
    return "BULLISH_PRICE_VOLUME_WEAKNESS";
  }

  if (
    direction === "BEARISH" &&
    ((price3 !== null && price3 < 0) ||
      (price1 !== null && price1 < 0)) &&
    volume !== null &&
    volume < 0.7
  ) {
    return "BEARISH_PRICE_VOLUME_WEAKNESS";
  }

  /*
   * OI expansion without meaningful price response.
   */
  if (
    oi !== null &&
    Math.abs(oi) >= 0.75 &&
    price3 !== null &&
    Math.abs(price3) < 4
  ) {
    return "OI_WITHOUT_PRICE";
  }

  /*
   * Price moved but OI remained almost unchanged.
   */
  if (
    price3 !== null &&
    Math.abs(price3) >= 8 &&
    oi !== null &&
    Math.abs(oi) < 0.25
  ) {
    return "PRICE_WITHOUT_OI";
  }

  return "NONE";
}

export function calculateSignalLifecycle(
  input: SignalLifecycleInput
): SignalLifecycleResult {
  const direction =
    normalizeDirection(
      input.direction ?? input.bias
    );

  const score =
    clamp(
      finite(input.score)
        ? input.score
        : 0
    );

  const confidence =
    clamp(
      finite(input.confidence)
        ? input.confidence
        : 0
    );

  const warnings: string[] = [];

  if (input.dataReady === false) {
    return {
      state: "DATA_NOT_READY",
      direction,
      score,
      confidence,
      entryQuality: "AVOID",
      divergence: "NONE",
      persistence: 0,
      confirmationCount: 0,
      freshMomentum: false,
      oiConfirmed: false,
      volumeConfirmed: false,
      weakening: false,
      invalidated: false,
      reason:
        "Required market data is not ready.",
      warnings: [
        "Do not evaluate a live entry until data is ready.",
      ],
    };
  }

  if (
    input.websocketConnected === false ||
    input.priceFresh === false
  ) {
    return {
      state: "DATA_NOT_READY",
      direction,
      score,
      confidence,
      entryQuality: "AVOID",
      divergence: "NONE",
      persistence: 0,
      confirmationCount: 0,
      freshMomentum: false,
      oiConfirmed: false,
      volumeConfirmed: false,
      weakening: false,
      invalidated: false,
      reason:
        "Live price feed is not fresh.",
      warnings: [
        "WebSocket/price freshness problem.",
        "Do not trust a stale entry.",
      ],
    };
  }

  if (direction === "NEUTRAL") {
    return {
      state: "WAIT",
      direction,
      score,
      confidence,
      entryQuality: "POOR",
      divergence: "NONE",
      persistence: 0,
      confirmationCount: 0,
      freshMomentum: false,
      oiConfirmed: false,
      volumeConfirmed: false,
      weakening: false,
      invalidated: false,
      reason:
        "No directional market signal.",
      warnings: [],
    };
  }

  const structureConfirmed =
    directionalMatch(
      input.structure5m,
      direction
    );

  const impulseConfirmed =
    directionalMatch(
      input.impulse3m,
      direction
    );

  const executionConfirmed =
    directionalMatch(
      input.execution1m,
      direction
    );

  const alignmentConfirmed =
    directionalMatch(
      input.alignment,
      direction
    );

  const oiConfirmed =
    finite(input.oiPersistenceScore)
      ? input.oiPersistenceScore >= 0.45
      : finite(input.oiChangePct)
        ? Math.abs(input.oiChangePct) >= 0.25
        : false;

  const volumeConfirmed =
    finite(input.volumeRatio)
      ? input.volumeRatio >= 1.0
      : false;

  const freshMomentum =
    impulseConfirmed &&
    executionConfirmed;

  const confirmationCount =
    [
      structureConfirmed,
      impulseConfirmed,
      executionConfirmed,
      alignmentConfirmed,
      oiConfirmed,
      volumeConfirmed,
    ].filter(Boolean).length;

  const persistence =
    finite(input.oiPersistenceScore)
      ? clamp(
          input.oiPersistenceScore * 100
        )
      : 0;

  const divergence =
    calculateDivergence(
      input,
      direction
    );

  /*
   * Detect weakening.
   */
  const scoreFalling =
    finite(input.previousScore) &&
    input.score !== null &&
    input.score !== undefined &&
    input.previousScore - score >= 8;

  const confidenceFalling =
    finite(input.previousConfidence) &&
    input.confidence !== null &&
    input.confidence !== undefined &&
    input.previousConfidence - confidence >= 10;

  const weakening =
    scoreFalling ||
    confidenceFalling ||
    divergence ===
      "BULLISH_PRICE_OI_WEAKNESS" ||
    divergence ===
      "BEARISH_PRICE_OI_WEAKNESS" ||
    divergence ===
      "BULLISH_PRICE_VOLUME_WEAKNESS" ||
    divergence ===
      "BEARISH_PRICE_VOLUME_WEAKNESS";

  if (scoreFalling) {
    warnings.push(
      "Signal score is falling."
    );
  }

  if (confidenceFalling) {
    warnings.push(
      "Signal confidence is falling."
    );
  }

  if (divergence !== "NONE") {
    warnings.push(
      `Divergence detected: ${divergence}.`
    );
  }

  /*
   * Hard invalidation.
   */
  const invalidated =
    score < 35 ||
    confidence < 30 ||
    (
        structureConfirmed === false &&
        impulseConfirmed === false &&
        executionConfirmed === false
    );

  if (invalidated) {
    return {
      state: "INVALIDATED",
      direction,
      score,
      confidence,
      entryQuality: "AVOID",
      divergence,
      persistence,
      confirmationCount,
      freshMomentum,
      oiConfirmed,
      volumeConfirmed,
      weakening: true,
      invalidated: true,
      reason:
        "Directional structure and momentum are no longer sufficiently valid.",
      warnings,
    };
  }

  /*
   * Triggered is only allowed when the existing trigger
   * engine has already said the setup is ready.
   */
  if (
    input.triggerReady === true ||
    input.tradeReady === true
  ) {
    if (!weakening && divergence === "NONE") {
      return {
        state: "TRIGGERED",
        direction,
        score,
        confidence,
        entryQuality:
          score >= 90 && confidence >= 80
            ? "EXCELLENT"
            : "GOOD",
        divergence,
        persistence,
        confirmationCount,
        freshMomentum,
        oiConfirmed,
        volumeConfirmed,
        weakening: false,
        invalidated: false,
        reason:
          "Existing trigger/decision engine is ready and the lifecycle remains healthy.",
        warnings,
      };
    }

    return {
      state: "WEAKENING",
      direction,
      score,
      confidence,
      entryQuality: "POOR",
      divergence,
      persistence,
      confirmationCount,
      freshMomentum,
      oiConfirmed,
      volumeConfirmed,
      weakening: true,
      invalidated: false,
      reason:
        "Trigger conditions exist, but momentum/OI/volume quality is deteriorating.",
      warnings,
    };
  }

  /*
   * Confirmed.
   */
  if (
    score >= 70 &&
    confidence >= 65 &&
    confirmationCount >= 4 &&
    freshMomentum &&
    !weakening
  ) {
    return {
      state: "CONFIRMED",
      direction,
      score,
      confidence,
      entryQuality:
        score >= 85 && confidence >= 75
          ? "GOOD"
          : "FAIR",
      divergence,
      persistence,
      confirmationCount,
      freshMomentum,
      oiConfirmed,
      volumeConfirmed,
      weakening: false,
      invalidated: false,
      reason:
        "Directional structure, 3M impulse and 1M execution are aligned.",
      warnings,
    };
  }

  /*
   * Weakening before trigger.
   */
  if (weakening) {
    return {
      state: "WEAKENING",
      direction,
      score,
      confidence,
      entryQuality: "POOR",
      divergence,
      persistence,
      confirmationCount,
      freshMomentum,
      oiConfirmed,
      volumeConfirmed,
      weakening: true,
      invalidated: false,
      reason:
        "The directional idea exists, but confirmation quality is deteriorating.",
      warnings,
    };
  }

  /*
   * Forming.
   */
  if (
    score >= 50 &&
    confidence >= 45 &&
    (
      impulseConfirmed ||
      executionConfirmed ||
      oiConfirmed
    )
  ) {
    return {
      state: "FORMING",
      direction,
      score,
      confidence,
      entryQuality: "FAIR",
      divergence,
      persistence,
      confirmationCount,
      freshMomentum,
      oiConfirmed,
      volumeConfirmed,
      weakening: false,
      invalidated: false,
      reason:
        "Directional setup is developing but full confirmation is not yet present.",
      warnings,
    };
  }

  return {
    state: "WAIT",
    direction,
    score,
    confidence,
    entryQuality: "POOR",
    divergence,
    persistence,
    confirmationCount,
    freshMomentum,
    oiConfirmed,
    volumeConfirmed,
    weakening: false,
    invalidated: false,
    reason:
      "Directional bias exists, but confirmation is insufficient.",
    warnings,
  };
}
