// PAVAN AI — CONTINUOUS OI MAGNITUDE & ACCELERATION ENGINE (STEP 42)
// Analysis only: evaluates continuous strength, second-order acceleration,
// and non-binary ATM OI agreement without bypassing price or critical gates.

import type { OiRow, OiSignal } from "../types";
import type { AgreementDirection } from "./sniperAgreementEngine";

export type OiAccelerationTrend =
  | "ACCELERATING"
  | "DECELERATING"
  | "STEADY"
  | "FLAT"
  | "REVERSING";

export interface ContractOiMetrics {
  strike: number;
  optionType: "CE" | "PE";
  magnitude: number; // [0.0, 1.0]
  acceleration: number; // [-1.0, +1.0]
  accelerationTrend: OiAccelerationTrend;
  direction: "BULLISH" | "BEARISH" | "NEUTRAL";
  pressure: number; // [-1.0, +1.0] (+1 = strong bullish, -1 = strong bearish)
  rawChangePct: number;
}

export interface AtmOiAgreementResult {
  confirmed: boolean;
  direction: AgreementDirection | null;
  signal: OiSignal | null;
  netMagnitude: number; // [0.0, 1.0]
  netPressure: number; // [-1.0, +1.0]
  netAcceleration: number; // [-1.0, +1.0]
  ce: ContractOiMetrics | null;
  pe: ContractOiMetrics | null;
  confidence: number; // [0, 100]
  reason: string;
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(Math.max(val, min), max);
}

/**
 * Standard NIFTY option-to-underlying directional interpretation.
 * CE:
 *   LONG_BUILDUP     = BULLISH (+1)
 *   SHORT_COVERING   = BULLISH (+1)
 *   SHORT_BUILDUP    = BEARISH (-1)
 *   LONG_UNWINDING   = BEARISH (-1)
 * PE:
 *   SHORT_BUILDUP    = BULLISH (+1)
 *   LONG_UNWINDING   = BULLISH (+1)
 *   LONG_BUILDUP     = BEARISH (-1)
 *   SHORT_COVERING   = BEARISH (-1)
 */
export function getOptionSignalDirection(
  optionType: "CE" | "PE",
  signal: OiSignal | undefined | null
): "BULLISH" | "BEARISH" | "NEUTRAL" {
  if (!signal || signal === "NEUTRAL" || signal === "PENDING" || signal === "NONE") {
    return "NEUTRAL";
  }

  if (optionType === "CE") {
    if (signal === "LONG_BUILDUP" || signal === "SHORT_COVERING") return "BULLISH";
    if (signal === "SHORT_BUILDUP" || signal === "LONG_UNWINDING") return "BEARISH";
  } else {
    if (signal === "SHORT_BUILDUP" || signal === "LONG_UNWINDING") return "BULLISH";
    if (signal === "LONG_BUILDUP" || signal === "SHORT_COVERING") return "BEARISH";
  }

  return "NEUTRAL";
}

/**
 * Calculate continuous magnitude and second-order acceleration for a single contract.
 */
export function calculateContractOiMetrics(
  row: OiRow | undefined | null
): ContractOiMetrics | null {
  if (!row || !Number.isFinite(row.oi) || row.oi <= 0) {
    return null;
  }

  const signal = row.oneMin?.signal || row.oiEvent?.event || "NEUTRAL";
  const dir = getOptionSignalDirection(row.optionType, signal);
  const dirSign = dir === "BULLISH" ? 1 : dir === "BEARISH" ? -1 : 0;

  // 1-minute OI change & percentage
  const oiChange1m = Number.isFinite(row.oneMin?.oiChange)
    ? row.oneMin.oiChange!
    : Number.isFinite(row.oiChange)
      ? row.oiChange!
      : 0;

  const rawChangePct = Number.isFinite(row.oiChangePct)
    ? row.oiChangePct!
    : (oiChange1m / Math.max(row.oi, 25000)) * 100;

  // Continuous bounded magnitude [0.0, 1.0]
  // 3.5% shift in 1-minute is considered exceptionally strong (1.0)
  let magnitude = clamp(Math.abs(rawChangePct) / 3.5, 0.0, 1.0);

  // If neutral signal or 0 change, magnitude remains 0
  if (dir === "NEUTRAL" || Math.abs(oiChange1m) < 10) {
    magnitude = clamp(magnitude * 0.5, 0.0, 0.3);
  }

  // Directional pressure: [-1.0, +1.0]
  const pressure = Number((dirSign * magnitude).toFixed(3));

  // Second-order acceleration: compare 1M rate to 5M rate
  const r1m = oiChange1m;
  const r5m = Number.isFinite(row.fiveMin?.oiChange) ? row.fiveMin.oiChange! / 5 : r1m;

  let acceleration = 0;
  let accelerationTrend: OiAccelerationTrend = "STEADY";

  if (Math.abs(r1m) > 100 || Math.abs(r5m) > 100) {
    // Check for pressure reversal
    if (r1m * r5m < 0 && Math.abs(r1m) > 300 && Math.abs(r5m) > 300) {
      accelerationTrend = "REVERSING";
      acceleration = clamp(r1m > 0 ? 0.8 : -0.8, -1.0, 1.0);
    } else {
      const diff = r1m - r5m;
      acceleration = clamp(diff / Math.max(Math.abs(r5m), 2500), -1.0, 1.0);
      if (acceleration > 0.25) {
        accelerationTrend = "ACCELERATING";
      } else if (acceleration < -0.25) {
        accelerationTrend = "DECELERATING";
      } else if (magnitude < 0.15) {
        accelerationTrend = "FLAT";
      } else {
        accelerationTrend = "STEADY";
      }
    }
  } else if (magnitude < 0.15) {
    accelerationTrend = "FLAT";
  }

  return {
    strike: row.strike,
    optionType: row.optionType,
    magnitude: Number(magnitude.toFixed(3)),
    acceleration: Number(acceleration.toFixed(3)),
    accelerationTrend,
    direction: dir,
    pressure,
    rawChangePct: Number(rawChangePct.toFixed(2)),
  };
}

/**
 * Enhanced Non-Binary ATM OI Agreement.
 * Upgrades binary CE+PE matching with continuous magnitude & non-conflicting support.
 */
export function calculateAtmOiAgreement(
  rows: OiRow[],
  atmStrike: number,
  direction: AgreementDirection
): AtmOiAgreementResult {
  const ceRow = rows.find((r) => r.strike === atmStrike && r.optionType === "CE");
  const peRow = rows.find((r) => r.strike === atmStrike && r.optionType === "PE");

  const ce = calculateContractOiMetrics(ceRow);
  const pe = calculateContractOiMetrics(peRow);

  if (!ce && !pe) {
    return {
      confirmed: false,
      direction: null,
      signal: null,
      netMagnitude: 0,
      netPressure: 0,
      netAcceleration: 0,
      ce: null,
      pe: null,
      confidence: 0,
      reason: "ATM CE and PE rows are unavailable.",
    };
  }

  const cePress = ce ? ce.pressure : 0;
  const pePress = pe ? pe.pressure : 0;

  const netPressure = Number(((cePress + pePress) / (ce && pe ? 2 : 1)).toFixed(3));
  const netMagnitude = Number(Math.abs(netPressure).toFixed(3));
  const netAcceleration = Number((((ce ? ce.acceleration : 0) + (pe ? pe.acceleration : 0)) / (ce && pe ? 2 : 1)).toFixed(3));

  // Alignment scores relative to requested direction
  // For LONG: positive pressure supports LONG (+1)
  // For SHORT: negative pressure supports SHORT (+1)
  const ceAlignment = direction === "LONG" ? cePress : -cePress;
  const peAlignment = direction === "LONG" ? pePress : -pePress;

  // Check for strong opposing institutional flow
  const opposingCe = ceAlignment < -0.25;
  const opposingPe = peAlignment < -0.25;

  if (opposingCe || opposingPe) {
    return {
      confirmed: false,
      direction: null,
      signal: null,
      netMagnitude,
      netPressure,
      netAcceleration,
      ce,
      pe,
      confidence: Math.round(netMagnitude * 100),
      reason: `ATM OI has strong opposing flow (${opposingCe ? `CE opposes: ${cePress}` : `PE opposes: ${pePress}`}).`,
    };
  }

  // Legacy categorical wanted signals
  const legacyLongSignals: OiSignal[] = ["LONG_BUILDUP", "SHORT_COVERING"];
  const legacyShortSignals: OiSignal[] = ["SHORT_BUILDUP", "LONG_UNWINDING"];
  const legacyWanted = direction === "LONG" ? legacyLongSignals : legacyShortSignals;

  const ceSignal = ceRow?.oneMin?.signal ?? ceRow?.oiEvent?.event;
  const peSignal = peRow?.oneMin?.signal ?? peRow?.oiEvent?.event;

  const legacyConfirmed =
    !!ceSignal && !!peSignal && legacyWanted.includes(ceSignal) && legacyWanted.includes(peSignal);

  // Confirmation conditions:
  // 1. Legacy joint signal match
  // 2. Both sides support direction (each alignment >= 0.15)
  // 3. One side has strong conviction (>= 0.40) and other is non-opposing (>= -0.15)
  const bothSupport = ceAlignment >= 0.15 && peAlignment >= 0.15;
  const ceStrong = ceAlignment >= 0.40 && peAlignment >= -0.15;
  const peStrong = peAlignment >= 0.40 && ceAlignment >= -0.15;

  const confirmed = legacyConfirmed || bothSupport || ceStrong || peStrong;

  const confidence = Math.round(
    clamp((Math.max(ceAlignment, 0) + Math.max(peAlignment, 0)) * 50, 0, 100)
  );

  let reason = "";
  if (confirmed) {
    if (bothSupport) {
      reason = `ATM CE & PE jointly confirm ${direction} (CE: +${(ceAlignment * 100).toFixed(0)}%, PE: +${(peAlignment * 100).toFixed(0)}%).`;
    } else if (ceStrong) {
      reason = `ATM CE strong conviction confirms ${direction} (+${(ceAlignment * 100).toFixed(0)}% magnitude; PE neutral).`;
    } else {
      reason = `ATM PE strong conviction confirms ${direction} (+${(peAlignment * 100).toFixed(0)}% magnitude; CE neutral).`;
    }
  } else {
    reason = `ATM OI pressure is neutral or insufficient for ${direction} (net: ${(netPressure * 100).toFixed(0)}%).`;
  }

  return {
    confirmed,
    direction: confirmed ? direction : null,
    signal: confirmed ? (direction === "LONG" ? "LONG_BUILDUP" : "SHORT_BUILDUP") : null,
    netMagnitude,
    netPressure,
    netAcceleration,
    ce,
    pe,
    confidence,
    reason,
  };
}

/**
 * Backward-compatible helper for sniperAgreementEngine.
 */
export function inferAtmOiAgreement(
  rows: OiRow[],
  atmStrike: number,
  direction: AgreementDirection
): {
  confirmed: boolean;
  signal: OiSignal | null;
  reason: string;
  magnitude?: number;
  acceleration?: number;
} {
  const result = calculateAtmOiAgreement(rows, atmStrike, direction);
  return {
    confirmed: result.confirmed,
    signal: result.signal,
    reason: result.reason,
    magnitude: result.netMagnitude,
    acceleration: result.netAcceleration,
  };
}
