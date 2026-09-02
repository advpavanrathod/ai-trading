import {
  useEffect,
  useState,
  useRef,
} from "react";

import type { OiRow } from "./types";
import LiveSignalMonitor from "./components/LiveSignalMonitor";

// import {
//   calculateSniperAgreement,
//   type SniperAgreementResult,
// } from "./components/sniperAgreementEngine";

// import {
//   calculateSniperQuality,
//   type SniperQualityResult,
// } from "./components/sniperQualityEngine";

// import {
//   calculateSniperTrigger,
//   type SniperTriggerResult,
// } from "./components/sniperTriggerEngine";

// import {
//   calculateSniperDecision,
//   type SniperDecisionResult,
// } from "./components/sniperDecisionEngine";

import {
  calculateSniperAgreement,
  inferAtmOiAgreement,
  type SniperAgreementResult,
} from "./components/sniperAgreementEngine";

import {
  calculateSniperQuality,
  type SniperQualityInput,
  type SniperQualityResult,
} from "./components/sniperQualityEngine";

import {
  calculateSniperTrigger,
  type SniperTriggerResult,
} from "./components/sniperTriggerEngine";

import {
  calculateSniperDecision,
} from "./components/sniperDecisionEngine";

import SniperDecisionPanel from "./components/SniperDecisionPanel";

import { useOiSocket } from "./hooks/useOiSocket";
import { OiTable } from "./components/OiTable";
import { HistoryPanel } from "./components/HistoryPanel";
import { MarketSignalDiagnostic } from "./components/MarketSignalDiagnostic";

import {
  OverallNiftyBias,
  calculateOverallNiftyBias,
} from "./components/OverallNiftyBias";

import { TradeReadiness } from "./components/TradeReadiness";

import DataReadiness from "./components/DataReadiness";

import {
  calculatePriceActionConfirmation,
  getNextPriceActionConfirmationState,
  type PriceActionConfirmationState,
} from "./components/priceActionEngine";
import {
  calculateFourLegTransition,
  type FourLegTransitionResult,
} from "./components/fourLegTransitionEngine";

import {
  calculateFourLegConfirmation,
} from "./components/fourLegConfirmationEngine";
import {
  calculateFourLegStability,
  type FourLegStabilityState,
} from "./components/fourLegStabilityEngine";
import {
  calculateAtmVwapConfirmation,
} from "./components/optionVwapEngine";

import {
  calculateSignalQuality,
} from "./components/signalQualityEngine";

import {
  calculateSniperEntry,
  getNextSniperEntryState,
  type SniperEntryState,
} from "./components/sniperEntryEngine";

import {
  evaluateDataFreshness,
  updateSignalPersistence,
  INITIAL_PERSISTENCE_STATE,
  type SignalPersistenceState,
} from "./components/signalPersistenceEngine";

import {
  calculateExecutionPlan,
} from "./components/sniperExecutionEngine";

import {
  calculateOptionExecutionPlan,
} from "./components/optionExecutionEngine";

import {
  calculateSwingStructure,
} from "./components/swingStructureEngine";

// ============================================================
// MARKET SESSION TYPE
// ============================================================

type MarketSessionInfo = {
  session:
  | "CLOSED"
  | "PRE_OPEN"
  | "LIVE"
  | "POST_MARKET";

  label: string;
  description: string;

  isLive: boolean;
  isClosed: boolean;
};


// ============================================================
// WEBSOCKET STATUS COLORS
// ============================================================

const STATUS_COLORS: Record<
  string,
  string
> = {
  connecting: "#f0ad4e",
  open: "#2ecc71",
  closed: "#e74c3c",
  error: "#e74c3c",
};


// ============================================================
// MARKET SESSION COLORS
// ============================================================

const MARKET_SESSION_COLORS: Record<
  string,
  string
> = {
  CLOSED: "#ea868f",
  PRE_OPEN: "#f0ad4e",
  LIVE: "#75b798",
  POST_MARKET: "#74c0fc",
};


// ============================================================
// APPLICATION
// ============================================================

export default function App() {

  // ==========================================================
  // OI WEBSOCKET DATA
  // ==========================================================

  const {
    rows,
    atmStrike,
    marketSignal,
    spotPrice,
    previousSpotPrice,
    priceHistory,
    lastUpdate,
    status,
  } = useOiSocket();
  useEffect(() => {
    console.log(
      "========== [APP] HISTORY PROP ==========",
      {
        length: priceHistory.length,
        first: priceHistory[0],
        last:
          priceHistory[
            priceHistory.length - 1
          ],
      }
    );
  }, [priceHistory]);

  const snapshotLabel =
    lastUpdate === null
      ? "Snapshot: waiting for live data"
      : `Snapshot: ${new Date(lastUpdate * 1000).toLocaleTimeString()}`;

  /*
   =========================================================
   STEP 35.5 — FOUR-LEG TRANSITION MEMORY
   =========================================================
  */

  const previousFourLegRowsRef =
    useRef<OiRow[]>([]);

  const previousFourLegAtmRef =
    useRef<number | null>(null);

  // STEP 35.19 — Price-action reversal memory. It is diagnostic only.
  const priceActionConfirmationRef =
    useRef<PriceActionConfirmationState | null>(null);

  // STEP 38 — Sniper entry execution memory.
  const sniperEntryMemoryRef =
    useRef<SniperEntryState | null>(null);

  // Diagnostic-only: records consecutive, timestamped four-leg confirmations.
  const fourLegStabilityRef =
    useRef<FourLegStabilityState | null>(null);

  // STEP 43 — Signal persistence & hysteresis state.
  const signalPersistenceRef =
    useRef<SignalPersistenceState>(INITIAL_PERSISTENCE_STATE);

  // ==========================================================
  // MARKET SESSION STATE
  // ==========================================================

  const [
    marketSession,
    setMarketSession,
  ] = useState<MarketSessionInfo | null>(
    null
  );


  // ==========================================================
  // MARKET SESSION API
  //
  // IMPORTANT:
  //
  // WebSocket "open" means:
  //     Feed connection is open.
  //
  // Market session "LIVE" means:
  //     NSE market is actually live.
  //
  // These are intentionally kept separate.
  // ==========================================================

  useEffect(() => {

    let cancelled = false;

    const fetchMarketSession =
      async () => {

        try {

          const response =
            await fetch(
              "http://127.0.0.1:8000/api/session"
            );

          if (!response.ok) {
            throw new Error(
              `Session request failed: ${response.status}`
            );
          }

          const data =
            (await response.json()) as MarketSessionInfo;

          if (!cancelled) {
            setMarketSession(data);
          }

        } catch (error) {

          console.error(
            "Failed to fetch market session:",
            error
          );

        }
      };


    // Initial session check
    fetchMarketSession();


    // Refresh every 30 seconds
    const timer =
      window.setInterval(
        fetchMarketSession,
        30_000
      );


    return () => {

      cancelled = true;

      window.clearInterval(
        timer
      );

    };

  }, []);


  // ==========================================================
  // NIFTY SPOT PRICE DIRECTION
  // ==========================================================

  const spotChange =
    spotPrice !== null &&
      previousSpotPrice !== null
      ? spotPrice -
      previousSpotPrice
      : null;


  const spotDirection =
    spotChange === null
      ? "FLAT"
      : spotChange > 0
        ? "UP"
        : spotChange < 0
          ? "DOWN"
          : "FLAT";


  // ==========================================================
  // OVERALL NIFTY CALCULATION
  // ==========================================================

  const overall =
    calculateOverallNiftyBias(
      rows,
      atmStrike
    );

  // Diagnostic-only confirmation from the ATM option pair's own 10-minute
  // volume-weighted prices. It does not alter existing entry gates.
  const atmVwapConfirmation =
    calculateAtmVwapConfirmation(
      rows,
      atmStrike
    );
  // ==========================================================
  // STEP 34.7
  // LIVE FOUR-LEG CORE DIAGNOSTIC
  //
  // Analysis only.
  // Does NOT modify Overall Bias,
  // Trade Readiness or Sniper.
  // ==========================================================

  const fourLeg =
    calculateFourLegConfirmation(
      rows,
      atmStrike
    );

  const fourLegStability =
    calculateFourLegStability({
      previousState: fourLegStabilityRef.current,
      direction: fourLeg.direction,
      timestamp: lastUpdate,
    });

  useEffect(() => {
    fourLegStabilityRef.current = fourLegStability.nextState;
  }, [fourLegStability.nextState]);

  // ==========================================================
  // STEP 34.7 — LIVE FOUR-LEG CORE DIAGNOSTIC
  //
  // Analysis only.
  // Does NOT modify Overall Bias,
  // Trade Readiness or Sniper.
  // ==========================================================

  useEffect(() => {

    if (rows.length === 0) {
      return;
    }

    console.log(
      "============================================================"
    );

    console.log(
      "PAVAN AI — LIVE FOUR LEG DIAGNOSTIC"
    );

    console.log(
      "============================================================"
    );

    console.log(
      "ATM           :",
      fourLeg.atmStrike
    );

    console.log(
      "Lower Strike  :",
      fourLeg.lowerStrike
    );

    console.log(
      "Available Legs:",
      `${fourLeg.availableLegs}/${fourLeg.requiredLegs}`
    );

    console.log(
      "Bullish Legs  :",
      fourLeg.bullishLegs
    );

    console.log(
      "Bearish Legs  :",
      fourLeg.bearishLegs
    );

    console.log(
      "Mixed Legs    :",
      fourLeg.mixedLegs
    );

    console.log(
      "1M Direction  :",
      fourLeg.oneMin.direction
    );

    console.log(
      "5M Direction  :",
      fourLeg.fiveMin.direction
    );

    console.log(
      "CORE RESULT   :",
      fourLeg.direction
    );

    console.log(
      "Reason        :",
      fourLeg.reason
    );

    console.log(
      "============================================================"
    );

  }, [
    fourLeg,
    rows.length,
  ]);

  // ==========================================================
  // STEP 35.6 — FOUR-LEG TRANSITION CALCULATION
  //
  // Compare CURRENT four-leg structure against the PREVIOUS
  // comparable four-leg snapshot.
  //
  // Analysis only.
  // Does NOT modify:
  // - Overall NIFTY Bias
  // - Trade Readiness
  // - Price Action
  // - Sniper Decision
  // ==========================================================

  const previousRows =
    previousFourLegRowsRef.current;

  const previousAtm =
    previousFourLegAtmRef.current;

  const canCompareFourLeg =
    atmStrike !== null &&
    previousAtm !== null &&
    previousAtm === atmStrike &&
    previousRows.length > 0;

  let fourLegTransition:
    FourLegTransitionResult | null = null;

  if (
    canCompareFourLeg &&
    atmStrike !== null
  ) {
    fourLegTransition =
      calculateFourLegTransition(
        rows,
        previousRows,
        atmStrike
      );
  }

  // ==========================================================
  // STEP 35.8 — SAVE FOUR-LEG SNAPSHOT
  //
  // Save the CURRENT live snapshot so that the NEXT
  // render can compare against it.
  //
  // Analysis / memory only.
  // Does NOT modify:
  // - Overall NIFTY Bias
  // - Trade Readiness
  // - Price Action
  // - Sniper Decision
  // ==========================================================

  useEffect(() => {
    if (
      rows.length === 0 ||
      atmStrike === null
    ) {
      return;
    }

    previousFourLegRowsRef.current = rows;
    previousFourLegAtmRef.current = atmStrike;

  }, [
    rows,
    atmStrike,
  ]);

  // ==========================================================
  // STEP 35.6 — TEMPORARY TRANSITION DIAGNOSTIC
  //
  // Analysis only.
  // Prints the complete transition result.
  //
  // IMPORTANT:
  // No individual properties are assumed here.
  // This prevents the diagnostic from depending on fields
  // that may not exist in FourLegTransitionResult.
  // ==========================================================

  // ==========================================================
  // STEP 35.9 — RAW FOUR-LEG TRANSITION DIAGNOSTIC
  //
  // Purpose:
  // Inspect exactly what changed between the previous
  // four-leg snapshot and the current four-leg snapshot.
  //
  // ANALYSIS ONLY.
  // Does NOT modify:
  // - Overall NIFTY Bias
  // - Trade Readiness
  // - Price Action
  // - Sniper Decision
  // ==========================================================

  useEffect(() => {

    if (!fourLegTransition) {
      return;
    }

    console.log(
      "============================================================"
    );

    console.log(
      "PAVAN AI — RAW FOUR LEG TRANSITION DIAGNOSTIC"
    );

    console.log(
      "============================================================"
    );

    // ----------------------------------------------------------
    // BASIC STRUCTURE
    // ----------------------------------------------------------

    console.log(
      "ATM              :",
      fourLegTransition.atmStrike
    );

    console.log(
      "Lower Strike     :",
      fourLegTransition.lowerStrike
    );

    console.log(
      "Required Legs    :",
      fourLegTransition.requiredLegs
    );

    console.log(
      "Available Legs   :",
      fourLegTransition.availableLegs
    );

    console.log(
      "Baseline Ready   :",
      fourLegTransition.baselineReady
    );

    // ----------------------------------------------------------
    // 1-MINUTE TRANSITIONS
    // ----------------------------------------------------------

    console.log(
      "1M Transitions   :",
      fourLegTransition.oneMinTransitions
    );

    console.log(
      "1M Bullish Trans :",
      fourLegTransition.oneMinBullishTransitions
    );

    console.log(
      "1M Bearish Trans :",
      fourLegTransition.oneMinBearishTransitions
    );

    console.log(
      "1M Bullish Activ :",
      fourLegTransition.oneMinBullishActivations
    );

    console.log(
      "1M Bearish Activ :",
      fourLegTransition.oneMinBearishActivations
    );

    // ----------------------------------------------------------
    // 5-MINUTE TRANSITIONS
    // ----------------------------------------------------------

    console.log(
      "5M Transitions   :",
      fourLegTransition.fiveMinTransitions
    );

    console.log(
      "5M Bullish Trans :",
      fourLegTransition.fiveMinBullishTransitions
    );

    console.log(
      "5M Bearish Trans :",
      fourLegTransition.fiveMinBearishTransitions
    );

    console.log(
      "5M Bullish Activ :",
      fourLegTransition.fiveMinBullishActivations
    );

    console.log(
      "5M Bearish Activ :",
      fourLegTransition.fiveMinBearishActivations
    );

    // ----------------------------------------------------------
    // TOTAL TRANSITIONS
    // ----------------------------------------------------------

    console.log(
      "Bullish Total    :",
      fourLegTransition.bullishTransitions
    );

    console.log(
      "Bearish Total    :",
      fourLegTransition.bearishTransitions
    );

    // ----------------------------------------------------------
    // ENGINE RESULT
    // ----------------------------------------------------------

    console.log(
      "Transition State :",
      fourLegTransition.transitionState
    );

    console.log(
      "Strength         :",
      fourLegTransition.strength
    );

    console.log(
      "Reason           :",
      fourLegTransition.reason
    );

    // ----------------------------------------------------------
    // INDIVIDUAL FOUR LEGS
    // ----------------------------------------------------------

    console.log(
      "============================================================"
    );

    console.log(
      "PAVAN AI — FOUR LEG RAW TRANSITIONS"
    );

    console.log(
      "============================================================"
    );

    for (
      const leg of fourLegTransition.legs
    ) {

      console.log(
        `${leg.strike} ${leg.optionType}`
      );

      console.log(
        "  1M Previous Signal :",
        leg.oneMinPrevious
      );

      console.log(
        "  1M Current Signal  :",
        leg.oneMinCurrent
      );

      console.log(
        "  1M Signal Changed  :",
        leg.oneMinSignalChanged
      );

      console.log(
        "  1M Previous Dir    :",
        leg.oneMinDirectionPrevious
      );

      console.log(
        "  1M Current Dir     :",
        leg.oneMinDirectionCurrent
      );

      console.log(
        "  1M Direction Chg   :",
        leg.oneMinDirectionChanged
      );

      console.log(
        "  1M Transition      :",
        leg.oneMinTransition
      );

      console.log(
        "  5M Previous Signal :",
        leg.fiveMinPrevious
      );

      console.log(
        "  5M Current Signal  :",
        leg.fiveMinCurrent
      );

      console.log(
        "  5M Signal Changed  :",
        leg.fiveMinSignalChanged
      );

      console.log(
        "  5M Previous Dir    :",
        leg.fiveMinDirectionPrevious
      );

      console.log(
        "  5M Current Dir     :",
        leg.fiveMinDirectionCurrent
      );

      console.log(
        "  5M Direction Chg   :",
        leg.fiveMinDirectionChanged
      );

      console.log(
        "  5M Transition      :",
        leg.fiveMinTransition
      );

      console.log(
        "------------------------------------------------------------"
      );
    }

    // ----------------------------------------------------------
    // CONSOLE TABLE
    // ----------------------------------------------------------

    console.table(
      fourLegTransition.legs.map(
        (leg) => ({
          Strike: leg.strike,
          Type: leg.optionType,

          "1M Previous":
            leg.oneMinPrevious,

          "1M Current":
            leg.oneMinCurrent,

          "1M Signal Changed":
            leg.oneMinSignalChanged,

          "1M Previous Direction":
            leg.oneMinDirectionPrevious,

          "1M Current Direction":
            leg.oneMinDirectionCurrent,

          "1M Direction Changed":
            leg.oneMinDirectionChanged,

          "1M Transition":
            leg.oneMinTransition,

          "5M Previous":
            leg.fiveMinPrevious,

          "5M Current":
            leg.fiveMinCurrent,

          "5M Signal Changed":
            leg.fiveMinSignalChanged,

          "5M Previous Direction":
            leg.fiveMinDirectionPrevious,

          "5M Current Direction":
            leg.fiveMinDirectionCurrent,

          "5M Direction Changed":
            leg.fiveMinDirectionChanged,

          "5M Transition":
            leg.fiveMinTransition,
        })
      )
    );

    console.log(
      "============================================================"
    );

  }, [
    fourLegTransition,
  ]);

  // ==========================================================
  // PRICE ACTION CONFIRMATION
  // ==========================================================

  const priceAction =
    calculatePriceActionConfirmation({
      overallBias:
        overall.bias,

      currentPrice:
        spotPrice,

      history:
        priceHistory,

      confirmationState:
        priceActionConfirmationRef.current,
    });
  // ==========================================================
  // STEP 36 — MULTI-TIMEFRAME PRICE ACTION DIAGNOSTIC
  // ==========================================================

  console.log("========== PRICE ACTION DIAGNOSTIC ==========");
  console.log("NIFTY SPOT:", spotPrice);
  console.log("PRICE HISTORY SAMPLES:", priceHistory.length);

  if (priceHistory.length > 1) {
    const first = priceHistory[0];
    const last = priceHistory[priceHistory.length - 1];

    console.log("========== HISTORY TIME SPAN ==========");
    console.log("FIRST:", first);
    console.log("LAST:", last);
    console.log(
      "SPAN SECONDS:",
      last.timestamp - first.timestamp
    );
    console.log(
      "SPAN MINUTES:",
      (last.timestamp - first.timestamp) / 60
    );
  }

  console.log(
    "1M CHANGE:",
    priceAction.oneMinChange
  );

  console.log(
    "1M DIRECTION:",
    priceAction.oneMinDirection
  );

  console.log(
    "5M CHANGE:",
    priceAction.fiveMinChange
  );

  console.log(
    "5M DIRECTION:",
    priceAction.fiveMinDirection
  );

  console.log(
    "15M CHANGE:",
    priceAction.fifteenMinChange
  );

  console.log(
    "15M DIRECTION:",
    priceAction.fifteenMinDirection
  );

  console.log(
    "TIMEFRAME ALIGNMENT:",
    priceAction.timeframeAlignment
  );

  console.log(
    "5M PERCENT:",
    priceAction.fiveMinPercent
  );

  console.log(
    "15M PERCENT:",
    priceAction.fifteenMinPercent
  );

  console.log(
    "15M RANGE:",
    priceAction.rangeSize
  );

  console.log(
    "MARKET REGIME:",
    priceAction.marketRegime
  );

  console.log(
    "OI BIAS:",
    overall.bias
  );

  console.log(
    "PRICE ACTION STATUS:",
    priceAction.status
  );

  console.log(
    "PRICE ACTION BIAS:",
    priceAction.bias
  );

  console.log(
    "BREAKOUT:",
    priceAction.breakout
  );

  console.log(
    "BREAKDOWN:",
    priceAction.breakdown
  );

  console.log(
    "REASON:",
    priceAction.reason
  );

  console.log("==============================================");

  // ==========================================================
  // STEP 37 — SIGNAL QUALITY & SNIPER ENTRY QUALIFICATION
  // ==========================================================

  const signalQuality =
    calculateSignalQuality({
      overallBias:
        overall.bias,
      confidence:
        overall.confidence,
      marketState:
        overall.marketState,
      activeContracts:
        overall.activeContracts,
      priceAction,
      fourLegConfirmation:
        fourLeg,
      fourLegTransition,
      marketSession,
      rows,
      atmStrike,
    });

  console.log("========== SIGNAL QUALITY DIAGNOSTIC ==========");
  console.log("STATUS:", signalQuality.status);
  console.log("GRADE:", signalQuality.grade);
  console.log("SCORE:", signalQuality.score);
  console.log("BIAS:", signalQuality.bias);
  console.log("IS SNIPER READY:", signalQuality.isSniperReady);
  console.log("IS 1M PULLBACK:", signalQuality.is1MPullback);
  console.log("REASON:", signalQuality.reason);
  console.log("SCORE BREAKDOWN:", signalQuality.scoreBreakdown);
  console.log("==============================================");

  // ==========================================================
  // STEP 43.1 — SIGNAL FRESHNESS EVALUATION
  // ==========================================================

  const currentEvalTime = lastUpdate ?? Math.floor(Date.now() / 1000);
  const dataFreshness = evaluateDataFreshness(
    lastUpdate,
    currentEvalTime,
    priceHistory.length > 0 ? priceHistory[priceHistory.length - 1].timestamp : null
  );

  // ==========================================================
  // STEP 38.1 — SNIPER DATA READINESS
  // ==========================================================

  const sniperDataReady =
    spotPrice !== null &&
    atmStrike !== null &&
    lastUpdate !== null &&
    rows.length >= 4 &&
    priceHistory.length > 0 &&
    dataFreshness.isActionable;

  // ==========================================================
  // STEP 38.2 — SNIPER DIRECTION
  //
  // IMPORTANT:
  // Never convert NEUTRAL into SHORT.
  // Prefer the existing Overall NIFTY bias. If that is neutral,
  // use the directional Four-Leg confirmation as a fallback.
  // ==========================================================

  const sniperDirection:
    | "LONG"
    | "SHORT"
    | null =
    overall.bias === "BULLISH"
      ? "LONG"
      : overall.bias === "BEARISH"
        ? "SHORT"
        : fourLeg.direction === "BULLISH"
          ? "LONG"
          : fourLeg.direction === "BEARISH"
            ? "SHORT"
            : null;

  // ==========================================================
  // STEP 38.3 — ATM OI + PRICE CONFIRMATION
  // ==========================================================

  const atmOiAgreement =
    sniperDirection !== null &&
      atmStrike !== null
      ? inferAtmOiAgreement(
        rows,
        atmStrike,
        sniperDirection
      )
      : {
        confirmed: false,
        signal: null,
        reason:
          "No valid directional bias is available for ATM OI confirmation.",
      };

  // ==========================================================
  // STEP 38.4 — MARKET REGIME NORMALISATION
  //
  // priceActionEngine exposes TRENDING/SIDEWAYS/WARMING_UP.
  // Sniper Agreement requires directional regime values.
  // ==========================================================

  const sniperMarketRegime =
    priceAction.marketRegime === "TRENDING"
      ? sniperDirection === "LONG"
        ? "TRENDING_UP" as const
        : sniperDirection === "SHORT"
          ? "TRENDING_DOWN" as const
          : "UNKNOWN" as const
      : priceAction.breakout
        ? sniperDirection === "LONG"
          ? "BREAKOUT_UP" as const
          : sniperDirection === "SHORT"
            ? "BREAKOUT_DOWN" as const
            : "UNKNOWN" as const
        : priceAction.breakdown
          ? sniperDirection === "SHORT"
            ? "BREAKOUT_DOWN" as const
            : sniperDirection === "LONG"
              ? "BREAKOUT_UP" as const
              : "UNKNOWN" as const
          : priceAction.marketRegime === "SIDEWAYS"
            ? "SIDEWAYS" as const
            : "UNKNOWN" as const;

  // ==========================================================
  // STEP 38.5 — LIVE RELATIVE VOLUME & 3M IMPULSE DATA
  //
  // Extract authoritative RVOL from backend marketSignal and
  // live 3M impulse from backend or price action engine.
  // ==========================================================

  const liveRvolRatio =
    typeof marketSignal?.relativeVolume?.ratio === "number" &&
    Number.isFinite(marketSignal.relativeVolume.ratio)
      ? marketSignal.relativeVolume.ratio
      : null;

  const liveRvolLevel =
    marketSignal?.relativeVolume?.level ?? null;

  const liveImpulse3m = {
    direction: (marketSignal?.impulse3m?.direction ?? priceAction.threeMinDirection ?? "NEUTRAL") as "BULLISH" | "BEARISH" | "NEUTRAL",
    change: marketSignal?.impulse3m?.change ?? priceAction.threeMinChange ?? null,
    percent: marketSignal?.impulse3m?.percent ?? priceAction.threeMinPercent ?? null,
    strength: marketSignal?.impulse3m?.strength ?? (priceAction.threeMinDirection !== "NEUTRAL" ? "NORMAL" : "NONE"),
    isReady: marketSignal?.impulse3m?.isReady ?? (priceHistory.length >= 4),
  };

  const sniperCoreRows =
    atmStrike !== null
      ? rows.filter(
        (row) =>
          (row.strike === atmStrike ||
            row.strike === atmStrike - 100) &&
          (row.optionType === "CE" ||
            row.optionType === "PE")
      )
      : [];

  const sniperVolumeConfirmed =
    (liveRvolRatio !== null && liveRvolRatio >= 1.05) ||
    (sniperCoreRows.length === 4 &&
      sniperCoreRows.every(
        (row) =>
          typeof row.volume === "number" &&
          Number.isFinite(row.volume) &&
          row.volume > 0
      ));

  const sniperLiquidity =
    sniperCoreRows.length === 0
      ? {
        state: "NOT_READY" as const,
        score: 0,
        reason:
          "Four core option rows are not available.",
      }
      : sniperVolumeConfirmed
        ? {
          state: "HIGH" as const,
          score: 100,
          reason:
            liveRvolRatio !== null
              ? `Relative volume participation is verified (${liveRvolRatio.toFixed(2)}x RVOL${liveRvolLevel ? ` — ${liveRvolLevel}` : ""}).`
              : "All four core option contracts have live volume; participation proxy is HIGH.",
        }
        : sniperCoreRows.length >= 2
          ? {
            state: "MEDIUM" as const,
            score: 60,
            reason:
              "Core option data is available but full volume participation is not confirmed.",
          }
          : {
            state: "LOW" as const,
            score: 30,
            reason:
              "Insufficient live option volume participation.",
          };

  // ==========================================================
  // STEP 38.6 — SNIPER AGREEMENT ENGINE
  // ==========================================================

  let sniperAgreement:
    | SniperAgreementResult
    | null = null;

  if (
    sniperDirection !== null
  ) {
    sniperAgreement =
      calculateSniperAgreement({
        direction:
          sniperDirection,

        marketRegime:
          sniperMarketRegime,

        structure15m:
          priceAction.fifteenMinDirection,

        momentum5m:
          priceAction.fiveMinDirection,

        impulse3m:
          liveImpulse3m,

        oiSignal:
          atmOiAgreement.signal,

        oiPriceConfirmed:
          atmOiAgreement.confirmed,

        oiPriceReason:
          atmOiAgreement.reason,

        volumeRatio:
          liveRvolRatio,

        rvolLevel:
          liveRvolLevel,

        volumeConfirmed:
          sniperVolumeConfirmed,

        atmVwapBias:
          atmVwapConfirmation.bias,

        atmVwapConfirmed:
          atmVwapConfirmation.status ===
          "CONFIRMED",

        fourLegBias:
          fourLeg.direction,

        fourLegStable:
          fourLegStability.isStable,

        fourLegConfirmed:
          fourLeg.availableLegs ===
          fourLeg.requiredLegs &&
          (
            fourLeg.direction ===
            "BULLISH" ||
            fourLeg.direction ===
            "BEARISH"
          ),

        breakoutRetest:
          priceAction.breakoutRetest?.direction === "BULLISH"
            ? "BULLISH"
            : priceAction.breakoutRetest?.direction === "BEARISH"
              ? "BEARISH"
              : priceAction.breakout
                ? "BULLISH"
                : priceAction.breakdown
                  ? "BEARISH"
                  : "NONE",

        breakoutRetestConfirmed:
          priceAction.breakoutRetest
            ? priceAction.breakoutRetest.retestConfirmed || priceAction.breakoutRetest.resumptionConfirmed
            : undefined,

        liquidity:
          sniperLiquidity,

        dataReady:
          sniperDataReady,

        dangerousMarket:
          false,

        reversalCooldown:
          priceAction.cooldownRemainingSeconds >
          0,

        existingEngineVeto:
          false,
      });
  }

  console.log(
    "========== STEP 38.6 — SNIPER AGREEMENT =========="
  );
  console.log(
    "DATA READY:",
    sniperDataReady
  );
  console.log(
    "DIRECTION:",
    sniperDirection
  );
  console.log(
    "STATE:",
    sniperAgreement?.state ??
    "DATA_NOT_READY"
  );
  console.log(
    "SCORE:",
    sniperAgreement?.score ??
    0
  );
  console.log(
    "AGREEMENT:",
    sniperAgreement
      ? `${sniperAgreement.agreementCount}/${sniperAgreement.legs.length}`
      : "0/8"
  );
  console.log(
    "LIQUIDITY:",
    sniperAgreement?.liquidity ??
    sniperLiquidity
  );
  console.log(
    "SUMMARY:",
    sniperAgreement?.summary ??
    "Waiting for a valid directional setup."
  );
  console.log(
    "LEGS:",
    sniperAgreement?.legs ??
    []
  );
  console.log(
    "=================================================="
  );

  // ==========================================================
  // STEP 43.2 — SIGNAL PERSISTENCE & HYSTERESIS EVALUATION
  // ==========================================================

  const rawDirection = sniperAgreement?.direction ?? null;
  const hasHardInvalidation =
    !dataFreshness.isActionable ||
    !sniperDataReady ||
    (marketSession !== null && marketSession.session === "CLOSED") ||
    priceAction.cooldownRemainingSeconds > 0 ||
    (priceAction.breakoutRetest?.state === "NO_BREAKOUT" && priceAction.breakoutRetest.reason.includes("invalidated"));

  const updatedPersistence = updateSignalPersistence({
    incomingDirection: rawDirection,
    timestamp: currentEvalTime,
    currentState: signalPersistenceRef.current,
    hasHardInvalidation,
    invalidationReason: hasHardInvalidation ? "Safety-critical invalidation active" : undefined,
  });
  signalPersistenceRef.current = updatedPersistence;

  // ==========================================================
  // STEP 38.6 — SNIPER QUALITY ENGINE
  //
  // Quality receives the SAME upstream confirmations used by
  // the Agreement Engine. It does not create a new signal.
  // ==========================================================

  let sniperQuality:
    | SniperQualityResult
    | null = null;

  let sniperTrigger:
    | SniperTriggerResult
    | null = null;

  if (
    sniperAgreement !== null &&
    sniperDirection !== null
  ) {
    const sniperQualityInput: SniperQualityInput = {
      direction:
        sniperDirection,

      agreementState:
        sniperAgreement.state,

      agreementCount:
        sniperAgreement.agreementCount,

      marketRegime:
        sniperMarketRegime,

      structure15m:
        priceAction.fifteenMinDirection,

      momentum5m:
        priceAction.fiveMinDirection,

      impulse3m:
        liveImpulse3m,

      oiSignal:
        atmOiAgreement.signal,

      oiPriceConfirmed:
        atmOiAgreement.confirmed,

      oiPriceReason:
        atmOiAgreement.reason,

      volumeRatio:
        liveRvolRatio,

      rvolLevel:
        liveRvolLevel,

      volumeConfirmed:
        sniperVolumeConfirmed,

      atmVwapBias:
        atmVwapConfirmation.bias,

      atmVwapConfirmed:
        atmVwapConfirmation.status ===
        "CONFIRMED",

      fourLegBias:
        fourLeg.direction,

      fourLegStable:
        fourLegStability.isStable,

      fourLegConfirmed:
        fourLeg.availableLegs ===
        fourLeg.requiredLegs &&
        (
          fourLeg.direction ===
          "BULLISH" ||
          fourLeg.direction ===
          "BEARISH"
        ),

      breakoutRetest:
        priceAction.breakoutRetest?.direction === "BULLISH"
          ? "BULLISH"
          : priceAction.breakoutRetest?.direction === "BEARISH"
            ? "BEARISH"
            : priceAction.breakout
              ? "BULLISH"
              : priceAction.breakdown
                ? "BEARISH"
                : "NONE",

      breakoutRetestConfirmed:
        priceAction.breakoutRetest
          ? priceAction.breakoutRetest.retestConfirmed || priceAction.breakoutRetest.resumptionConfirmed
          : undefined,

      liquidity:
        sniperLiquidity,

      dataReady:
        sniperDataReady,

      dangerousMarket:
        false,

      reversalCooldown:
        priceAction.cooldownRemainingSeconds >
        0,
    };

    sniperQuality =
      calculateSniperQuality(
        sniperQualityInput
      );

    // ========================================================
    // STEP 38.7 — SNIPER TRIGGER ENGINE
    //
    // Trigger uses the same quality input and only treats an
    // actual PriceAction breakout/breakdown as trigger-confirmed.
    // Retest and resumption states are derived deterministically.
    // ========================================================

    const triggerPrice =
      sniperDirection === "LONG"
        ? (priceAction.breakoutRetest?.breakoutLevel ?? priceAction.recentHigh)
        : (priceAction.breakoutRetest?.breakoutLevel ?? priceAction.recentLow);

    const triggerConfirmed =
      sniperDirection === "LONG"
        ? priceAction.breakout
        : priceAction.breakdown;

    const chaseRisk =
      spotPrice !== null &&
        triggerPrice !== null
        ? sniperDirection === "LONG"
          ? spotPrice >
          triggerPrice * 1.0025
          : spotPrice <
          triggerPrice * 0.9975
        : false;

    // Use a typed local object so the exact quality input passed
    // to the Trigger Engine remains visible and auditable.
    sniperTrigger =
      calculateSniperTrigger({
        direction:
          sniperDirection,

        quality:
          sniperQualityInput,

        currentPrice:
          spotPrice,

        triggerPrice,

        retestLow:
          priceAction.breakoutRetest?.retestLow ?? null,

        retestHigh:
          priceAction.breakoutRetest?.retestHigh ?? null,

        extensionATR:
          typeof priceAction.atr === "number" &&
          Number.isFinite(priceAction.atr) &&
          priceAction.atr > 0 &&
          typeof spotPrice === "number" &&
          typeof triggerPrice === "number"
            ? Math.abs(spotPrice - triggerPrice) / priceAction.atr
            : null,

        atr:
          priceAction.atr ?? null,

        invalidationPrice:
          null,

        triggerConfirmed,

        retestConfirmed:
          priceAction.breakoutRetest
            ? priceAction.breakoutRetest.retestConfirmed || priceAction.breakoutRetest.resumptionConfirmed
            : false,

        chaseRisk,
      });
  }

  console.log("========== SNIPER AGREEMENT DIAGNOSTIC ==========");

  if (sniperAgreement) {
    console.log("STATE:", sniperAgreement.state);
    console.log("SCORE:", sniperAgreement.score);
    console.log(
      "AGREEMENT:",
      `${sniperAgreement.agreementCount}/${sniperAgreement.legs.length}`
    );
    console.log(
      "REQUIRED:",
      sniperAgreement.requiredAgreement
    );

    console.log("---- LEGS ----");

    sniperAgreement.legs.forEach((leg) => {
      console.log(
        leg.key,
        "|",
        leg.label,
        "|",
        leg.status,
        "|",
        leg.direction,
        "|",
        `${leg.points}/${leg.maxPoints}`,
        "|",
        leg.reason
      );
    });

    console.log("---- REASONS ----");

    sniperAgreement.reasons.forEach((reason) => {
      console.log(reason);
    });

    console.log("---- VETOES ----");

    console.log(
      sniperAgreement.hardVetoes
    );
  } else {
    console.log("SNIPER AGREEMENT: null");
  }

  console.log(
    "===============================================");

  console.log(
    "========== STEP 38.6 — SNIPER QUALITY =========="
  );
  console.log(
    "STATE:",
    sniperQuality?.state ??
    "DATA_NOT_READY"
  );
  console.log(
    "DIRECTION:",
    sniperQuality?.direction ??
    null
  );
  console.log(
    "SCORE:",
    sniperQuality?.score ??
    0
  );
  console.log(
    "TRIGGER READY:",
    sniperQuality?.triggerReady ??
    false
  );
  console.log(
    "REASON:",
    sniperQuality?.reason ??
    "Quality engine is waiting for Agreement."
  );
  console.log(
    "FACTORS:",
    sniperQuality?.factors ??
    []
  );
  console.log(
    "================================================"
  );

  console.log(
    "========== STEP 38.7 — SNIPER TRIGGER =========="
  );
  console.log(
    "STATE:",
    sniperTrigger?.state ??
    "DATA_NOT_READY"
  );
  console.log(
    "TYPE:",
    sniperTrigger?.triggerType ??
    "NONE"
  );
  console.log(
    "ENTRY:",
    sniperTrigger?.entryPrice ??
    null
  );
  console.log(
    "STOP:",
    sniperTrigger?.stopLoss ??
    null
  );
  console.log(
    "TARGET 1:",
    sniperTrigger?.target1 ??
    null
  );
  console.log(
    "TARGET 2:",
    sniperTrigger?.target2 ??
    null
  );
  console.log(
    "RR1:",
    sniperTrigger?.riskReward1 ??
    0
  );
  console.log(
    "RR2:",
    sniperTrigger?.riskReward2 ??
    0
  );
  console.log(
    "TRIGGER READY:",
    sniperTrigger?.triggerReady ??
    false
  );
  console.log(
    "REASON:",
    sniperTrigger?.reason ??
    "Trigger engine is waiting for a qualified setup."
  );
  console.log(
    "================================================"
  );

  // ==========================================================
  // STEP 38.8 — EXISTING SNIPER ENTRY DIAGNOSTIC
  //
  // Preserved intentionally. This legacy/diagnostic engine is
  // NOT used to override the new Agreement → Quality → Trigger
  // → Decision pipeline.
  // ==========================================================

  const latestSpotSample =
    priceHistory[priceHistory.length - 1];

  const sniperEntry =
    calculateSniperEntry({
      overallBias:
        overall.bias,
      confidence:
        overall.confidence,
      marketState:
        overall.marketState,
      priceAction,
      signalQuality,
      fourLegConfirmation:
        fourLeg,
      fourLegTransition,
      marketSession,
      entryStateMemory:
        sniperEntryMemoryRef.current,
      timestamp:
        latestSpotSample?.timestamp ?? lastUpdate,
      currentPrice:
        spotPrice,
      rows,
      atmStrike,
    });

  console.log("========== SNIPER ENTRY DIAGNOSTIC ==========");
  console.log("ENTRY STATE:", sniperEntry.entryState);
  console.log("ACTION:", sniperEntry.action);
  console.log("DIRECTION:", sniperEntry.direction);
  console.log("TRIGGER:", sniperEntry.trigger);
  console.log("QUALIFICATION:", sniperEntry.entryQualification);
  console.log("REASON:", sniperEntry.reason);
  console.log("IS DUPLICATE:", sniperEntry.isDuplicateTrigger);
  console.log("==============================================");

  // ==========================================================
  // STEP 47D — 5M SWING STRUCTURE ENGINE
  // ==========================================================

  const sniperSwingStructure =
    sniperDirection !== null
      ? calculateSwingStructure({
          history: priceHistory,
          currentPrice: spotPrice,
          direction: sniperDirection,
          entryPrice: sniperTrigger?.entryPrice ?? spotPrice,
          atr: priceAction.atr ?? null,
          marketRegime: priceAction.marketRegime,
          breakoutRetest: priceAction.breakoutRetest,
          evaluationTime: latestSpotSample?.timestamp ?? lastUpdate,
          timeframeAlignment: priceAction.timeframeAlignment,
        })
      : null;

  // ==========================================================
  // STEP 44 & 47D-B — SNIPER EXECUTION & STRUCTURAL PLAN
  // ==========================================================

  const sniperExecutionPlan =
    sniperDirection !== null
      ? calculateExecutionPlan({
          direction: sniperDirection,
          currentPrice: spotPrice,
          atr: priceAction.atr ?? null,
          breakoutRetest: priceAction.breakoutRetest,
          trigger: sniperTrigger,
          freshness: dataFreshness,
          hasHardInvalidation,
          swingStructure: sniperSwingStructure,
        })
      : null;

  // ==========================================================
  // STEP 47C — OPTION-BUYER EXECUTION PLAN (BUY CE / BUY PE)
  // ==========================================================

  const sniperOptionExecutionPlan =
    sniperDirection !== null
      ? calculateOptionExecutionPlan({
          direction: sniperDirection,
          spotPrice,
          atmStrike,
          rows,
          spotExecutionPlan: sniperExecutionPlan,
          freshness: dataFreshness,
          isTriggerReady: sniperTrigger?.triggerReady,
          hasHardInvalidation,
        })
      : null;

  // ==========================================================
  // STEP 39 — FINAL SNIPER DECISION
  // ==========================================================

  const sniperDecision =
    calculateSniperDecision({
      agreementState:
        sniperAgreement?.state ??
        (sniperDataReady
          ? "WATCH"
          : "DATA_NOT_READY"),

      agreement:
        sniperAgreement,

      quality:
        sniperQuality,

      trigger:
        sniperTrigger,

      executionPlan:
        sniperExecutionPlan,

      optionExecutionPlan:
        sniperOptionExecutionPlan,

      dataReady:
        sniperDataReady,

      dangerousMarket:
        false,

      reversalCooldown:
        priceAction.cooldownRemainingSeconds >
        0,
    });

  console.log(
    "========== FINAL SNIPER DECISION =========="
  );
  console.log(
    "STATE:",
    sniperDecision.state
  );
  console.log(
    "DIRECTION:",
    sniperDecision.direction
  );
  console.log(
    "SCORE:",
    sniperDecision.score
  );
  console.log(
    "TRIGGER READY:",
    sniperDecision.triggerReady
  );
  console.log(
    "ENTRY:",
    sniperDecision.entryPrice
  );
  console.log(
    "STOP:",
    sniperDecision.stopLoss
  );
  console.log(
    "TARGET 1:",
    sniperDecision.target1
  );
  console.log(
    "TARGET 2:",
    sniperDecision.target2
  );
  console.log(
    "TRIGGER TYPE:",
    sniperDecision.triggerType
  );
  console.log(
    "REASON:",
    sniperDecision.reason
  );
  console.log(
    "FACTORS:",
    sniperDecision.factors
  );
  console.log(
    "===========================================");

  // Preserve the last confirmed direction so an opposite OI reading
  // cannot immediately flip price-action confirmation during chop.
  useEffect(() => {
    const latest =
      priceHistory[priceHistory.length - 1];

    if (!latest) {
      return;
    }

    priceActionConfirmationRef.current =
      getNextPriceActionConfirmationState(
        priceAction,
        priceActionConfirmationRef.current,
        latest.timestamp
      );

    sniperEntryMemoryRef.current =
      getNextSniperEntryState(
        sniperEntry,
        sniperEntryMemoryRef.current,
        latest.timestamp,
        latest.price
      );
  }, [priceAction, sniperEntry, priceHistory]);
  // Preserve the last confirmed direction so an opposite OI reading
  // cannot immediately flip price-action confirmation during chop.
  useEffect(() => {
    const latest =
      priceHistory[priceHistory.length - 1];

    if (!latest) {
      return;
    }

    priceActionConfirmationRef.current =
      getNextPriceActionConfirmationState(
        priceAction,
        priceActionConfirmationRef.current,
        latest.timestamp
      );

    sniperEntryMemoryRef.current =
      getNextSniperEntryState(
        sniperEntry,
        sniperEntryMemoryRef.current,
        latest.timestamp,
        latest.price
      );
  }, [priceAction, sniperEntry, priceHistory]);


  // ==========================================================
  // SPOT DISPLAY CONFIGURATION
  // ==========================================================

  const spotDirectionColor =
    spotDirection === "UP"
      ? "#75b798"
      : spotDirection === "DOWN"
        ? "#ea868f"
        : "#adb5bd";


  const spotDirectionSymbol =
    spotDirection === "UP"
      ? "▲"
      : spotDirection === "DOWN"
        ? "▼"
        : "●";


  // ==========================================================
  // PRICE ACTION DISPLAY CONFIGURATION
  // ==========================================================

  const priceActionColor =
    priceAction.status ===
      "CONFIRMED"
      ? priceAction.bias ===
        "BULLISH"
        ? "#75b798"
        : "#ea868f"
      : "#f0ad4e";


  const priceActionSymbol =
    priceAction.status ===
      "CONFIRMED"
      ? priceAction.bias ===
        "BULLISH"
        ? "▲"
        : "▼"
      : "●";


  // ==========================================================
  // MARKET SESSION DISPLAY CONFIGURATION
  // ==========================================================

  const marketSessionColor =
    marketSession
      ? MARKET_SESSION_COLORS[
      marketSession.session
      ] ?? "#adb5bd"
      : "#f0ad4e";


  const marketSessionSymbol =
    marketSession?.session ===
      "LIVE"
      ? "🟢"
      : marketSession?.session ===
        "CLOSED"
        ? "🔴"
        : marketSession?.session ===
          "PRE_OPEN"
          ? "🟡"
          : marketSession?.session ===
            "POST_MARKET"
            ? "🔵"
            : "●";


  //  const sniperDirection =
  // overall.bias === "BULLISH"
  //   ? "LONG"
  //   : overall.bias === "BEARISH"
  //     ? "SHORT"
  //     : null;

  // const sniperDataReady =
  // sniperDirection !== null &&
  // spotPrice !== null &&
  // rows.length > 0;



  // ==========================================================
  // RENDER
  // ==========================================================

  return (

    <div
      style={{
        minHeight: "100vh",
        backgroundColor:
          "#121417",
        fontFamily:
          "system-ui, sans-serif",
        padding: 24,
        boxSizing:
          "border-box",
      }}
    >
      {/* =====================================================
          HEADER
      ===================================================== */}

      <header
        style={{
          display: "flex",
          alignItems: "center",
          gap: 16,
          marginBottom: 16,
          flexWrap: "wrap",
        }}
      >

        <h1
          style={{
            color: "#e9ecef",
            fontSize: 20,
            margin: 0,
          }}
        >
          NIFTY Options — Live OI
        </h1>


        {/* ==================================================
            MARKET SESSION
        ================================================== */}

        <span
          title={
            marketSession?.description ??
            "Checking market session..."
          }
          style={{
            display:
              "inline-flex",
            alignItems:
              "center",
            gap: 6,
            fontSize: 13,
            fontWeight: 600,
            color:
              marketSessionColor,
          }}
        >

          <span>
            {marketSessionSymbol}
          </span>

          {marketSession?.label ??
            "CHECKING MARKET"}

        </span>


        {/* ==================================================
            FEED / WEBSOCKET STATUS

            This is NOT the market status.
        ================================================== */}

        <span
          title="WebSocket feed connection status"
          style={{
            display:
              "inline-flex",
            alignItems:
              "center",
            gap: 6,
            fontSize: 12,
            color: "#adb5bd",
          }}
        >

          <span
            style={{
              width: 8,
              height: 8,
              borderRadius:
                "50%",
              backgroundColor:
                STATUS_COLORS[
                status
                ] ??
                "#868e96",
              display:
                "inline-block",
            }}
          />

          Feed: {status}

        </span>


        {/* ==================================================
            ATM
        ================================================== */}

        {atmStrike !== null && (

          <span
            style={{
              fontSize: 13,
              color:
                "#adb5bd",
            }}
          >
            ATM: {atmStrike}
          </span>

        )}


        {/* ==================================================
            NIFTY SPOT
        ================================================== */}

        {spotPrice !== null && (

          <span
            style={{
              display:
                "inline-flex",
              alignItems:
                "center",
              gap: 8,
              fontSize: 14,
              fontWeight: 700,
              color:
                "#e9ecef",
            }}
          >

            NIFTY:{" "}

            <strong>
              {spotPrice.toFixed(
                2
              )}
            </strong>


            {spotChange !==
              null && (

                <span
                  style={{
                    color:
                      spotDirectionColor,
                    fontWeight: 700,
                  }}
                >

                  {spotChange > 0
                    ? "+"
                    : ""}

                  {spotChange.toFixed(
                    2
                  )}

                </span>

              )}


            <span
              style={{
                color:
                  spotDirectionColor,
                fontWeight: 700,
              }}
            >

              {spotDirectionSymbol}{" "}
              {spotDirection}

            </span>

          </span>

        )}


        {/* ==================================================
            LAST UPDATE
        ================================================== */}

        {lastUpdate !==
          null && (

            <span
              style={{
                fontSize: 13,
                color:
                  "#868e96",
              }}
            >

              Updated{" "}

              {new Date(
                lastUpdate * 1000
              ).toLocaleTimeString()}

            </span>

          )}

      </header>


      {/* =====================================================
          MARKET SESSION DESCRIPTION
      ===================================================== */}

      {marketSession && (

        <div
          style={{
            marginBottom: 16,
            padding:
              "10px 14px",
            borderRadius: 8,
            border:
              "1px solid #343a40",
            backgroundColor:
              "#17191c",
            color:
              "#adb5bd",
            fontSize: 12,
          }}
        >

          <strong
            style={{
              color:
                marketSessionColor,
            }}
          >
            {marketSession.label}
          </strong>

          {" — "}

          {marketSession.description}

          {marketSession.isClosed && (
            <div
              style={{
                marginTop: 6,
                fontSize: 12,
                color: "#adb5bd",
              }}
            >
              Latest available market snapshot is shown.
              Live OI signal generation is paused.
            </div>
          )}

        </div>

      )}

      {/* =====================================================
          STEP 39 & 40 — SNIPER DECISION & VOLATILITY PANEL
      ===================================================== */}

      <SniperDecisionPanel
        decision={sniperDecision}
        priceAction={priceAction}
        dataFreshness={dataFreshness}
        signalPersistence={updatedPersistence}
        executionPlan={sniperExecutionPlan}
        optionPlan={sniperOptionExecutionPlan}
      />

      {/* =====================================================
          PRICE ACTION CONFIRMATION
      ===================================================== */}

      <div
        style={{
          marginBottom: 16,
          padding: 16,
          borderRadius: 10,
          border:
            "1px solid #343a40",
          backgroundColor:
            "#17191c",
        }}
      >

        <div
          style={{
            display:
              "flex",
            justifyContent:
              "space-between",
            alignItems:
              "center",
            gap: 20,
            flexWrap:
              "wrap",
          }}
        >

          <div>

            <div
              style={{
                fontSize: 12,
                color:
                  "#868e96",
                marginBottom: 5,
              }}
            >
              PRICE ACTION
            </div>


            <div
              style={{
                color:
                  priceActionColor,
                fontSize: 18,
                fontWeight: 700,
              }}
            >

              {priceActionSymbol}{" "}
              {priceAction.status}

            </div>

          </div>


          <div
            style={{
              fontSize: 13,
              color:
                "#adb5bd",
              maxWidth: 700,
            }}
          >
            {priceAction.reason}
          </div>

        </div>


        <div
          style={{
            marginTop: 14,
            paddingTop: 12,
            borderTop:
              "1px solid #343a40",
            display:
              "flex",
            gap: 24,
            flexWrap:
              "wrap",
            fontSize: 13,
          }}
        >

          {/* 1M */}
          <span
            style={{
              color: "#adb5bd",
            }}
          >
            1M:{" "}
            <span
              style={{
                color:
                  priceAction.oneMinDirection === "BULLISH"
                    ? "#75b798"
                    : priceAction.oneMinDirection === "BEARISH"
                      ? "#ea868f"
                      : "#adb5bd",
                fontWeight: 600,
                marginRight: 4,
              }}
            >
              {priceAction.oneMinDirection}
            </span>
            (
            <strong
              style={{
                color:
                  priceAction.oneMinChange !== null
                    ? priceAction.oneMinChange > 0
                      ? "#75b798"
                      : priceAction.oneMinChange < 0
                        ? "#ea868f"
                        : "#e9ecef"
                    : "#868e96",
              }}
            >
              {priceAction.oneMinChange !== null
                ? `${priceAction.oneMinChange > 0 ? "+" : ""
                }${priceAction.oneMinChange.toFixed(2)}`
                : "--"}
            </strong>
            )
          </span>

          {/* 5M */}
          <span
            style={{
              color: "#adb5bd",
            }}
          >
            5M:{" "}
            <span
              style={{
                color:
                  priceAction.fiveMinDirection === "BULLISH"
                    ? "#75b798"
                    : priceAction.fiveMinDirection === "BEARISH"
                      ? "#ea868f"
                      : "#adb5bd",
                fontWeight: 600,
                marginRight: 4,
              }}
            >
              {priceAction.fiveMinDirection}
            </span>
            (
            <strong
              style={{
                color:
                  priceAction.fiveMinChange !== null
                    ? priceAction.fiveMinChange > 0
                      ? "#75b798"
                      : priceAction.fiveMinChange < 0
                        ? "#ea868f"
                        : "#e9ecef"
                    : "#868e96",
              }}
            >
              {priceAction.fiveMinChange !== null
                ? `${priceAction.fiveMinChange > 0 ? "+" : ""
                }${priceAction.fiveMinChange.toFixed(2)}`
                : "--"}
            </strong>
            )
          </span>

          {/* 15M Direction */}
          <span
            style={{
              color: "#adb5bd",
            }}
          >
            15M:{" "}
            <span
              style={{
                color:
                  priceAction.fifteenMinDirection === "BULLISH"
                    ? "#75b798"
                    : priceAction.fifteenMinDirection === "BEARISH"
                      ? "#ea868f"
                      : "#adb5bd",
                fontWeight: 600,
                marginRight: 4,
              }}
            >
              {priceAction.fifteenMinDirection}
            </span>
            (
            <strong
              style={{
                color:
                  priceAction.fifteenMinChange !== null
                    ? priceAction.fifteenMinChange > 0
                      ? "#75b798"
                      : priceAction.fifteenMinChange < 0
                        ? "#ea868f"
                        : "#adb5bd"
                    : "#adb5bd",
              }}
            >
              {priceAction.fifteenMinChange !== null
                ? `${priceAction.fifteenMinChange > 0 ? "+" : ""
                }${priceAction.fifteenMinChange.toFixed(2)}`
                : "--"}
            </strong>
            )
          </span>

          {/* Timeframe Alignment */}
          <span
            style={{
              color: "#adb5bd",
            }}
          >
            Alignment:{" "}
            <strong
              style={{
                color:
                  priceAction.timeframeAlignment === "STRONG_BULLISH"
                    ? "#2ecc71"
                    : priceAction.timeframeAlignment === "BULLISH"
                      ? "#75b798"
                      : priceAction.timeframeAlignment === "STRONG_BEARISH"
                        ? "#e74c3c"
                        : priceAction.timeframeAlignment === "BEARISH"
                          ? "#ea868f"
                          : priceAction.timeframeAlignment === "TIMEFRAME_CONFLICT"
                            ? "#f0ad4e"
                            : "#adb5bd",
                fontWeight: 700,
              }}
            >
              {priceAction.timeframeAlignment}
            </strong>
          </span>

          {/* 15M Percentage */}
          <span style={{ color: "#adb5bd" }}>
            15M %:{" "}
            <strong style={{ color: "#e9ecef" }}>
              {priceAction.fifteenMinPercent !== null
                ? `${priceAction.fifteenMinPercent > 0 ? "+" : ""
                }${priceAction.fifteenMinPercent.toFixed(3)}%`
                : "--"}
            </strong>
          </span>

          {/* Market Regime */}
          <span
            style={{
              color:
                priceAction.marketRegime === "TRENDING"
                  ? "#75b798"
                  : priceAction.marketRegime === "SIDEWAYS"
                    ? "#f0ad4e"
                    : "#adb5bd",
              fontWeight: 600,
            }}
          >
            Regime:{" "}
            {priceAction.marketRegime}
          </span>

          {/* 15M Range */}
          <span style={{ color: "#adb5bd" }}>
            15M Range:{" "}
            <strong style={{ color: "#e9ecef" }}>
              {priceAction.rangeSize !== null
                ? `${priceAction.rangeSize.toFixed(2)} pts`
                : "--"}
            </strong>
          </span>

          {/* Reversal Cooldown */}
          <span style={{ color: "#adb5bd" }}>
            Cooldown:{" "}
            <strong style={{ color: "#e9ecef" }}>
              {priceAction.cooldownRemainingSeconds > 0
                ? `${Math.ceil(
                  priceAction.cooldownRemainingSeconds / 60
                )} min`
                : "READY"}
            </strong>
          </span>

          {/* Spot ATR & Volatility */}
          <span style={{ color: "#adb5bd" }}>
            Spot ATR (14M):{" "}
            <strong style={{ color: priceAction.atr ? "#74c0fc" : "#868e96" }}>
              {priceAction.atr ? `${priceAction.atr.toFixed(2)} pts` : "UNAVAILABLE"}
            </strong>
            {" "}
            <span
              style={{
                fontSize: 11,
                padding: "2px 6px",
                borderRadius: 4,
                backgroundColor:
                  priceAction.volatilityState === "HIGH"
                    ? "#3b1212"
                    : priceAction.volatilityState === "NORMAL"
                      ? "#123b20"
                      : priceAction.volatilityState === "LOW"
                        ? "#102a45"
                        : "#2b2f33",
                color:
                  priceAction.volatilityState === "HIGH"
                    ? "#ff8787"
                    : priceAction.volatilityState === "NORMAL"
                      ? "#69db7c"
                      : priceAction.volatilityState === "LOW"
                        ? "#74c0fc"
                        : "#868e96",
                fontWeight: 700,
              }}
            >
              {priceAction.volatilityState ?? "UNAVAILABLE"}
            </span>
          </span>
          {/* Recent High */}

          <span
            style={{
              color:
                "#adb5bd",
            }}
          >

            Recent High:{" "}

            <strong
              style={{
                color:
                  "#e9ecef",
              }}
            >

              {priceAction.recentHigh !==
                null
                ? priceAction.recentHigh.toFixed(
                  2
                )
                : "--"}

            </strong>

          </span>


          {/* Recent Low */}

          <span
            style={{
              color:
                "#adb5bd",
            }}
          >

            Recent Low:{" "}

            <strong
              style={{
                color:
                  "#e9ecef",
              }}
            >

              {priceAction.recentLow !==
                null
                ? priceAction.recentLow.toFixed(
                  2
                )
                : "--"}

            </strong>

          </span>


          {/* Breakout */}

          <span
            style={{
              color:
                priceAction.breakout
                  ? "#75b798"
                  : "#868e96",
              fontWeight: 600,
            }}
          >

            Breakout:{" "}

            {priceAction.breakout
              ? "YES"
              : "NO"}

          </span>


          {/* Breakdown */}

          <span
            style={{
              color:
                priceAction.breakdown
                  ? "#ea868f"
                  : "#868e96",
              fontWeight: 600,
            }}
          >

            Breakdown:{" "}

            {priceAction.breakdown
              ? "YES"
              : "NO"}

          </span>


          {/* Samples */}

          <span
            style={{
              color:
                "#adb5bd",
            }}
          >

            Samples:{" "}

            <strong
              style={{
                color:
                  "#e9ecef",
              }}
            >
              {priceHistory.length}
            </strong>

          </span>

        </div>

      </div>


      {/* =====================================================
          AUTHORITATIVE NIFTY MARKET SIGNAL DIAGNOSTICS
      ===================================================== */}

      <MarketSignalDiagnostic
        marketSignal={marketSignal}
        spotPrice={spotPrice}
        previousSpotPrice={previousSpotPrice}
      />

      <LiveSignalMonitor
        spotPrice={spotPrice}
        previousSpotPrice={previousSpotPrice}
        marketSignal={marketSignal}
        priceHistory={priceHistory}
        rows={rows}
        websocketConnected={status === "open"}
        lastMarketTimestamp={lastUpdate}
        backendTimestamp={lastUpdate}
      />

      {/* 
      =====================================================
          OVERALL NIFTY BIAS
      ===================================================== */}

      <OverallNiftyBias
        rows={rows}
        atmStrike={atmStrike}
      />


      {/* =====================================================
          DATA READINESS
      ===================================================== */}

      <DataReadiness />


      {/* =====================================================
          STEP 37 — SIGNAL QUALITY & SNIPER QUALIFICATION
      ===================================================== */}

      <div
        style={{
          marginBottom: 16,
          padding: 16,
          borderRadius: 10,
          border: "1px solid #343a40",
          backgroundColor: "#17191c",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 16,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <div>
              <div
                style={{
                  fontSize: 12,
                  color: "#868e96",
                  marginBottom: 4,
                  letterSpacing: "0.5px",
                }}
              >
                SIGNAL QUALITY & SNIPER QUALIFICATION
              </div>
              <div
                style={{
                  fontSize: 12,
                  color: "#75b798",
                  marginBottom: 8,
                }}
              >
                {snapshotLabel}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                {/* Grade Badge */}
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: "4px 12px",
                    borderRadius: 6,
                    fontSize: 18,
                    fontWeight: 800,
                    backgroundColor:
                      signalQuality.grade === "A+"
                        ? "rgba(0, 230, 118, 0.15)"
                        : signalQuality.grade === "A"
                          ? "rgba(46, 204, 113, 0.15)"
                          : signalQuality.grade === "B"
                            ? "rgba(117, 183, 152, 0.15)"
                            : signalQuality.grade === "C"
                              ? "rgba(240, 173, 78, 0.15)"
                              : "rgba(134, 142, 150, 0.15)",
                    color:
                      signalQuality.grade === "A+"
                        ? "#00e676"
                        : signalQuality.grade === "A"
                          ? "#2ecc71"
                          : signalQuality.grade === "B"
                            ? "#75b798"
                            : signalQuality.grade === "C"
                              ? "#f0ad4e"
                              : "#868e96",
                    border: `1px solid ${signalQuality.grade === "A+"
                      ? "#00e676"
                      : signalQuality.grade === "A"
                        ? "#2ecc71"
                        : signalQuality.grade === "B"
                          ? "#75b798"
                          : signalQuality.grade === "C"
                            ? "#f0ad4e"
                            : "#495057"
                      }`,
                  }}
                >
                  Grade {signalQuality.grade}
                </span>

                {/* Score */}
                <span
                  style={{
                    fontSize: 16,
                    fontWeight: 700,
                    color: "#e9ecef",
                  }}
                >
                  Score:{" "}
                  <strong
                    style={{
                      color:
                        signalQuality.score >= 80
                          ? "#2ecc71"
                          : signalQuality.score >= 65
                            ? "#75b798"
                            : signalQuality.score >= 50
                              ? "#f0ad4e"
                              : "#868e96",
                    }}
                  >
                    {signalQuality.score}
                  </strong>
                  /100
                </span>

                {/* Status Badge */}
                <span
                  style={{
                    padding: "3px 10px",
                    borderRadius: 4,
                    fontSize: 12,
                    fontWeight: 700,
                    backgroundColor:
                      signalQuality.status === "SNIPER_READY"
                        ? "rgba(0, 230, 118, 0.2)"
                        : signalQuality.status === "QUALIFIED"
                          ? "rgba(46, 204, 113, 0.2)"
                          : signalQuality.status === "MONITORING"
                            ? "rgba(240, 173, 78, 0.2)"
                            : "rgba(108, 117, 125, 0.2)",
                    color:
                      signalQuality.status === "SNIPER_READY"
                        ? "#00e676"
                        : signalQuality.status === "QUALIFIED"
                          ? "#2ecc71"
                          : signalQuality.status === "MONITORING"
                            ? "#f0ad4e"
                            : "#adb5bd",
                  }}
                >
                  {signalQuality.status.replace("_", " ")}
                </span>
              </div>
            </div>
          </div>

          <div
            style={{
              fontSize: 13,
              color: "#adb5bd",
              maxWidth: 620,
              lineHeight: 1.4,
            }}
          >
            {signalQuality.reason}
          </div>
        </div>

        {/* Breakdown Row */}
        <div
          style={{
            marginTop: 14,
            paddingTop: 12,
            borderTop: "1px solid #343a40",
            display: "flex",
            gap: 20,
            flexWrap: "wrap",
            fontSize: 12,
            color: "#868e96",
          }}
        >
          <span>
            Base: <strong style={{ color: "#e9ecef" }}>{signalQuality.scoreBreakdown.base} pts</strong>
          </span>
          <span>
            MTF Alignment:{" "}
            <strong
              style={{
                color: signalQuality.scoreBreakdown.timeframeAlignment > 0 ? "#75b798" : "#868e96",
              }}
            >
              +{signalQuality.scoreBreakdown.timeframeAlignment} pts
            </strong>
          </span>
          <span>
            OI Confidence:{" "}
            <strong
              style={{
                color: signalQuality.scoreBreakdown.oiConfidence > 0 ? "#75b798" : "#868e96",
              }}
            >
              +{signalQuality.scoreBreakdown.oiConfidence} pts
            </strong>
          </span>
          <span>
            Breakout:{" "}
            <strong
              style={{
                color: signalQuality.scoreBreakdown.breakout > 0 ? "#75b798" : "#868e96",
              }}
            >
              +{signalQuality.scoreBreakdown.breakout} pts
            </strong>
          </span>
          <span>
            4-Leg Core:{" "}
            <strong
              style={{
                color: signalQuality.scoreBreakdown.fourLeg > 0 ? "#75b798" : "#868e96",
              }}
            >
              +{signalQuality.scoreBreakdown.fourLeg} pts
            </strong>
          </span>
          {signalQuality.is1MPullback && (
            <span style={{ color: "#f0ad4e", fontWeight: 600 }}>
              ⚠️ 1M Pullback In Progress
            </span>
          )}
          <span
            style={{
              color: fourLegStability.isStable ? "#75b798" : "#adb5bd",
              fontWeight: fourLegStability.isStable ? 700 : 400,
            }}
            title={fourLegStability.reason}
          >
            Four-leg stability: {fourLegStability.isStable ? "STABLE" : "WATCH"}
            {" "}({fourLegStability.consecutiveSnapshots}/{fourLegStability.requiredSnapshots})
          </span>
          <span
            style={{
              color: atmVwapConfirmation.status === "CONFIRMED" ? "#75b798" : "#adb5bd",
              fontWeight: atmVwapConfirmation.status === "CONFIRMED" ? 700 : 400,
            }}
            title={atmVwapConfirmation.reason}
          >
            ATM 10M VWAP: {atmVwapConfirmation.status}
            {atmVwapConfirmation.bias !== "NEUTRAL" ? ` ${atmVwapConfirmation.bias}` : ""}
          </span>
        </div>
      </div>


      {/* =====================================================
          TRADE READINESS
      ===================================================== */}

      <TradeReadiness
        rows={rows}
        overallBias={
          overall.bias
        }
        marketState={
          overall.marketState
        }
        confidence={
          overall.confidence
        }
        atmStrike={
          atmStrike
        }
        priceAction={
          priceAction
        }
        snapshotLabel={snapshotLabel}
      />


      {/* =====================================================
          LIVE OPTION CHAIN
      ===================================================== */}

      <div
        style={{
          backgroundColor:
            "#1a1d21",
          borderRadius: 8,
          border:
            "1px solid #2b2f33",
          overflow:
            "hidden",
        }}
      >

        <OiTable
          rows={rows}
        />

      </div>


      {/* 
      =====================================================
          HISTORY
      ===================================================== */}

      

      <HistoryPanel history={priceHistory} />

    </div>
  );
}




