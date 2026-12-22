// PAVAN AI — FOUR-LEG NET PREMIUM DELTA & PRESSURE SYMMETRY ENGINE (STEP 46)
// Pure deterministic engine: evaluates net directional premium flow, Call/Put pressure symmetry,
// and continuous four-leg strength across the 4 core contracts (ATM and ATM-100 CE/PE).

import type { OiRow } from "../types";

export interface FourLegPremiumMetrics {
  ceDelta: number;
  peDelta: number;
  netPremiumDelta: number;
  pressureSymmetry: number; // [0.0, 1.0]
  directionalPressure: number; // [-1.0, +1.0]
  fourLegStrength: number; // [0.0, 1.0]
  atmCeChange: number;
  atmPeChange: number;
  lowerCeChange: number;
  lowerPeChange: number;
  isAvailable: boolean;
  reason: string;
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(Math.max(val, min), max);
}

function roundDec(val: number, places: number = 2): number {
  const factor = Math.pow(10, places);
  return Math.round(val * factor) / factor;
}

/**
 * Calculate Net Premium Delta, Pressure Symmetry, and Four-Leg Strength.
 * 
 * Monitored contracts:
 * - ATM CE
 * - ATM PE
 * - Companion strike CE (ATM - 100 for BULLISH/NEUTRAL, ATM + 100 for BEARISH)
 * - Companion strike PE (ATM - 100 for BULLISH/NEUTRAL, ATM + 100 for BEARISH)
 * 
 * Sign convention:
 * - CE price rise (>0): Bullish for NIFTY
 * - CE price drop (<0): Bearish for NIFTY
 * - PE price drop (<0): Bullish for NIFTY
 * - PE price rise (>0): Bearish for NIFTY
 * - netPremiumDelta = ceDelta - peDelta
 */
export function calculateFourLegPremiumDelta(
  rows: OiRow[],
  atmStrike: number | null,
  targetBias: "BULLISH" | "BEARISH" | "NEUTRAL" = "NEUTRAL"
): FourLegPremiumMetrics {
  const emptyResult: FourLegPremiumMetrics = {
    ceDelta: 0,
    peDelta: 0,
    netPremiumDelta: 0,
    pressureSymmetry: 0.5,
    directionalPressure: 0,
    fourLegStrength: 0,
    atmCeChange: 0,
    atmPeChange: 0,
    lowerCeChange: 0,
    lowerPeChange: 0,
    isAvailable: false,
    reason: "ATM strike or option rows unavailable.",
  };

  if (atmStrike === null || !Array.isArray(rows) || rows.length === 0) {
    return emptyResult;
  }

  const companionStrike = targetBias === "BEARISH" ? atmStrike + 100 : atmStrike - 100;

  const atmCe = rows.find((r) => r.strike === atmStrike && r.optionType === "CE");
  const atmPe = rows.find((r) => r.strike === atmStrike && r.optionType === "PE");
  const lowerCe = rows.find((r) => r.strike === companionStrike && r.optionType === "CE");
  const lowerPe = rows.find((r) => r.strike === companionStrike && r.optionType === "PE");

  const getPriceChange = (row: OiRow | undefined): number => {
    if (!row) return 0;
    if (typeof row.oneMin?.priceChange === "number" && Number.isFinite(row.oneMin.priceChange)) {
      return row.oneMin.priceChange;
    }
    if (typeof row.instant?.priceChange === "number" && Number.isFinite(row.instant.priceChange)) {
      return row.instant.priceChange;
    }
    return 0;
  };

  const atmCeChange = getPriceChange(atmCe);
  const atmPeChange = getPriceChange(atmPe);
  const lowerCeChange = getPriceChange(lowerCe);
  const lowerPeChange = getPriceChange(lowerPe);

  const ceCount = (atmCe ? 1 : 0) + (lowerCe ? 1 : 0);
  const peCount = (atmPe ? 1 : 0) + (lowerPe ? 1 : 0);

  if (ceCount === 0 && peCount === 0) {
    return {
      ...emptyResult,
      reason: "None of the four core option contracts are available.",
    };
  }

  // Calculate average Call Delta and Put Delta
  const ceDelta = ceCount > 0 ? (atmCeChange + lowerCeChange) / ceCount : 0;
  const peDelta = peCount > 0 ? (atmPeChange + lowerPeChange) / peCount : 0;

  // Net Directional Premium Delta = CE Delta - PE Delta
  const netPremiumDelta = roundDec(ceDelta - peDelta, 2);

  // Pressure Symmetry:
  // Directional signs for NIFTY:
  // CE > 0 -> Bullish (+1), CE < 0 -> Bearish (-1)
  // PE < 0 -> Bullish (+1), PE > 0 -> Bearish (-1)
  const dirCe = ceDelta > 0.05 ? 1 : ceDelta < -0.05 ? -1 : 0;
  const dirPe = peDelta < -0.05 ? 1 : peDelta > 0.05 ? -1 : 0;

  let pressureSymmetry = 0.50;

  const absCe = Math.abs(ceDelta);
  const absPe = Math.abs(peDelta);

  if (absCe < 0.10 && absPe < 0.10) {
    // Both sides flat
    pressureSymmetry = 0.50;
  } else if (dirCe !== 0 && dirPe !== 0 && dirCe === dirPe) {
    // Symmetrically aligned in same NIFTY direction
    const ratio = Math.min(absCe, absPe) / Math.max(absCe, absPe);
    pressureSymmetry = roundDec(0.70 + 0.30 * clamp(ratio, 0.0, 1.0), 2);
  } else if (dirCe === 0 || dirPe === 0) {
    // One side moves, one side flat
    const movingDelta = Math.max(absCe, absPe);
    pressureSymmetry = roundDec(0.50 + 0.15 * clamp(movingDelta / 5.0, 0.0, 1.0), 2);
  } else {
    // Conflicting directional pressure (e.g. IV expansion / opposing flow)
    const ratio = Math.min(absCe, absPe) / Math.max(absCe, absPe);
    pressureSymmetry = roundDec(clamp(0.50 - 0.40 * ratio, 0.0, 0.40), 2);
  }

  // Directional Pressure = clamp(netPremiumDelta / 10.0, -1.0, 1.0) * pressureSymmetry
  const rawDirPressure = clamp(netPremiumDelta / 10.0, -1.0, 1.0) * pressureSymmetry;
  const directionalPressure = roundDec(rawDirPressure, 2);

  // Four-Leg Strength = clamp(|directionalPressure| * 0.5 + pressureSymmetry * 0.5, 0.0, 1.0)
  const fourLegStrength = roundDec(
    clamp(Math.abs(directionalPressure) * 0.5 + pressureSymmetry * 0.5, 0.0, 1.0),
    2
  );

  let reason = "";
  if (netPremiumDelta > 0.5 && pressureSymmetry >= 0.6) {
    reason = `Four-leg premium flow is BULLISH (net delta: +${netPremiumDelta}, symmetry: ${pressureSymmetry}).`;
  } else if (netPremiumDelta < -0.5 && pressureSymmetry >= 0.6) {
    reason = `Four-leg premium flow is BEARISH (net delta: ${netPremiumDelta}, symmetry: ${pressureSymmetry}).`;
  } else if (pressureSymmetry < 0.4) {
    reason = `Four-leg premium flow has conflicting Call/Put pressure (symmetry: ${pressureSymmetry}).`;
  } else {
    reason = `Four-leg premium flow is neutral/balanced (net delta: ${netPremiumDelta}).`;
  }

  return {
    ceDelta: roundDec(ceDelta, 2),
    peDelta: roundDec(peDelta, 2),
    netPremiumDelta,
    pressureSymmetry,
    directionalPressure,
    fourLegStrength,
    atmCeChange: roundDec(atmCeChange, 2),
    atmPeChange: roundDec(atmPeChange, 2),
    lowerCeChange: roundDec(lowerCeChange, 2),
    lowerPeChange: roundDec(lowerPeChange, 2),
    isAvailable: ceCount > 0 && peCount > 0,
    reason,
  };
}
