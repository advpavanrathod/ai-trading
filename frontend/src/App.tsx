import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useRef,
} from "react";

import "./styles/cockpit.css";
import type {
  DualVwapConfirmation,
  OiRow,
  RecommendedContract,
  StraddleMonitor,
  TradeJournalEntry,
  TradeJournalResponse,
} from "./types";
import LiveSignalMonitor from "./components/LiveSignalMonitor";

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
  MIN_RR,
  type SniperTriggerResult,
} from "./components/sniperTriggerEngine";

import {
  calculateSniperDecision,
  isEarlyMomentumSidewaysBypass,
} from "./components/sniperDecisionEngine";

import SniperDecisionPanel from "./components/SniperDecisionPanel";

import { useOiSocket } from "./hooks/useOiSocket";
import {
  resolveSniperDirection,
  SNIPER_DIRECTION_CONFIG,
} from "./components/sniperDirection";
import { getCriticalOptionTimestampSec } from "./components/optionFreshness";
import { calculateMaxPain } from "./components/maxPain";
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
import { ErrorBoundary } from "./components/ErrorBoundary";

import { API_BASE_URL } from "./config";

const DEBUG_DIAGNOSTICS =
  import.meta.env.VITE_DEBUG_LOGS === "true";

function debugLog(...args: unknown[]) {
  if (DEBUG_DIAGNOSTICS) {
    // eslint-disable-next-line no-console
    console.log(...args);
  }
}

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
  // MARKET SESSION STATE
  // ==========================================================

  const [
    marketSession,
    setMarketSession,
  ] = useState<MarketSessionInfo | null>(
    null
  );

  const isMarketClosedOrPost =
    Boolean(marketSession?.isClosed) ||
    marketSession?.session === "CLOSED" ||
    marketSession?.session === "POST_MARKET";
  const isPreOpen = marketSession?.session === "PRE_OPEN";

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
              `${API_BASE_URL}/api/session`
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
  // OI WEBSOCKET DATA
  // ==========================================================

  const {
    rows,
    atmStrike,
    marketSignal,
    dualVwapConfirmation,
    straddleMonitor,
    recommendedContract,
    spotPrice,
    prevClose,
    spotTimestamp,
    brokerLagActive,
    previousSpotPrice,
    priceHistory,
    lastUpdate,
    lastReceivedAtSec,
    snapshotSeq,
    status,
  } = useOiSocket(Boolean(marketSession?.isLive));

  // Note: engineEpoch render-time ref mutation removed for React StrictMode
  // and concurrent-rendering safety. Downstream engine memos now declare
  // explicit dependency arrays instead of relying on an impure epoch counter.
  useEffect(() => {
    debugLog(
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
      ? "Updated: waiting for live data"
      : `Updated: ${new Date(lastUpdate * 1000).toLocaleTimeString()}`;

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
  const lastPersistenceSnapshotSeqRef = useRef<number>(0);

  // ==========================================================
  // COCKPIT ERGONOMICS (FOCUS MODE & AUDIO CHIME)
  // ==========================================================

  const [focusMode, setFocusMode] = useState<boolean>(() => {
    try {
      const stored = window.localStorage.getItem("oi_focus_mode");
      if (stored === "false") return false;
      if (stored === "true") return true;
    } catch {
      // Ignore storage access errors
    }
    return true;
  });
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      const stored = window.localStorage.getItem("oi_sound_enabled");
      if (stored === "false") return false;
      if (stored === "true") return true;
    } catch {
      // Ignore storage access errors
    }
    return true;
  });
  const [journalOpen, setJournalOpen] = useState<boolean>(false);
  const [journalEntries, setJournalEntries] = useState<TradeJournalEntry[]>([]);
  const [journalLoading, setJournalLoading] = useState<boolean>(false);
  const [journalError, setJournalError] = useState<string | null>(null);
  const [clockSec, setClockSec] = useState<number>(() => Date.now() / 1000);

  const fetchTodayJournal = useCallback(async () => {
    setJournalLoading(true);
    setJournalError(null);
    try {
      const resp = await fetch(`${API_BASE_URL}/api/journal`);
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const data = (await resp.json()) as TradeJournalResponse;
      setJournalEntries(Array.isArray(data.entries) ? data.entries : []);
    } catch (err) {
      setJournalError(err instanceof Error ? err.message : "Failed to load journal");
    } finally {
      setJournalLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchTodayJournal();
  }, [fetchTodayJournal]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setClockSec(Date.now() / 1000);
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastChimeAtRef = useRef<number>(0);
  const prevSniperReadyRef = useRef<boolean>(false);
  const prevTradeReadyRef = useRef<boolean>(false);
  const hasSeenLiveSnapshotRef = useRef<boolean>(false);
  const lastPostedJournalRef = useRef<{ key: string; tsMs: number } | null>(null);
  const lastSignalLogRef = useRef<{ key: string; tsMs: number } | null>(null);
  const topBarRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = topBarRef.current;
    if (!el) return;
    const syncHeight = () => {
      document.documentElement.style.setProperty(
        "--topbar-height",
        `${Math.ceil(el.getBoundingClientRect().height) + 8}px`
      );
    };
    syncHeight();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(syncHeight);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const unlockAudioContext = useCallback((): AudioContext | null => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === "suspended") {
        void ctx.resume().catch(() => {
          // Ignore autoplay rejection during passive unlock
        });
      }
      return ctx;
    } catch {
      // Ignore Web Audio unlock errors
      return null;
    }
  }, []);

  useEffect(() => {
    const cleanupListeners = () => {
      window.removeEventListener("pointerdown", handleFirstGesture);
      window.removeEventListener("keydown", handleFirstGesture);
    };

    const handleFirstGesture = () => {
      const ctx = unlockAudioContext();
      if (!ctx) return;
      if (ctx.state === "running") {
        cleanupListeners();
      } else if (ctx.state === "suspended") {
        void ctx.resume()
          .then(() => {
            if (ctx.state === "running") {
              cleanupListeners();
            }
          })
          .catch(() => {
            // Keep listeners active for a subsequent user gesture
          });
      }
    };

    window.addEventListener("pointerdown", handleFirstGesture, { passive: true });
    window.addEventListener("keydown", handleFirstGesture, { passive: true });

    return cleanupListeners;
  }, [unlockAudioContext]);

  useEffect(() => {
    return () => {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      if (ctx && ctx.state !== "closed") {
        void ctx.close().catch(() => {
          // Ignore close errors on unmount
        });
      }
    };
  }, []);

  const playReadyChime = useCallback(
    async (stampCooldown = true): Promise<boolean> => {
      try {
        const ctx = unlockAudioContext();
        if (!ctx) return false;

        if (ctx.state === "suspended") {
          await ctx.resume();
        }

        if (ctx.state !== "running") {
          console.warn(
            `[AUDIO] Ready chime blocked by browser autoplay policy (AudioContext state: ${ctx.state}).`
          );
          return false;
        }

        if (stampCooldown) {
          lastChimeAtRef.current = Date.now();
        }

        const now = ctx.currentTime;

        const osc1 = ctx.createOscillator();
        const gain1 = ctx.createGain();
        osc1.type = "sine";
        osc1.frequency.setValueAtTime(523.25, now);
        gain1.gain.setValueAtTime(0.001, now);
        gain1.gain.exponentialRampToValueAtTime(0.18, now + 0.02);
        gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
        osc1.connect(gain1);
        gain1.connect(ctx.destination);
        osc1.start(now);
        osc1.stop(now + 0.23);

        const osc2 = ctx.createOscillator();
        const gain2 = ctx.createGain();
        osc2.type = "sine";
        osc2.frequency.setValueAtTime(783.99, now + 0.16);
        gain2.gain.setValueAtTime(0.001, now + 0.16);
        gain2.gain.exponentialRampToValueAtTime(0.2, now + 0.19);
        gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
        osc2.connect(gain2);
        gain2.connect(ctx.destination);
        osc2.start(now + 0.16);
        osc2.stop(now + 0.46);
        return true;
      } catch (err) {
        console.warn("[AUDIO] Failed to play ready chime:", err);
        return false;
      }
    },
    [unlockAudioContext]
  );

  const playToggleConfirmChime = useCallback(async () => {
    try {
      const ctx = unlockAudioContext();
      if (!ctx) return;

      if (ctx.state === "suspended") {
        await ctx.resume();
      }

      if (ctx.state !== "running") {
        console.warn(
          `[AUDIO] Confirmation chime blocked (AudioContext state: ${ctx.state}).`
        );
        return;
      }

      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(659.25, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.09, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.15);
    } catch (err) {
      console.warn("[AUDIO] Failed to play confirmation chime:", err);
    }
  }, [unlockAudioContext]);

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

  const hasValidPrevClose =
    prevClose !== null &&
    Number.isFinite(prevClose) &&
    prevClose > 0;

  const dayChange =
    spotPrice !== null && hasValidPrevClose
      ? spotPrice - prevClose
      : null;

  const dayChangePct =
    dayChange !== null && hasValidPrevClose
      ? (dayChange / prevClose) * 100
      : null;


  // ==========================================================
  // OVERALL NIFTY CALCULATION
  // ==========================================================

  const overall = useMemo(
    () =>
      calculateOverallNiftyBias(
        rows,
        atmStrike
      ),
    [rows, atmStrike]
  );

  const backendTargetBias =
    dualVwapConfirmation?.effectiveBias ??
    marketSignal?.dualVwapConfirmation?.effectiveBias ??
    marketSignal?.bias ??
    null;
  const targetVwapBias =
    backendTargetBias === "BULLISH" || backendTargetBias === "BEARISH"
      ? backendTargetBias
      : overall.bias;

  // Diagnostic & Agreement confirmation from the target ATM option leg's 10M VWAP.
  const atmVwapConfirmation = useMemo(
    () =>
      calculateAtmVwapConfirmation(
        rows,
        atmStrike,
        targetVwapBias
      ),
    [rows, atmStrike, targetVwapBias]
  );
  // ==========================================================
  // STEP 34.7
  // LIVE FOUR-LEG CORE DIAGNOSTIC
  //
  // Analysis only.
  // Does NOT modify Overall Bias,
  // Trade Readiness or Sniper.
  // ==========================================================

  const fourLeg = useMemo(
    () =>
      calculateFourLegConfirmation(
        rows,
        atmStrike,
        targetVwapBias
      ),
    [rows, atmStrike, targetVwapBias]
  );

  const fourLegStability = useMemo(
    () =>
      calculateFourLegStability({
        previousState: fourLegStabilityRef.current,
        direction: fourLeg.direction,
        timestamp: lastUpdate,
      }),
    [fourLeg.direction, lastUpdate]
  );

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

    debugLog(
      "============================================================"
    );

    debugLog(
      "PAVAN AI — LIVE FOUR LEG DIAGNOSTIC"
    );

    debugLog(
      "============================================================"
    );

    debugLog(
      "ATM           :",
      fourLeg.atmStrike
    );

    debugLog(
      "Lower Strike  :",
      fourLeg.lowerStrike
    );

    debugLog(
      "Available Legs:",
      `${fourLeg.availableLegs}/${fourLeg.requiredLegs}`
    );

    debugLog(
      "Bullish Legs  :",
      fourLeg.bullishLegs
    );

    debugLog(
      "Bearish Legs  :",
      fourLeg.bearishLegs
    );

    debugLog(
      "Mixed Legs    :",
      fourLeg.mixedLegs
    );

    debugLog(
      "1M Direction  :",
      fourLeg.oneMin.direction
    );

    debugLog(
      "5M Direction  :",
      fourLeg.fiveMin.direction
    );

    debugLog(
      "CORE RESULT   :",
      fourLeg.direction
    );

    debugLog(
      "Reason        :",
      fourLeg.reason
    );

    debugLog(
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

  const fourLegTransition = useMemo<FourLegTransitionResult | null>(() => {
    const previousRows =
      previousFourLegRowsRef.current;

    const previousAtm =
      previousFourLegAtmRef.current;

    const canCompareFourLeg =
      atmStrike !== null &&
      previousAtm !== null &&
      previousAtm === atmStrike &&
      previousRows.length > 0;

    if (
      canCompareFourLeg &&
      atmStrike !== null
    ) {
      return calculateFourLegTransition(
        rows,
        previousRows,
        atmStrike,
        targetVwapBias
      );
    }

    return null;
  }, [rows, atmStrike, targetVwapBias]);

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

    debugLog(
      "============================================================"
    );

    debugLog(
      "PAVAN AI — RAW FOUR LEG TRANSITION DIAGNOSTIC"
    );

    debugLog(
      "============================================================"
    );

    // ----------------------------------------------------------
    // BASIC STRUCTURE
    // ----------------------------------------------------------

    debugLog(
      "ATM              :",
      fourLegTransition.atmStrike
    );

    debugLog(
      "Lower Strike     :",
      fourLegTransition.lowerStrike
    );

    debugLog(
      "Required Legs    :",
      fourLegTransition.requiredLegs
    );

    debugLog(
      "Available Legs   :",
      fourLegTransition.availableLegs
    );

    debugLog(
      "Baseline Ready   :",
      fourLegTransition.baselineReady
    );

    // ----------------------------------------------------------
    // 1-MINUTE TRANSITIONS
    // ----------------------------------------------------------

    debugLog(
      "1M Transitions   :",
      fourLegTransition.oneMinTransitions
    );

    debugLog(
      "1M Bullish Trans :",
      fourLegTransition.oneMinBullishTransitions
    );

    debugLog(
      "1M Bearish Trans :",
      fourLegTransition.oneMinBearishTransitions
    );

    debugLog(
      "1M Bullish Activ :",
      fourLegTransition.oneMinBullishActivations
    );

    debugLog(
      "1M Bearish Activ :",
      fourLegTransition.oneMinBearishActivations
    );

    // ----------------------------------------------------------
    // 5-MINUTE TRANSITIONS
    // ----------------------------------------------------------

    debugLog(
      "5M Transitions   :",
      fourLegTransition.fiveMinTransitions
    );

    debugLog(
      "5M Bullish Trans :",
      fourLegTransition.fiveMinBullishTransitions
    );

    debugLog(
      "5M Bearish Trans :",
      fourLegTransition.fiveMinBearishTransitions
    );

    debugLog(
      "5M Bullish Activ :",
      fourLegTransition.fiveMinBullishActivations
    );

    debugLog(
      "5M Bearish Activ :",
      fourLegTransition.fiveMinBearishActivations
    );

    // ----------------------------------------------------------
    // TOTAL TRANSITIONS
    // ----------------------------------------------------------

    debugLog(
      "Bullish Total    :",
      fourLegTransition.bullishTransitions
    );

    debugLog(
      "Bearish Total    :",
      fourLegTransition.bearishTransitions
    );

    // ----------------------------------------------------------
    // ENGINE RESULT
    // ----------------------------------------------------------

    debugLog(
      "Transition State :",
      fourLegTransition.transitionState
    );

    debugLog(
      "Strength         :",
      fourLegTransition.strength
    );

    debugLog(
      "Reason           :",
      fourLegTransition.reason
    );

    // ----------------------------------------------------------
    // INDIVIDUAL FOUR LEGS
    // ----------------------------------------------------------

    debugLog(
      "============================================================"
    );

    debugLog(
      "PAVAN AI — FOUR LEG RAW TRANSITIONS"
    );

    debugLog(
      "============================================================"
    );

    for (
      const leg of fourLegTransition.legs
    ) {

      debugLog(
        `${leg.strike} ${leg.optionType}`
      );

      debugLog(
        "  1M Previous Signal :",
        leg.oneMinPrevious
      );

      debugLog(
        "  1M Current Signal  :",
        leg.oneMinCurrent
      );

      debugLog(
        "  1M Signal Changed  :",
        leg.oneMinSignalChanged
      );

      debugLog(
        "  1M Previous Dir    :",
        leg.oneMinDirectionPrevious
      );

      debugLog(
        "  1M Current Dir     :",
        leg.oneMinDirectionCurrent
      );

      debugLog(
        "  1M Direction Chg   :",
        leg.oneMinDirectionChanged
      );

      debugLog(
        "  1M Transition      :",
        leg.oneMinTransition
      );

      debugLog(
        "  5M Previous Signal :",
        leg.fiveMinPrevious
      );

      debugLog(
        "  5M Current Signal  :",
        leg.fiveMinCurrent
      );

      debugLog(
        "  5M Signal Changed  :",
        leg.fiveMinSignalChanged
      );

      debugLog(
        "  5M Previous Dir    :",
        leg.fiveMinDirectionPrevious
      );

      debugLog(
        "  5M Current Dir     :",
        leg.fiveMinDirectionCurrent
      );

      debugLog(
        "  5M Direction Chg   :",
        leg.fiveMinDirectionChanged
      );

      debugLog(
        "  5M Transition      :",
        leg.fiveMinTransition
      );

      debugLog(
        "------------------------------------------------------------"
      );
    }

    debugLog(
      "============================================================"
    );

  }, [
    fourLegTransition,
  ]);

  // ==========================================================
  // PRICE ACTION CONFIRMATION
  // ==========================================================

  const priceAction = useMemo(
    () =>
      calculatePriceActionConfirmation({
        overallBias:
          overall.bias,

        currentPrice:
          spotPrice,

        history:
          priceHistory,

        confirmationState:
          priceActionConfirmationRef.current,

        marketClosed:
          isMarketClosedOrPost,
      }),
    [overall.bias, spotPrice, priceHistory, isMarketClosedOrPost]
  );
  // ==========================================================
  // STEP 36 — MULTI-TIMEFRAME PRICE ACTION DIAGNOSTIC
  // ==========================================================

  debugLog("========== PRICE ACTION DIAGNOSTIC ==========");
  debugLog("NIFTY SPOT:", spotPrice);
  debugLog("PRICE HISTORY SAMPLES:", priceHistory.length);

  if (priceHistory.length > 1) {
    const first = priceHistory[0];
    const last = priceHistory[priceHistory.length - 1];

    debugLog("========== HISTORY TIME SPAN ==========");
    debugLog("FIRST:", first);
    debugLog("LAST:", last);
    debugLog(
      "SPAN SECONDS:",
      last.timestamp - first.timestamp
    );
    debugLog(
      "SPAN MINUTES:",
      (last.timestamp - first.timestamp) / 60
    );
  }

  debugLog(
    "1M CHANGE:",
    priceAction.oneMinChange
  );

  debugLog(
    "1M DIRECTION:",
    priceAction.oneMinDirection
  );

  debugLog(
    "5M CHANGE:",
    priceAction.fiveMinChange
  );

  debugLog(
    "5M DIRECTION:",
    priceAction.fiveMinDirection
  );

  debugLog(
    "15M CHANGE:",
    priceAction.fifteenMinChange
  );

  debugLog(
    "15M DIRECTION:",
    priceAction.fifteenMinDirection
  );

  debugLog(
    "TIMEFRAME ALIGNMENT:",
    priceAction.timeframeAlignment
  );

  debugLog(
    "5M PERCENT:",
    priceAction.fiveMinPercent
  );

  debugLog(
    "15M PERCENT:",
    priceAction.fifteenMinPercent
  );

  debugLog(
    "15M RANGE:",
    priceAction.rangeSize
  );

  debugLog(
    "MARKET REGIME:",
    priceAction.marketRegime
  );

  debugLog(
    "OI BIAS:",
    overall.bias
  );

  debugLog(
    "PRICE ACTION STATUS:",
    priceAction.status
  );

  debugLog(
    "PRICE ACTION BIAS:",
    priceAction.bias
  );

  debugLog(
    "BREAKOUT:",
    priceAction.breakout
  );

  debugLog(
    "BREAKDOWN:",
    priceAction.breakdown
  );

  debugLog(
    "REASON:",
    priceAction.reason
  );

  debugLog("==============================================");

  // ==========================================================
  // STEP 37 — SIGNAL QUALITY & SNIPER ENTRY QUALIFICATION
  // ==========================================================

  const effectiveDualVwap: DualVwapConfirmation = useMemo(
    () =>
      dualVwapConfirmation ?? {
        status: "WAITING",
        spotConfirmed: false,
        optionConfirmed: false,
        spotReason: "Waiting for Spot 20 EMA, ADX > 18, and trending regime.",
        optionReason: "Waiting for candidate option LTP > 10M VWAP and RVOL >= 1.2x.",
        missingLeg: "BOTH",
        reason: "Waiting for Spot and Option 10M VWAP confirmation.",
        ema20: null,
        ema20Slope: null,
        adx: null,
        regime: priceAction.marketRegime,
        candidateContract: null,
        candidateVwapStatus: "Warming",
        candidateVolumeRatio: null,
      },
    [dualVwapConfirmation, priceAction.marketRegime]
  );

  const effectiveStraddleMonitor: StraddleMonitor | null = straddleMonitor ?? null;

  const signalQuality = useMemo(
    () =>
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
        dualVwapConfirmation: effectiveDualVwap,
        straddleMonitor: effectiveStraddleMonitor,
      }),
    [
      overall.bias,
      overall.confidence,
      overall.marketState,
      overall.activeContracts,
      priceAction,
      fourLeg,
      fourLegTransition,
      marketSession,
      rows,
      atmStrike,
      effectiveDualVwap,
      effectiveStraddleMonitor,
    ]
  );

  debugLog("========== SIGNAL QUALITY DIAGNOSTIC ==========");
  debugLog("STATUS:", signalQuality.status);
  debugLog("GRADE:", signalQuality.grade);
  debugLog("SCORE:", signalQuality.score);
  debugLog("BIAS:", signalQuality.bias);
  debugLog("IS SNIPER READY:", signalQuality.isSniperReady);
  debugLog("IS 1M PULLBACK:", signalQuality.is1MPullback);
  debugLog("REASON:", signalQuality.reason);
  debugLog("SCORE BREAKDOWN:", signalQuality.scoreBreakdown);
  debugLog("==============================================");

  // ==========================================================
  // STEP 43.1 — SIGNAL FRESHNESS EVALUATION (CLIENT RECEIPT CLOCK)
  // ==========================================================

  const latestSpotTimestampSec =
    priceHistory.length > 0 &&
    typeof priceHistory[priceHistory.length - 1]?.timestamp === "number" &&
    Number.isFinite(priceHistory[priceHistory.length - 1].timestamp)
      ? priceHistory[priceHistory.length - 1].timestamp
      : lastReceivedAtSec;

  const effectiveSpotTimestampSec =
    typeof spotTimestamp === "number" &&
    Number.isFinite(spotTimestamp) &&
    spotTimestamp > 0
      ? spotTimestamp
      : latestSpotTimestampSec;

  const criticalOptionTimestampSec = getCriticalOptionTimestampSec(
    rows,
    atmStrike,
    recommendedContract
  );
  const effectiveOptionTimestampSec =
    criticalOptionTimestampSec === 0
      ? 0
      : lastReceivedAtSec !== null && criticalOptionTimestampSec !== null
        ? Math.min(lastReceivedAtSec, criticalOptionTimestampSec)
        : lastReceivedAtSec;

  const currentEvalTime =
    lastReceivedAtSec !== null ? Math.max(lastReceivedAtSec, clockSec) : clockSec;
  const dataFreshness = evaluateDataFreshness(
    effectiveOptionTimestampSec,
    currentEvalTime,
    effectiveSpotTimestampSec,
    {
      FRESH_THRESHOLD_SECONDS: 5.0,
      AGING_THRESHOLD_SECONDS: 15.0,
    }
  );
  useEffect(() => {
    if (isMarketClosedOrPost || isPreOpen || dataFreshness.status !== "STALE") return;
    const nowSec = Date.now() / 1000;
    console.warn("[DATA FRESHNESS] STALE", {
      clientTimeSec: currentEvalTime,
      wallClockSec: nowSec,
      packetReceiveTimeSec: lastReceivedAtSec,
      spotTimestampSec: effectiveSpotTimestampSec,
      rawSpotTimestampSec: spotTimestamp,
      latestPriceHistoryTsSec: latestSpotTimestampSec,
      packetAgeSec:
        lastReceivedAtSec !== null ? Number((currentEvalTime - lastReceivedAtSec).toFixed(2)) : null,
      spotAgeSec:
        effectiveSpotTimestampSec !== null
          ? Number((currentEvalTime - effectiveSpotTimestampSec).toFixed(2))
          : null,
      optionFreshness: dataFreshness.optionFreshness,
      spotFreshness: dataFreshness.spotFreshness,
    });
  }, [
    dataFreshness.status,
    dataFreshness.optionFreshness,
    dataFreshness.spotFreshness,
    currentEvalTime,
    lastReceivedAtSec,
    effectiveSpotTimestampSec,
    spotTimestamp,
    latestSpotTimestampSec,
    isMarketClosedOrPost,
    isPreOpen,
  ]);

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

  const backendAuthoritativeBias =
    dualVwapConfirmation?.effectiveBias ??
    marketSignal?.dualVwapConfirmation?.effectiveBias ??
    marketSignal?.bias ??
    null;

  const priceActionMatchesBackend =
    (backendAuthoritativeBias === "BULLISH" ||
      backendAuthoritativeBias === "BEARISH") &&
    (priceAction.bias === backendAuthoritativeBias ||
      (priceAction.fifteenMinDirection === backendAuthoritativeBias &&
        priceAction.fiveMinDirection === backendAuthoritativeBias));

  const sniperDirection:
    | "LONG"
    | "SHORT"
    | null =
    resolveSniperDirection(
      backendAuthoritativeBias,
      priceActionMatchesBackend,
      {
        fifteenMinDirection: priceAction.fifteenMinDirection,
        fiveMinDirection: priceAction.fiveMinDirection,
        optionConfirmed: effectiveDualVwap.optionConfirmed,
        optionRvol: effectiveDualVwap.candidateVolumeRatio,
        minRvol: SNIPER_DIRECTION_CONFIG.EARLY_ENTRY_MIN_RVOL,
      }
    );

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

  const liveImpulse3m = useMemo(
    () => ({
      direction: (marketSignal?.impulse3m?.direction ?? priceAction.threeMinDirection ?? "NEUTRAL") as "BULLISH" | "BEARISH" | "NEUTRAL",
      change: marketSignal?.impulse3m?.change ?? priceAction.threeMinChange ?? null,
      percent: marketSignal?.impulse3m?.percent ?? priceAction.threeMinPercent ?? null,
      strength: marketSignal?.impulse3m?.strength ?? (priceAction.threeMinDirection !== "NEUTRAL" ? "NORMAL" : "NONE"),
      isReady: marketSignal?.impulse3m?.isReady ?? (priceHistory.length >= 4),
    }),
    [
      marketSignal?.impulse3m?.direction,
      marketSignal?.impulse3m?.change,
      marketSignal?.impulse3m?.percent,
      marketSignal?.impulse3m?.strength,
      marketSignal?.impulse3m?.isReady,
      priceAction.threeMinDirection,
      priceAction.threeMinChange,
      priceAction.threeMinPercent,
      priceHistory.length,
    ]
  );

  const coreTargetBias: "BULLISH" | "BEARISH" | "NEUTRAL" =
    sniperDirection === "LONG"
      ? "BULLISH"
      : sniperDirection === "SHORT"
        ? "BEARISH"
        : targetVwapBias;

  const coreCompanionStrike =
    atmStrike !== null
      ? coreTargetBias === "BEARISH"
        ? atmStrike + 100
        : atmStrike - 100
      : null;

  const sniperCoreRows =
    atmStrike !== null && coreCompanionStrike !== null
      ? rows.filter(
        (row) =>
          (row.strike === atmStrike ||
            row.strike === coreCompanionStrike) &&
          (row.optionType === "CE" ||
            row.optionType === "PE")
      )
      : [];

  const coreRowsHaveLiveVolume =
    sniperCoreRows.length === 4 &&
    sniperCoreRows.every(
      (row) =>
        typeof row.volume === "number" &&
        Number.isFinite(row.volume) &&
        row.volume > 0
    );

  const sniperVolumeConfirmed =
    liveRvolRatio !== null
      ? liveRvolRatio >= 1.0
      : coreRowsHaveLiveVolume;

  const sniperLiquidity = useMemo(
    () =>
      sniperCoreRows.length === 0
        ? {
          state: "NOT_READY" as const,
          score: 0,
          reason:
            "Four core option rows are not available.",
        }
        : liveRvolRatio !== null
          ? liveRvolRatio >= 0.65
            ? {
              state: "HIGH" as const,
              score: 100,
              reason:
                `Relative volume participation is verified (${liveRvolRatio.toFixed(2)}x RVOL${liveRvolLevel ? ` — ${liveRvolLevel}` : ""}).`,
            }
            : liveRvolRatio >= 0.35
              ? {
                state: "MEDIUM" as const,
                score: 60,
                reason:
                  `Relative volume is moderate (${liveRvolRatio.toFixed(2)}x RVOL; >= 0.65x needed for HIGH liquidity).`,
              }
              : {
                state: "LOW" as const,
                score: 30,
                reason:
                  `Relative volume is thin (${liveRvolRatio.toFixed(2)}x RVOL < 0.35x).`,
              }
          : coreRowsHaveLiveVolume
            ? {
              state: "HIGH" as const,
              score: 100,
              reason:
                "All four core option contracts have live volume; participation proxy is HIGH.",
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
              },
    [sniperCoreRows.length, liveRvolRatio, liveRvolLevel, coreRowsHaveLiveVolume]
  );

  const breakoutRetestConfirmed = priceAction.breakoutRetest
    ? priceAction.breakoutRetest.state === "RETEST_CONFIRMED" ||
      priceAction.breakoutRetest.state === "RESUMPTION_CONFIRMED" ||
      (priceAction.breakoutRetest.state as string) === "RETEST_HOLDING" ||
      priceAction.breakoutRetest.retestConfirmed ||
      priceAction.breakoutRetest.resumptionConfirmed
    : undefined;

  const isDangerousMarket =
    marketSignal?.alignment === "REVERSAL_CONFLICT" ||
    marketSignal?.direction === "CONFLICT";

  // ==========================================================
  // STEP 38.6 — SNIPER AGREEMENT ENGINE
  // ==========================================================

  const sniperAgreement:
    | SniperAgreementResult
    | null = useMemo(
    () =>
      sniperDirection === null
        ? null
        : calculateSniperAgreement({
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

            breakoutRetestConfirmed,

            liquidity:
              sniperLiquidity,

            dataReady:
              sniperDataReady,

            dangerousMarket:
              isDangerousMarket,

            reversalCooldown:
              priceAction.cooldownRemainingSeconds >
              0,

            squeezeBonus:
              effectiveDualVwap.squeezeBonus ?? 0,
          }),
    [
      sniperDirection,
      sniperMarketRegime,
      priceAction.fifteenMinDirection,
      priceAction.fiveMinDirection,
      liveImpulse3m,
      atmOiAgreement.signal,
      atmOiAgreement.confirmed,
      atmOiAgreement.reason,
      liveRvolRatio,
      liveRvolLevel,
      sniperVolumeConfirmed,
      atmVwapConfirmation.bias,
      atmVwapConfirmation.status,
      fourLeg.direction,
      fourLeg.availableLegs,
      fourLeg.requiredLegs,
      fourLegStability.isStable,
      priceAction.breakoutRetest,
      priceAction.breakout,
      priceAction.breakdown,
      breakoutRetestConfirmed,
      sniperLiquidity,
      sniperDataReady,
      isDangerousMarket,
      priceAction.cooldownRemainingSeconds,
      effectiveDualVwap.squeezeBonus,
    ]
  );

  debugLog(
    "========== STEP 38.6 — SNIPER AGREEMENT =========="
  );
  debugLog(
    "DATA READY:",
    sniperDataReady
  );
  debugLog(
    "DIRECTION:",
    sniperDirection
  );
  debugLog(
    "STATE:",
    sniperAgreement?.state ??
    "DATA_NOT_READY"
  );
  debugLog(
    "SCORE:",
    sniperAgreement?.score ??
    0
  );
  debugLog(
    "AGREEMENT:",
    sniperAgreement
      ? `${sniperAgreement.agreementCount}/${sniperAgreement.legs.length}`
      : "0/8"
  );
  debugLog(
    "LIQUIDITY:",
    sniperAgreement?.liquidity ??
    sniperLiquidity
  );
  debugLog(
    "SUMMARY:",
    sniperAgreement?.summary ??
    "Waiting for a valid directional setup."
  );
  debugLog(
    "LEGS:",
    sniperAgreement?.legs ??
    []
  );
  debugLog(
    "=================================================="
  );

  // ==========================================================
  // STEP 38.6 — SNIPER QUALITY ENGINE
  //
  // Quality receives the SAME upstream confirmations used by
  // the Agreement Engine. It does not create a new signal.
  // ==========================================================

  const { sniperQuality, sniperTrigger } = useMemo<{
    sniperQuality: SniperQualityResult | null;
    sniperTrigger: SniperTriggerResult | null;
  }>(() => {
    if (
      sniperAgreement === null ||
      sniperDirection === null
    ) {
      return {
        sniperQuality: null,
        sniperTrigger: null,
      };
    }

    const sniperQualityInput: SniperQualityInput = {
      direction:
        sniperDirection,

      agreementState:
        sniperAgreement.state,

      agreementHardVetoes:
        sniperAgreement.hardVetoes,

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

      breakoutRetestConfirmed,

      liquidity:
        sniperLiquidity,

      dataReady:
        sniperDataReady,

      dangerousMarket:
        isDangerousMarket,

      reversalCooldown:
        priceAction.cooldownRemainingSeconds >
        0,

      squeezeBonus:
        effectiveDualVwap.squeezeBonus ?? 0,
    };

    const nextQuality =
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
          triggerPrice * 1.004
          : spotPrice <
          triggerPrice * 0.996
        : false;

    // Use a typed local object so the exact quality input passed
    // to the Trigger Engine remains visible and auditable.
    const nextTrigger =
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

    return {
      sniperQuality: nextQuality,
      sniperTrigger: nextTrigger,
    };
  }, [
    sniperAgreement,
    sniperDirection,
    sniperMarketRegime,
    priceAction.fifteenMinDirection,
    priceAction.fiveMinDirection,
    priceAction.breakoutRetest,
    priceAction.breakout,
    priceAction.breakdown,
    priceAction.cooldownRemainingSeconds,
    priceAction.recentHigh,
    priceAction.recentLow,
    priceAction.atr,
    liveImpulse3m,
    atmOiAgreement.signal,
    atmOiAgreement.confirmed,
    atmOiAgreement.reason,
    liveRvolRatio,
    liveRvolLevel,
    sniperVolumeConfirmed,
    atmVwapConfirmation.bias,
    atmVwapConfirmation.status,
    fourLeg.direction,
    fourLeg.availableLegs,
    fourLeg.requiredLegs,
    fourLegStability.isStable,
    breakoutRetestConfirmed,
    sniperLiquidity,
    sniperDataReady,
    isDangerousMarket,
    effectiveDualVwap.squeezeBonus,
    spotPrice,
  ]);

  // ==========================================================
  // STEP 43.2 — SIGNAL PERSISTENCE & HYSTERESIS EVALUATION
  // ==========================================================

  const rawDirection = sniperAgreement?.direction ?? null;
  const coreDataMissing =
    spotPrice === null ||
    atmStrike === null ||
    lastUpdate === null ||
    rows.length < 4 ||
    priceHistory.length === 0;
  const isStale = dataFreshness.status === "STALE";
  const hasHardInvalidation =
    coreDataMissing ||
    isMarketClosedOrPost ||
    priceAction.cooldownRemainingSeconds > 0 ||
    (priceAction.breakoutRetest?.state === "NO_BREAKOUT" && priceAction.breakoutRetest.reason.includes("invalidated"));

  const isNewSnapshotForPersistence =
    snapshotSeq > 0 &&
    snapshotSeq !== lastPersistenceSnapshotSeqRef.current;

  const shouldUpdatePersistence =
    hasHardInvalidation || isStale || isNewSnapshotForPersistence;

  const updatedPersistence =
    shouldUpdatePersistence
      ? updateSignalPersistence({
          incomingDirection: rawDirection,
          timestamp: currentEvalTime,
          currentState: signalPersistenceRef.current,
          hasHardInvalidation,
          freshness: dataFreshness,
          qualityScore: sniperQuality?.score ?? null,
          optionRvol: effectiveDualVwap.candidateVolumeRatio ?? null,
          invalidationReason: hasHardInvalidation ? "Safety-critical invalidation active" : undefined,
        })
      : signalPersistenceRef.current;

  useEffect(() => {
    if (shouldUpdatePersistence) {
      signalPersistenceRef.current = updatedPersistence;
      if (isNewSnapshotForPersistence) {
        lastPersistenceSnapshotSeqRef.current = snapshotSeq;
      }
    }
  }, [shouldUpdatePersistence, isNewSnapshotForPersistence, snapshotSeq, updatedPersistence]);

  debugLog("========== SNIPER AGREEMENT DIAGNOSTIC ==========");

  if (sniperAgreement) {
    debugLog("STATE:", sniperAgreement.state);
    debugLog("SCORE:", sniperAgreement.score);
    debugLog(
      "AGREEMENT:",
      `${sniperAgreement.agreementCount}/${sniperAgreement.legs.length}`
    );
    debugLog(
      "REQUIRED:",
      sniperAgreement.requiredAgreement
    );

    debugLog("---- LEGS ----");

    sniperAgreement.legs.forEach((leg) => {
      debugLog(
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

    debugLog("---- REASONS ----");

    sniperAgreement.reasons.forEach((reason) => {
      debugLog(reason);
    });

    debugLog("---- VETOES ----");

    debugLog(
      sniperAgreement.hardVetoes
    );
  } else {
    debugLog("SNIPER AGREEMENT: null");
  }

  debugLog(
    "===============================================");

  debugLog(
    "========== STEP 38.6 — SNIPER QUALITY =========="
  );
  debugLog(
    "STATE:",
    sniperQuality?.state ??
    "DATA_NOT_READY"
  );
  debugLog(
    "DIRECTION:",
    sniperQuality?.direction ??
    null
  );
  debugLog(
    "SCORE:",
    sniperQuality?.score ??
    0
  );
  debugLog(
    "TRIGGER READY:",
    sniperQuality?.triggerReady ??
    false
  );
  debugLog(
    "REASON:",
    sniperQuality?.reason ??
    "Quality engine is waiting for Agreement."
  );
  debugLog(
    "FACTORS:",
    sniperQuality?.factors ??
    []
  );
  debugLog(
    "================================================"
  );

  debugLog(
    "========== STEP 38.7 — SNIPER TRIGGER =========="
  );
  debugLog(
    "STATE:",
    sniperTrigger?.state ??
    "DATA_NOT_READY"
  );
  debugLog(
    "TYPE:",
    sniperTrigger?.triggerType ??
    "NONE"
  );
  debugLog(
    "ENTRY:",
    sniperTrigger?.entryPrice ??
    null
  );
  debugLog(
    "STOP:",
    sniperTrigger?.stopLoss ??
    null
  );
  debugLog(
    "TARGET 1:",
    sniperTrigger?.target1 ??
    null
  );
  debugLog(
    "TARGET 2:",
    sniperTrigger?.target2 ??
    null
  );
  debugLog(
    "RR1:",
    sniperTrigger?.riskReward1 ??
    0
  );
  debugLog(
    "RR2:",
    sniperTrigger?.riskReward2 ??
    0
  );
  debugLog(
    "TRIGGER READY:",
    sniperTrigger?.triggerReady ??
    false
  );
  debugLog(
    "REASON:",
    sniperTrigger?.reason ??
    "Trigger engine is waiting for a qualified setup."
  );
  debugLog(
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

  debugLog("========== SNIPER ENTRY DIAGNOSTIC ==========");
  debugLog("ENTRY STATE:", sniperEntry.entryState);
  debugLog("ACTION:", sniperEntry.action);
  debugLog("DIRECTION:", sniperEntry.direction);
  debugLog("TRIGGER:", sniperEntry.trigger);
  debugLog("QUALIFICATION:", sniperEntry.entryQualification);
  debugLog("REASON:", sniperEntry.reason);
  debugLog("IS DUPLICATE:", sniperEntry.isDuplicateTrigger);
  debugLog("==============================================");

  // ==========================================================
  // STEP 47D — 5M SWING STRUCTURE ENGINE
  // ==========================================================

  const sniperSwingStructure = useMemo(
    () =>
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
            qualityScore: sniperQuality?.score ?? null,
            agreementState: sniperAgreement?.state ?? null,
          })
        : null,
    [
      sniperDirection,
      priceHistory,
      spotPrice,
      sniperTrigger?.entryPrice,
      priceAction.atr,
      priceAction.marketRegime,
      priceAction.breakoutRetest,
      latestSpotSample?.timestamp,
      lastUpdate,
      priceAction.timeframeAlignment,
      sniperQuality?.score,
      sniperAgreement?.state,
    ]
  );

  // ==========================================================
  // STEP 44 & 47D-B — SNIPER EXECUTION & STRUCTURAL PLAN
  // ==========================================================

  const sniperExecutionPlan = useMemo(
    () =>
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
            agreementState: sniperAgreement?.state ?? null,
            qualityScore: sniperQuality?.score ?? null,
            dualVwap: effectiveDualVwap,
            straddle: effectiveStraddleMonitor,
          })
        : null,
    [
      sniperDirection,
      spotPrice,
      priceAction.atr,
      priceAction.breakoutRetest,
      sniperTrigger,
      dataFreshness,
      hasHardInvalidation,
      sniperSwingStructure,
      sniperAgreement?.state,
      sniperQuality?.score,
      effectiveDualVwap,
      effectiveStraddleMonitor,
    ]
  );

  // ==========================================================
  // STEP 47C — OPTION-BUYER EXECUTION PLAN (BUY CE / BUY PE)
  // ==========================================================

  const sniperOptionExecutionPlan = useMemo(
    () =>
      sniperDirection !== null
        ? calculateOptionExecutionPlan({
            direction: sniperDirection,
            spotPrice,
            atmStrike,
            recommendedContract,
            rows,
            spotExecutionPlan: sniperExecutionPlan,
            freshness: dataFreshness,
            isTriggerReady: sniperTrigger?.triggerReady,
            hasHardInvalidation,
          })
        : null,
    [
      sniperDirection,
      spotPrice,
      atmStrike,
      recommendedContract,
      rows,
      sniperExecutionPlan,
      dataFreshness,
      sniperTrigger?.triggerReady,
      hasHardInvalidation,
    ]
  );

  // ==========================================================
  // STEP 39 — FINAL SNIPER DECISION
  // ==========================================================

  const istNowDate = new Date(clockSec * 1000 + 5.5 * 3600 * 1000);
  const istMinutesOfDay = istNowDate.getUTCHours() * 60 + istNowDate.getUTCMinutes();
  const isPastEntryCutoff = !marketSession?.isClosed && istMinutesOfDay >= 15 * 60 + 10;

  const sniperDecision = useMemo(
    () =>
      calculateSniperDecision({
        agreementState:
          sniperAgreement?.state ??
          (sniperDataReady
            ? "WATCH"
            : "DATA_NOT_READY"),

        agreement:
          sniperAgreement,

        liquidity:
          sniperLiquidity,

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
          isDangerousMarket,

        reversalCooldown:
          priceAction.cooldownRemainingSeconds >
          0,

        dualVwapConfirmation:
          effectiveDualVwap,

        straddleMonitor:
          effectiveStraddleMonitor,

        persistenceConfirmed:
          updatedPersistence.isConfirmed,

        requiredConfirmations:
          updatedPersistence.requiredConfirmations,

        entryCutoffBlocked:
          Boolean(effectiveDualVwap.entryCutoffBlocked || isPastEntryCutoff),
      }),
    [
      sniperAgreement,
      sniperDataReady,
      sniperLiquidity,
      sniperQuality,
      sniperTrigger,
      sniperExecutionPlan,
      sniperOptionExecutionPlan,
      isDangerousMarket,
      priceAction.cooldownRemainingSeconds,
      effectiveDualVwap,
      effectiveStraddleMonitor,
      updatedPersistence.isConfirmed,
      updatedPersistence.requiredConfirmations,
      isPastEntryCutoff,
    ]
  );

  debugLog(
    "========== FINAL SNIPER DECISION =========="
  );
  debugLog(
    "STATE:",
    sniperDecision.state
  );
  debugLog(
    "DIRECTION:",
    sniperDecision.direction
  );
  debugLog(
    "SCORE:",
    sniperDecision.score
  );
  debugLog(
    "TRIGGER READY:",
    sniperDecision.triggerReady
  );
  debugLog(
    "ENTRY:",
    sniperDecision.entryPrice
  );
  debugLog(
    "STOP:",
    sniperDecision.stopLoss
  );
  debugLog(
    "TARGET 1:",
    sniperDecision.target1
  );
  debugLog(
    "TARGET 2:",
    sniperDecision.target2
  );
  debugLog(
    "TRIGGER TYPE:",
    sniperDecision.triggerType
  );
  debugLog(
    "REASON:",
    sniperDecision.reason
  );
  debugLog(
    "FACTORS:",
    sniperDecision.factors
  );
  debugLog(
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

  const isTradeReadyNow = sniperDecision.state === "TRADE_READY";
  const isSniperReadyNow =
    Boolean(sniperDecision.triggerReady) || isTradeReadyNow;
  const isMarketLive = Boolean(marketSession?.isLive);
  const isFeedStale =
    !isMarketClosedOrPost && lastReceivedAtSec !== null && !dataFreshness.isActionable;
  const effectiveBackendBias =
    dualVwapConfirmation?.effectiveBias ??
    marketSignal?.dualVwapConfirmation?.effectiveBias ??
    marketSignal?.bias;
  const rawRecommendedContract =
    !dataFreshness.isActionable ||
    status !== "open" ||
    isMarketClosedOrPost ||
    isPreOpen ||
    effectiveBackendBias === "NEUTRAL"
      ? null
      : recommendedContract;

  // Debounce brief NEUTRAL bias flickers (hold last contract up to 3 ticks / 15s)
  // so Selected Contract doesn't jump between active and empty states.
  // NEVER hold an opposite-direction contract when sniperDirection flips actively.
  const [effectiveRecommendedContract, setEffectiveRecommendedContract] =
    useState<RecommendedContract | null>(null);
  const neutralContractGraceRef = useRef<{
    lastContract: RecommendedContract | null;
    missedTicks: number;
    neutralSinceMs: number | null;
    lastReceiptSec: number | null;
    pendingStrike: number | null;
    pendingOptionType: "CE" | "PE" | null;
    pendingStreak: number;
  }>({
    lastContract: null,
    missedTicks: 0,
    neutralSinceMs: null,
    lastReceiptSec: null,
    pendingStrike: null,
    pendingOptionType: null,
    pendingStreak: 0,
  });

  useEffect(() => {
    const hardClear =
      !dataFreshness.isActionable ||
      status !== "open" ||
      isMarketClosedOrPost ||
      isPreOpen;

    if (hardClear) {
      neutralContractGraceRef.current = {
        lastContract: null,
        missedTicks: 0,
        neutralSinceMs: null,
        lastReceiptSec: lastReceivedAtSec,
        pendingStrike: null,
        pendingOptionType: null,
        pendingStreak: 0,
      };
      setEffectiveRecommendedContract(null);
      return;
    }

    const grace = neutralContractGraceRef.current;
    const isNewTick =
      lastReceivedAtSec !== null && lastReceivedAtSec !== grace.lastReceiptSec;

    const conflictsWithSniperDirection = (contract: RecommendedContract): boolean =>
      (sniperDirection === "LONG" && contract.option_type !== "CE") ||
      (sniperDirection === "SHORT" && contract.option_type !== "PE");

    if (rawRecommendedContract !== null) {
      if (conflictsWithSniperDirection(rawRecommendedContract)) {
        neutralContractGraceRef.current = {
          lastContract: null,
          missedTicks: 0,
          neutralSinceMs: null,
          lastReceiptSec: lastReceivedAtSec,
          pendingStrike: null,
          pendingOptionType: null,
          pendingStreak: 0,
        };
        setEffectiveRecommendedContract(null);
        return;
      }

      // Same-direction strike hysteresis: require 2 consecutive ticks before
      // switching to a different strike so single-tick noise doesn't flicker
      // between adjacent strikes (e.g., 25150 PE ↔ 25100 PE).
      // Opposite-direction flips still switch immediately with zero delay.
      const prev = grace.lastContract;
      const isSameDirectionStrikeChange =
        prev !== null &&
        prev.option_type === rawRecommendedContract.option_type &&
        prev.strike !== rawRecommendedContract.strike;

      if (isSameDirectionStrikeChange) {
        const matchesPending =
          grace.pendingStrike === rawRecommendedContract.strike &&
          grace.pendingOptionType === rawRecommendedContract.option_type;
        const nextStreak = matchesPending
          ? isNewTick
            ? grace.pendingStreak + 1
            : grace.pendingStreak
          : 1;

        if (nextStreak < 2) {
          neutralContractGraceRef.current = {
            lastContract: prev,
            missedTicks: 0,
            neutralSinceMs: null,
            lastReceiptSec: lastReceivedAtSec,
            pendingStrike: rawRecommendedContract.strike,
            pendingOptionType: rawRecommendedContract.option_type,
            pendingStreak: nextStreak,
          };
          setEffectiveRecommendedContract(prev);
          return;
        }
      }

      // Accept the contract (same strike update, confirmed strike switch,
      // or immediate opposite-direction flip).
      neutralContractGraceRef.current = {
        lastContract: rawRecommendedContract,
        missedTicks: 0,
        neutralSinceMs: null,
        lastReceiptSec: lastReceivedAtSec,
        pendingStrike: null,
        pendingOptionType: null,
        pendingStreak: 0,
      };
      setEffectiveRecommendedContract(rawRecommendedContract);
      return;
    }

    if (!grace.lastContract) {
      setEffectiveRecommendedContract(null);
      return;
    }

    // Immediately invalidate held contract if sniperDirection flipped to a conflicting active direction.
    if (conflictsWithSniperDirection(grace.lastContract)) {
      neutralContractGraceRef.current = {
        lastContract: null,
        missedTicks: 0,
        neutralSinceMs: null,
        lastReceiptSec: lastReceivedAtSec,
        pendingStrike: null,
        pendingOptionType: null,
        pendingStreak: 0,
      };
      setEffectiveRecommendedContract(null);
      return;
    }

    const nowMs = Date.now();
    const neutralSince = grace.neutralSinceMs ?? nowMs;
    const missedTicks = isNewTick ? grace.missedTicks + 1 : grace.missedTicks;
    const elapsedMs = nowMs - neutralSince;

    if (elapsedMs >= 15_000 && missedTicks >= 3) {
      neutralContractGraceRef.current = {
        lastContract: null,
        missedTicks: 0,
        neutralSinceMs: null,
        lastReceiptSec: lastReceivedAtSec,
        pendingStrike: null,
        pendingOptionType: null,
        pendingStreak: 0,
      };
      setEffectiveRecommendedContract(null);
    } else {
      neutralContractGraceRef.current = {
        lastContract: grace.lastContract,
        missedTicks,
        neutralSinceMs: neutralSince,
        lastReceiptSec: lastReceivedAtSec,
        pendingStrike: null,
        pendingOptionType: null,
        pendingStreak: 0,
      };
      setEffectiveRecommendedContract(grace.lastContract);
    }
  }, [
    rawRecommendedContract,
    sniperDirection,
    lastReceivedAtSec,
    clockSec,
    dataFreshness.isActionable,
    status,
    isMarketClosedOrPost,
    isPreOpen,
  ]);

  const isReversalCooldownActive = priceAction.cooldownRemainingSeconds > 0;
  const contractConflictsWithDecision =
    effectiveRecommendedContract !== null &&
    (sniperDecision.direction === null ||
      (sniperDecision.direction === "LONG" && effectiveRecommendedContract.option_type !== "CE") ||
      (sniperDecision.direction === "SHORT" && effectiveRecommendedContract.option_type !== "PE"));

  useEffect(() => {
    if (isMarketLive && snapshotSeq > 0 && !hasSeenLiveSnapshotRef.current) {
      hasSeenLiveSnapshotRef.current = true;
      prevSniperReadyRef.current = isSniperReadyNow;
      prevTradeReadyRef.current = isTradeReadyNow;
      return;
    }

    const wasReady = prevSniperReadyRef.current;
    prevSniperReadyRef.current = isSniperReadyNow;
    const wasTradeReady = prevTradeReadyRef.current;

    if (!isTradeReadyNow) {
      prevTradeReadyRef.current = false;
    } else if (!wasTradeReady) {
      if (isMarketLive && effectiveRecommendedContract) {
        prevTradeReadyRef.current = true;
        const direction =
          sniperDecision.direction === "LONG"
            ? "BULLISH"
            : sniperDecision.direction === "SHORT"
              ? "BEARISH"
              : effectiveRecommendedContract.option_type === "CE"
                ? "BULLISH"
                : "BEARISH";
        const journalKey = `${effectiveRecommendedContract.symbol}|${direction}`;
        const nowMs = Date.now();
        const lastPosted = lastPostedJournalRef.current;
        const alreadyPosted =
          lastPosted !== null &&
          lastPosted.key === journalKey &&
          nowMs - lastPosted.tsMs < 300_000;

        if (!alreadyPosted) {
          void fetch(`${API_BASE_URL}/api/journal`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              timestamp: nowMs / 1000,
              symbol: effectiveRecommendedContract.symbol,
              direction,
              strike_type: effectiveRecommendedContract.moneyness,
              entry: effectiveRecommendedContract.entry_price,
              sl: effectiveRecommendedContract.stop_loss,
              t1: effectiveRecommendedContract.target_1,
              t2: effectiveRecommendedContract.target_2,
              adx: effectiveDualVwap.adx ?? null,
              rvol: effectiveRecommendedContract.rvol ?? null,
              quality_score: sniperDecision.score ?? null,
              agreement_count: sniperDecision.agreement?.agreementCount ?? null,
              spot_price: spotPrice,
              straddle_state: effectiveStraddleMonitor?.straddleState ?? "",
              key_takeaway: effectiveRecommendedContract.key_takeaway?.label ?? "",
            }),
          })
            .then(async (resp) => {
              if (!resp.ok) {
                const body = await resp.text().catch(() => "");
                console.warn(
                  `[JOURNAL] POST /api/journal failed (HTTP ${resp.status}):`,
                  body || resp.statusText
                );
                return;
              }
              lastPostedJournalRef.current = { key: journalKey, tsMs: nowMs };
              await fetchTodayJournal();
            })
            .catch((err) => {
              console.warn("[JOURNAL] POST /api/journal error:", err);
            });
        } else {
          void fetchTodayJournal();
        }
      } else if (!isMarketLive) {
        prevTradeReadyRef.current = true;
        void fetchTodayJournal();
      }
      // If isMarketLive && !effectiveRecommendedContract, keep prevTradeReadyRef.current
      // false so logging/chime fires as soon as the contract resolves.
    }

    if (!wasReady && isSniperReadyNow && isMarketLive && soundEnabled) {
      const now = Date.now();
      if (now - lastChimeAtRef.current >= 60_000) {
        void playReadyChime(true);
      }
    }
  }, [
    isSniperReadyNow,
    isTradeReadyNow,
    isMarketLive,
    soundEnabled,
    snapshotSeq,
    playReadyChime,
    effectiveRecommendedContract,
    sniperDecision.state,
    sniperDecision.direction,
    sniperDecision.score,
    sniperDecision.agreement,
    effectiveDualVwap.adx,
    effectiveStraddleMonitor?.straddleState,
    spotPrice,
    fetchTodayJournal,
  ]);

  useEffect(() => {
    if (!isMarketLive || snapshotSeq <= 0) return;

    const selectedStrike = effectiveRecommendedContract?.symbol ?? null;
    const stateKey = [
      sniperDecision.state,
      sniperDecision.triggerReady ? "1" : "0",
      sniperDecision.direction ?? "",
      selectedStrike ?? "",
      sniperDecision.triggerType ?? "",
      dataFreshness.status,
      updatedPersistence.hysteresisState,
    ].join("|");

    const isActive =
      sniperDecision.state === "TRADE_READY" ||
      Boolean(sniperDecision.triggerReady) ||
      sniperDecision.agreement?.state === "SNIPER_ARMED" ||
      updatedPersistence.hysteresisState === "PERSISTING" ||
      updatedPersistence.hysteresisState === "CONFIRMING";

    const nowMs = Date.now();
    const prev = lastSignalLogRef.current;
    const changed = prev === null || prev.key !== stateKey;
    const heartbeatDue = isActive && prev !== null && nowMs - prev.tsMs >= 10_000;

    if (!changed && !heartbeatDue) return;

    lastSignalLogRef.current = { key: stateKey, tsMs: nowMs };
    void fetch(`${API_BASE_URL}/api/signal-log`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        timestamp: nowMs / 1000,
        spot: spotPrice,
        atmStrike,
        dataFreshness: {
          status: dataFreshness.status,
          ageSeconds: dataFreshness.ageSeconds,
        },
        sniperDecision: {
          state: sniperDecision.state,
          ready: Boolean(sniperDecision.triggerReady),
          direction: sniperDecision.direction,
          agreement: sniperDecision.agreement?.state ?? null,
          qualityScore: sniperDecision.score ?? null,
          qualityState: sniperQuality?.state ?? null,
          triggerType: sniperDecision.triggerType ?? null,
          triggerState: sniperTrigger?.state ?? null,
          triggerReady: Boolean(sniperTrigger?.triggerReady),
          triggerReason: sniperTrigger?.reason ?? null,
          entryPrice: sniperTrigger?.entryPrice ?? null,
          stopLoss: sniperTrigger?.stopLoss ?? null,
          target1: sniperTrigger?.target1 ?? null,
          riskReward1:
            sniperTrigger?.entryPrice != null &&
            sniperTrigger?.stopLoss != null &&
            sniperTrigger?.target1 != null &&
            Math.abs(sniperTrigger.entryPrice - sniperTrigger.stopLoss) > 0
              ? Number(
                  (
                    Math.abs(sniperTrigger.target1 - sniperTrigger.entryPrice) /
                    Math.abs(sniperTrigger.entryPrice - sniperTrigger.stopLoss)
                  ).toFixed(6)
                )
              : (sniperTrigger?.riskReward1 ?? null),
          minRr: MIN_RR,
          reason: sniperDecision.reason ?? null,
          selectedStrike,
        },
        signalPersistence: {
          confirmationCount: updatedPersistence.confirmationCount,
          hysteresisState: updatedPersistence.hysteresisState,
        },
        straddle: {
          state: effectiveStraddleMonitor?.straddleState ?? null,
          delta: effectiveStraddleMonitor?.netChange ?? null,
          deltaPct: effectiveStraddleMonitor?.pctChange ?? null,
          isBlocked: effectiveStraddleMonitor?.isBlocked ?? null,
          writerTrapOverride: effectiveStraddleMonitor?.writerTrapOverride ?? null,
          trendOverride: effectiveStraddleMonitor?.trendOverride ?? null,
          reason: effectiveStraddleMonitor?.reason ?? null,
        },
        executionPlan: {
          state: sniperExecutionPlan?.state ?? null,
          isExecutable: sniperExecutionPlan?.isExecutable ?? null,
          reason: sniperExecutionPlan?.reason ?? null,
        },
        swingStructure: {
          status: sniperSwingStructure?.status ?? null,
          direction: sniperSwingStructure?.direction ?? null,
          isStructurallyExecutable: sniperSwingStructure?.isStructurallyExecutable ?? null,
          stopReferencePrice: sniperSwingStructure?.stopReferencePrice ?? null,
          invalidationLevel: sniperSwingStructure?.invalidationLevel ?? null,
          stopValidity: sniperSwingStructure?.stopValidity ?? null,
          stopRejectionReason: sniperSwingStructure?.stopRejectionReason ?? null,
          targetReferencePrice: sniperSwingStructure?.targetReferencePrice ?? null,
          targetValidity: sniperSwingStructure?.targetValidity ?? null,
          targetRejectionReason: sniperSwingStructure?.targetRejectionReason ?? null,
          structuralRisk: sniperSwingStructure?.structuralRisk ?? null,
          structuralReward: sniperSwingStructure?.structuralReward ?? null,
          reason: sniperSwingStructure?.reason ?? null,
        },
        gates: {
          dataReady: sniperDataReady,
          reversalCooldown: priceAction.cooldownRemainingSeconds > 0,
          entryCutoffBlocked: Boolean(effectiveDualVwap.entryCutoffBlocked || isPastEntryCutoff),
          persistenceConfirmed: updatedPersistence.isConfirmed,
        },
        dualVwap: {
          status: effectiveDualVwap.status,
          spotConfirmed: effectiveDualVwap.spotConfirmed,
          optionConfirmed: effectiveDualVwap.optionConfirmed,
          orbBlocked: Boolean(effectiveDualVwap.orbBlocked),
          missingLeg: effectiveDualVwap.missingLeg,
          candidateContract: effectiveDualVwap.candidateContract,
          candidateVwapStatus: effectiveDualVwap.candidateVwapStatus,
          candidateVolumeRatio: effectiveDualVwap.candidateVolumeRatio,
          ema20Slope: effectiveDualVwap.ema20Slope,
          adx: effectiveDualVwap.adx,
          regime: effectiveDualVwap.regime,
          reason: effectiveDualVwap.reason,
        },
        orb: {
          status: marketSignal?.orbStatus ?? null,
          high: marketSignal?.orbHigh ?? null,
          low: marketSignal?.orbLow ?? null,
        },
      }),
    }).catch(() => {
      // Fire-and-forget: never disrupt trading UI on logger failure
    });
  }, [
    isMarketLive,
    snapshotSeq,
    spotPrice,
    atmStrike,
    dataFreshness.status,
    dataFreshness.ageSeconds,
    sniperDecision.state,
    sniperDecision.triggerReady,
    sniperDecision.direction,
    sniperDecision.agreement?.state,
    sniperDecision.score,
    sniperDecision.triggerType,
    sniperDecision.reason,
    sniperQuality?.state,
    sniperTrigger?.state,
    sniperTrigger?.triggerReady,
    sniperTrigger?.reason,
    sniperTrigger?.entryPrice,
    sniperTrigger?.stopLoss,
    sniperTrigger?.target1,
    sniperTrigger?.riskReward1,
    sniperExecutionPlan?.state,
    sniperExecutionPlan?.isExecutable,
    sniperExecutionPlan?.reason,
    sniperSwingStructure?.status,
    sniperSwingStructure?.direction,
    sniperSwingStructure?.isStructurallyExecutable,
    sniperSwingStructure?.stopReferencePrice,
    sniperSwingStructure?.invalidationLevel,
    sniperSwingStructure?.stopValidity,
    sniperSwingStructure?.stopRejectionReason,
    sniperSwingStructure?.targetReferencePrice,
    sniperSwingStructure?.targetValidity,
    sniperSwingStructure?.targetRejectionReason,
    sniperSwingStructure?.structuralRisk,
    sniperSwingStructure?.structuralReward,
    sniperSwingStructure?.reason,
    sniperDataReady,
    priceAction.cooldownRemainingSeconds,
    effectiveDualVwap.entryCutoffBlocked,
    isPastEntryCutoff,
    updatedPersistence.isConfirmed,
    effectiveRecommendedContract?.symbol,
    updatedPersistence.confirmationCount,
    updatedPersistence.hysteresisState,
    effectiveStraddleMonitor?.straddleState,
    effectiveStraddleMonitor?.netChange,
    effectiveStraddleMonitor?.pctChange,
    effectiveStraddleMonitor?.isBlocked,
    effectiveStraddleMonitor?.writerTrapOverride,
    effectiveStraddleMonitor?.trendOverride,
    effectiveStraddleMonitor?.reason,
    effectiveDualVwap.status,
    effectiveDualVwap.spotConfirmed,
    effectiveDualVwap.optionConfirmed,
    effectiveDualVwap.orbBlocked,
    effectiveDualVwap.missingLeg,
    effectiveDualVwap.candidateContract,
    effectiveDualVwap.candidateVwapStatus,
    effectiveDualVwap.candidateVolumeRatio,
    effectiveDualVwap.ema20Slope,
    effectiveDualVwap.adx,
    effectiveDualVwap.regime,
    effectiveDualVwap.reason,
    marketSignal?.orbStatus,
    marketSignal?.orbHigh,
    marketSignal?.orbLow,
  ]);

  const isStraddleOverridden =
    effectiveStraddleMonitor?.straddleState === "DECAYING" &&
    (Boolean(effectiveStraddleMonitor.writerTrapOverride) ||
      Boolean(effectiveStraddleMonitor.trendOverride) ||
      effectiveStraddleMonitor.isBlocked === false);

  const straddleTone =
    effectiveStraddleMonitor?.straddleState === "EXPANDING"
      ? { bg: "rgba(32, 201, 151, 0.16)", fg: "#20c997", border: "rgba(32, 201, 151, 0.45)" }
      : isStraddleOverridden
        ? { bg: "rgba(245, 159, 0, 0.18)", fg: "#ffd43b", border: "rgba(245, 159, 0, 0.5)" }
        : effectiveStraddleMonitor?.straddleState === "DECAYING"
          ? { bg: "rgba(224, 49, 49, 0.18)", fg: "#ff8787", border: "rgba(224, 49, 49, 0.45)" }
          : { bg: "rgba(134, 142, 150, 0.15)", fg: "#adb5bd", border: "#495057" };

  const changePcr = useMemo(() => {
    let peDeltaOi = 0;
    let ceDeltaOi = 0;
    for (const row of rows) {
      const delta = row.day_delta_oi;
      if (typeof delta !== "number" || !Number.isFinite(delta)) continue;
      if (row.optionType === "PE") peDeltaOi += delta;
      else if (row.optionType === "CE") ceDeltaOi += delta;
    }
    const ratio = ceDeltaOi > 0 && peDeltaOi >= 0 ? peDeltaOi / ceDeltaOi : null;
    return { peDeltaOi, ceDeltaOi, ratio };
  }, [rows]);

  const pcrTone =
    changePcr.ratio !== null && changePcr.ratio >= 1.1
      ? { bg: "rgba(32, 201, 151, 0.16)", fg: "#20c997", border: "rgba(32, 201, 151, 0.45)" }
      : changePcr.ratio !== null && changePcr.ratio <= 0.8
        ? { bg: "rgba(224, 49, 49, 0.18)", fg: "#ff8787", border: "rgba(224, 49, 49, 0.45)" }
        : { bg: "rgba(134, 142, 150, 0.15)", fg: "#adb5bd", border: "#495057" };

  const pcrTooltip = `Intraday Change PCR (currently received strikes, not full exchange chain) | PE ΔOI: ${Math.round(changePcr.peDeltaOi).toLocaleString()} | CE ΔOI: ${Math.round(changePcr.ceDeltaOi).toLocaleString()}`;

  const maxPainStrike = useMemo(() => calculateMaxPain(rows), [rows]);

  const maxPainTooltip =
    maxPainStrike === null
      ? "Max Pain: waiting for valid OI across tracked strikes (ATM ± N, not full exchange chain)"
      : spotPrice !== null && Number.isFinite(spotPrice)
        ? (() => {
            const diff = maxPainStrike - spotPrice;
            const sign = diff > 0 ? "+" : "";
            return `Max Pain: ${maxPainStrike} (${sign}${diff.toFixed(1)} pts vs Spot) | Scope: All tracked strikes (not full chain)`;
          })()
        : `Max Pain: ${maxPainStrike} | Scope: All tracked strikes (not full chain)`;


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
    <ErrorBoundary name="OI Cockpit">
    <div
      style={{
        minHeight: "100vh",
        backgroundColor: "#121417",
        fontFamily: "system-ui, sans-serif",
        boxSizing: "border-box",
      }}
    >
      {/* =====================================================
          STICKY TOP EXECUTION BAR
      ===================================================== */}

      <div className="sticky-top-bar" ref={topBarRef}>
        <div className="sticky-top-bar-inner">
          {/* Left: Brand, Spot, Sniper Decision, Contract, Straddle */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "4px 5px",
              flexWrap: "wrap",
              minWidth: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span
                style={{
                  fontSize: 15,
                  fontWeight: 800,
                  color: "#e9ecef",
                  letterSpacing: 0.2,
                }}
              >
                NIFTY OI
              </span>

              {(() => {
                const isFeedClosed =
                  isMarketClosedOrPost ||
                  (dataFreshness.status as string) === "CLOSED";
                const topBarDotColor = isFeedClosed
                  ? "#94a3b8"
                  : status === "closed" ||
                      status === "error" ||
                      dataFreshness.status === "STALE"
                    ? "#e74c3c"
                    : status === "connecting" || dataFreshness.status === "AGING"
                      ? "#f0ad4e"
                      : marketSession?.isLive && dataFreshness.status === "FRESH"
                        ? "#2ecc71"
                        : STATUS_COLORS[status] ?? "#868e96";
                const topBarDotTitle = isFeedClosed
                  ? "Feed paused (market closed)"
                  : `WebSocket feed: ${status} · Data: ${dataFreshness.status}`;
                return (
                  <span
                    title={topBarDotTitle}
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: "50%",
                      backgroundColor: topBarDotColor,
                      display: "inline-block",
                    }}
                  />
                );
              })()}

              <span
                title={marketSession?.description ?? "Checking market session..."}
                style={{
                  padding: "2px 6px",
                  borderRadius: 999,
                  fontSize: 10,
                  fontWeight: 800,
                  letterSpacing: 0.4,
                  backgroundColor: marketSession?.isClosed
                    ? "rgba(245, 159, 0, 0.14)"
                    : marketSession?.isLive
                      ? "rgba(32, 201, 151, 0.16)"
                      : "rgba(134, 142, 150, 0.15)",
                  color: marketSession?.isClosed
                    ? "#f59f00"
                    : marketSession?.isLive
                      ? "#20c997"
                      : marketSessionColor,
                  border: `1px solid ${
                    marketSession?.isClosed
                      ? "rgba(245, 159, 0, 0.38)"
                      : marketSession?.isLive
                        ? "rgba(32, 201, 151, 0.45)"
                        : "#495057"
                  }`,
                }}
              >
                {marketSession?.isClosed
                  ? "CLOSED"
                  : marketSession?.isLive
                    ? "LIVE"
                    : `${marketSessionSymbol} ${marketSession?.label ?? "CHECKING"}`}
              </span>
            </div>

            {/* Live NIFTY Spot */}
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "2px 7px",
                borderRadius: 6,
                backgroundColor: "#1a1d21",
                border: "1px solid #2b2f33",
                fontSize: 13,
              }}
            >
              <span style={{ color: "#868e96", fontWeight: 600 }}>Spot</span>
              <strong className="tabular-nums" style={{ color: "#f8f9fa" }}>
                {spotPrice !== null ? spotPrice.toFixed(2) : "--"}
              </strong>
              {dayChange !== null && dayChangePct !== null ? (
                <span
                  className="tabular-nums"
                  style={{
                    color: dayChange >= 0 ? "#75b798" : "#ea868f",
                    fontWeight: 700,
                    fontSize: 12,
                  }}
                >
                  {dayChange >= 0 ? "+" : ""}
                  {dayChange.toFixed(2)} ({dayChange >= 0 ? "+" : ""}
                  {dayChangePct.toFixed(2)}%)
                </span>
              ) : (
                spotChange !== null && (
                  <span className="tabular-nums" style={{ color: spotDirectionColor, fontWeight: 700, fontSize: 12 }}>
                    {spotChange > 0 ? "+" : ""}
                    {spotChange.toFixed(2)} {spotDirectionSymbol}
                  </span>
                )
              )}
            </div>

            {/* Sniper Decision Badge (WAIT vs READY vs DATA NOT READY) */}
            {(() => {
              const isSniperDataNotReady =
                sniperDecision.state === "DATA_NOT_READY" ||
                !dataFreshness.isActionable;
              return (
                <div
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    padding: "2px 8px",
                    borderRadius: 999,
                    fontSize: 12,
                    fontWeight: 800,
                    backgroundColor: isSniperDataNotReady
                      ? "rgba(134, 142, 150, 0.16)"
                      : isSniperReadyNow
                        ? "rgba(32, 201, 151, 0.2)"
                        : "rgba(245, 159, 0, 0.16)",
                    color: isSniperDataNotReady
                      ? "#868e96"
                      : isSniperReadyNow
                        ? "#20c997"
                        : "#f59f00",
                    border: `1px solid ${
                      isSniperDataNotReady
                        ? "#868e96"
                        : isSniperReadyNow
                          ? "#20c997"
                          : "rgba(245, 159, 0, 0.5)"
                    }`,
                  }}
                >
                  <span>Sniper:</span>
                  <span>
                    {isSniperDataNotReady
                      ? "DATA NOT READY"
                      : isSniperReadyNow
                        ? "READY"
                        : "WAIT"}
                  </span>
                  {sniperDecision.direction !== null && (
                    <span
                      style={{
                        color: sniperDecision.direction === "LONG" ? "#20c997" : "#ff8787",
                        fontWeight: 800,
                      }}
                    >
                      ·{" "}
                      {sniperDecision.state === "TRADE_READY" ||
                      sniperDecision.triggerReady
                        ? sniperDecision.direction === "LONG"
                          ? "BUY CE"
                          : "BUY PE"
                        : sniperDecision.direction === "LONG"
                          ? "Leaning CE"
                          : "Leaning PE"}
                    </span>
                  )}
                </div>
              );
            })()}

            {/* Selected Contract */}
            <div
              title={
                contractConflictsWithDecision
                  ? `${
                      sniperDecision.direction === null
                        ? `No confirmed Sniper direction for ${effectiveRecommendedContract?.symbol}`
                        : `Contract (${effectiveRecommendedContract?.symbol}) disagrees with Sniper direction (${sniperDecision.direction})`
                    }${isReversalCooldownActive ? " during reversal cooldown" : ""}`
                  : undefined
              }
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                padding: "2px 7px",
                borderRadius: 6,
                backgroundColor:
                  sniperDecision.state === "TRADE_READY" && effectiveRecommendedContract
                    ? "rgba(16, 185, 129, 0.16)"
                    : "#1a1d21",
                border: isFeedStale
                  ? "1px solid rgba(224, 49, 49, 0.45)"
                  : contractConflictsWithDecision
                    ? "1px solid rgba(245, 159, 0, 0.5)"
                    : sniperDecision.state === "TRADE_READY" && effectiveRecommendedContract
                      ? "1px solid #10b981"
                      : effectiveRecommendedContract
                        ? "1px solid rgba(32, 201, 151, 0.3)"
                        : "1px solid #2b2f33",
                opacity:
                  isFeedStale ||
                  contractConflictsWithDecision ||
                  sniperDecision.state === "TRADE_READY"
                    ? 1
                    : 0.6,
                fontSize: 12,
              }}
            >
              {isFeedStale ? (
                <span style={{ color: "#ff8787", fontWeight: 700 }}>
                  STALE (
                  {dataFreshness.spotFreshness === "STALE" && dataFreshness.optionFreshness === "STALE"
                    ? "Spot & Packet "
                    : dataFreshness.spotFreshness === "STALE"
                      ? "Spot "
                      : "Packet "}
                  {dataFreshness.ageSeconds}s)
                </span>
              ) : contractConflictsWithDecision && effectiveRecommendedContract ? (
                <span style={{ color: "#f59f00", fontWeight: 700 }}>
                  {effectiveRecommendedContract.symbol} · PEND{isReversalCooldownActive ? " (CD)" : ""}
                </span>
              ) : effectiveRecommendedContract ? (
                <>
                  <strong style={{ color: "#f8f9fa" }}>{effectiveRecommendedContract.symbol}</strong>
                  <span
                    style={{
                      color: sniperDecision.state === "TRADE_READY" ? "#34d399" : "#20c997",
                      fontWeight: 700,
                    }}
                  >
                    Entry ₹{effectiveRecommendedContract.entry_price.toFixed(2)}
                  </span>
                  <span
                    style={{
                      color: sniperDecision.state === "TRADE_READY" ? "#fb7185" : "#ff8787",
                      fontWeight: 700,
                    }}
                  >
                    SL ₹{effectiveRecommendedContract.stop_loss.toFixed(2)}
                  </span>
                </>
              ) : (
                <span style={{ color: "#868e96" }}>
                  {isPreOpen ? "Pre-open (09:15 IST)" : "Contract: Awaiting bias"}
                </span>
              )}
            </div>

            {/* ATM Straddle Pill */}
            <div
              title={effectiveStraddleMonitor?.reason ?? "Waiting for ATM straddle data"}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "2px 7px",
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 800,
                backgroundColor: straddleTone.bg,
                color: straddleTone.fg,
                border: `1px solid ${straddleTone.border}`,
              }}
            >
              <span>
                Strad:{" "}
                {isStraddleOverridden
                  ? "DECAYING (OVERRIDDEN)"
                  : (effectiveStraddleMonitor?.straddleState ?? "WARMING_UP")}
              </span>
              {effectiveStraddleMonitor?.netChange !== null &&
              effectiveStraddleMonitor?.netChange !== undefined &&
              effectiveStraddleMonitor?.pctChange !== null &&
              effectiveStraddleMonitor?.pctChange !== undefined ? (
                <span>
                  ({effectiveStraddleMonitor.netChange >= 0 ? "+" : ""}
                  {effectiveStraddleMonitor.netChange.toFixed(2)} /{" "}
                  {effectiveStraddleMonitor.pctChange >= 0 ? "+" : ""}
                  {effectiveStraddleMonitor.pctChange.toFixed(2)}%)
                </span>
              ) : effectiveStraddleMonitor?.combinedAtmPremium != null ? (
                <span>(₹{effectiveStraddleMonitor.combinedAtmPremium.toFixed(2)})</span>
              ) : null}
            </div>

            {/* Intraday Change PCR Pill */}
            <div
              title={pcrTooltip}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "2px 7px",
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 800,
                backgroundColor: pcrTone.bg,
                color: pcrTone.fg,
                border: `1px solid ${pcrTone.border}`,
              }}
            >
              <span className="tabular-nums">PCR: {changePcr.ratio !== null ? changePcr.ratio.toFixed(2) : "--"}</span>
            </div>

            {/* Max Pain Pill */}
            <div
              title={maxPainTooltip}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "2px 7px",
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 800,
                backgroundColor: "rgba(134, 142, 150, 0.15)",
                color: "#ced4da",
                border: "1px solid #495057",
              }}
            >
              <span className="tabular-nums">MP: {maxPainStrike !== null ? maxPainStrike : "--"}</span>
            </div>
          </div>

          {/* Right: Today's Signals, Sound Alert & Focus Mode Controls */}
          <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "nowrap", flexShrink: 0, marginLeft: "auto" }}>
            <button
              type="button"
              onClick={() => {
                setJournalOpen((prev) => {
                  const next = !prev;
                  if (next) {
                    void fetchTodayJournal();
                  }
                  return next;
                });
              }}
              title="View today's automatically logged SNIPER READY signals (GET /api/journal)"
              style={{
                padding: "3px 7px",
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 700,
                cursor: "pointer",
                backgroundColor: journalOpen
                  ? "rgba(59, 130, 246, 0.22)"
                  : "#1e293b",
                color: journalOpen || journalEntries.length > 0 ? "#93c5fd" : "#cbd5e1",
                border: `1px solid ${journalOpen ? "#3b82f6" : "#334155"}`,
              }}
            >
              📋 Sig ({journalEntries.length})
            </button>

            <button
              type="button"
              aria-pressed={soundEnabled}
              aria-label={soundEnabled ? "Disable audio alerts" : "Enable audio alerts"}
              onClick={() => {
                const next = !soundEnabled;
                unlockAudioContext();
                setSoundEnabled(next);
                try {
                  window.localStorage.setItem("oi_sound_enabled", String(next));
                } catch {
                  // Ignore storage access errors
                }
                if (next) {
                  void playToggleConfirmChime();
                }
              }}
              title="Toggle two-tone audio alert when SNIPER READY flips to YES during live market hours"
              style={{
                padding: "3px 7px",
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 700,
                cursor: "pointer",
                backgroundColor: soundEnabled
                  ? "rgba(59, 130, 246, 0.18)"
                  : "#1e293b",
                color: soundEnabled ? "#93c5fd" : "#94a3b8",
                border: `1px solid ${soundEnabled ? "rgba(59, 130, 246, 0.55)" : "#334155"}`,
              }}
            >
              {soundEnabled ? "🔔 ON" : "🔇 OFF"}
            </button>

            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                padding: 2,
                borderRadius: 999,
                backgroundColor: "#1e293b",
                border: "1px solid #334155",
                gap: 2,
              }}
            >
              <button
                type="button"
                aria-pressed={focusMode}
                title="Focus Mode — streamlined execution view with compact option chain"
                onClick={() => {
                  unlockAudioContext();
                  setFocusMode(true);
                  try {
                    window.localStorage.setItem("oi_focus_mode", "true");
                  } catch {
                    // Ignore storage access errors
                  }
                }}
                style={{
                  padding: "3px 7px",
                  borderRadius: 999,
                  border: "none",
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: "pointer",
                  backgroundColor: focusMode ? "rgba(59, 130, 246, 0.25)" : "transparent",
                  color: focusMode ? "#e2e8f0" : "#94a3b8",
                }}
              >
                Focus
              </button>

              <button
                type="button"
                aria-pressed={!focusMode}
                title="Diagnostics Mode — full 14-column chain, ATR thresholds, agreement legs, and debug panels"
                onClick={() => {
                  unlockAudioContext();
                  setFocusMode(false);
                  try {
                    window.localStorage.setItem("oi_focus_mode", "false");
                  } catch {
                    // Ignore storage access errors
                  }
                }}
                style={{
                  padding: "3px 7px",
                  borderRadius: 999,
                  border: "none",
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: "pointer",
                  backgroundColor: !focusMode ? "rgba(59, 130, 246, 0.25)" : "transparent",
                  color: !focusMode ? "#e2e8f0" : "#94a3b8",
                }}
              >
                Diagnostics
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="cockpit-main">

      {/* =====================================================
          TODAY'S SIGNALS JOURNAL DRAWER
      ===================================================== */}

      {journalOpen && (
        <div
          style={{
            marginBottom: 14,
            padding: "12px 14px",
            borderRadius: 10,
            border: "1px solid rgba(116, 192, 252, 0.45)",
            backgroundColor: "#14181d",
            boxShadow: "0 6px 20px rgba(0, 0, 0, 0.35)",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 10,
              marginBottom: 10,
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <strong style={{ fontSize: 13, color: "#f8f9fa", letterSpacing: 0.4 }}>
                TODAY'S SIGNALS ({journalEntries.length})
              </strong>
              <span style={{ fontSize: 11, color: "#868e96" }}>
                Auto-logged SNIPER READY entries from trade_journal.csv
              </span>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <button
                type="button"
                onClick={() => void fetchTodayJournal()}
                disabled={journalLoading}
                style={{
                  padding: "3px 9px",
                  borderRadius: 6,
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: journalLoading ? "wait" : "pointer",
                  backgroundColor: "#1f2937",
                  color: "#74c0fc",
                  border: "1px solid #374151",
                }}
              >
                {journalLoading ? "Refreshing…" : "Refresh"}
              </button>
              <button
                type="button"
                onClick={() => setJournalOpen(false)}
                style={{
                  padding: "3px 9px",
                  borderRadius: 6,
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: "pointer",
                  backgroundColor: "#1f2937",
                  color: "#adb5bd",
                  border: "1px solid #374151",
                }}
              >
                Close
              </button>
            </div>
          </div>

          {journalError ? (
            <div style={{ fontSize: 12, color: "#ff8787" }}>
              Could not load today's journal: {journalError}
            </div>
          ) : journalEntries.length === 0 ? (
            <div style={{ fontSize: 12, color: "#868e96" }}>
              No SNIPER READY signals logged yet today.
            </div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: 12,
                  color: "#e9ecef",
                }}
              >
                <thead>
                  <tr style={{ borderBottom: "1px solid #2b2f33", color: "#868e96", textAlign: "left" }}>
                    <th style={{ padding: "6px 8px" }}>Time</th>
                    <th style={{ padding: "6px 8px" }}>Contract</th>
                    <th style={{ padding: "6px 8px" }}>Entry</th>
                    <th style={{ padding: "6px 8px" }}>SL</th>
                    <th style={{ padding: "6px 8px" }}>T1</th>
                    <th style={{ padding: "6px 8px" }}>ADX</th>
                    <th style={{ padding: "6px 8px" }}>RVOL</th>
                    <th style={{ padding: "6px 8px" }}>Score</th>
                  </tr>
                </thead>
                <tbody>
                  {journalEntries
                    .slice()
                    .reverse()
                    .map((entry, idx) => {
                      const istTime = entry.timestamp_ist
                        ? new Date(entry.timestamp_ist).toLocaleTimeString("en-IN", {
                            timeZone: "Asia/Kolkata",
                            hour: "2-digit",
                            minute: "2-digit",
                            second: "2-digit",
                          })
                        : "—";
                      const dirColor =
                        entry.direction === "BULLISH"
                          ? "#20c997"
                          : entry.direction === "BEARISH"
                            ? "#ff8787"
                            : "#adb5bd";
                      return (
                        <tr
                          key={`${entry.timestamp_ist}-${entry.symbol}-${idx}`}
                          style={{ borderBottom: "1px solid #212529" }}
                        >
                          <td style={{ padding: "6px 8px", whiteSpace: "nowrap", color: "#adb5bd" }}>
                            {istTime}
                          </td>
                          <td style={{ padding: "6px 8px", whiteSpace: "nowrap" }}>
                            <strong style={{ color: dirColor }}>{entry.symbol || "—"}</strong>{" "}
                            {entry.moneyness && (
                              <span style={{ fontSize: 10, color: "#868e96" }}>
                                ({entry.moneyness})
                              </span>
                            )}
                          </td>
                          <td style={{ padding: "6px 8px", fontWeight: 700, color: "#20c997" }}>
                            {entry.entry_price !== null ? `₹${entry.entry_price.toFixed(2)}` : "—"}
                          </td>
                          <td style={{ padding: "6px 8px", fontWeight: 700, color: "#ff8787" }}>
                            {entry.stop_loss !== null ? `₹${entry.stop_loss.toFixed(2)}` : "—"}
                          </td>
                          <td style={{ padding: "6px 8px", fontWeight: 700, color: "#69db7c" }}>
                            {entry.target_1 !== null ? `₹${entry.target_1.toFixed(2)}` : "—"}
                          </td>
                          <td style={{ padding: "6px 8px" }}>
                            {entry.adx !== null ? entry.adx.toFixed(1) : "—"}
                          </td>
                          <td style={{ padding: "6px 8px" }}>
                            {entry.rvol !== null ? `${entry.rvol.toFixed(2)}x` : "—"}
                          </td>
                          <td style={{ padding: "6px 8px", whiteSpace: "nowrap" }}>
                            {entry.quality_score != null
                              ? `${entry.quality_score.toFixed(0)}${
                                  entry.agreement_count != null
                                    ? ` (${entry.agreement_count}/8)`
                                    : ""
                                }`
                              : "—"}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* =====================================================
          MARKET SESSION & COMPACT META STRIP
      ===================================================== */}

      {marketSession && (isMarketClosedOrPost || isPreOpen || !focusMode) && (

        <div
          style={{
            marginBottom: 14,
            padding:
              "8px 12px",
            borderRadius: 8,
            border:
              "1px solid #343a40",
            backgroundColor:
              "#17191c",
            color:
              "#adb5bd",
            fontSize: 12,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <div>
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
              <span> Latest available market snapshot is shown; live OI signal generation is paused.</span>
            )}
          </div>

          <div style={{ fontSize: 11, color: "#868e96", whiteSpace: "nowrap" }}>
            {atmStrike !== null ? `ATM: ${atmStrike} · ` : ""}
            {lastUpdate !== null
              ? `Updated ${new Date(lastUpdate * 1000).toLocaleTimeString()}`
              : "Waiting for tick"}
          </div>
        </div>

      )}

      {/* =====================================================
          2-COLUMN DESKTOP COCKPIT GRID
      ===================================================== */}

      <div className="cockpit-grid">

        {/* -------------------------------------------------
            LEFT COLUMN: DECISION, PRICE ACTION, READINESS
        ------------------------------------------------- */}
        <div className="cockpit-left">

      {/* =====================================================
          STEP 39 & 40 — SNIPER DECISION & VOLATILITY PANEL
      ===================================================== */}

      <ErrorBoundary name="Sniper Decision Panel">
        <SniperDecisionPanel
          decision={sniperDecision}
          priceAction={priceAction}
          dataFreshness={dataFreshness}
          brokerLagActive={brokerLagActive}
          signalPersistence={updatedPersistence}
          signalQuality={signalQuality}
          executionPlan={sniperExecutionPlan}
          optionPlan={sniperOptionExecutionPlan}
          recommendedContract={effectiveRecommendedContract}
          optionRows={rows}
          marketClosed={isMarketClosedOrPost}
          focusMode={focusMode}
        />
      </ErrorBoundary>

      {/* =====================================================
          PRICE ACTION CONFIRMATION
      ===================================================== */}

      <div
        style={{
          marginBottom: 0,
          padding: "12px 14px",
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
              color: isMarketClosedOrPost
                ? "#94a3b8"
                : priceAction.marketRegime === "TRENDING"
                  ? "#75b798"
                  : priceAction.marketRegime === "SIDEWAYS"
                    ? "#f0ad4e"
                    : "#adb5bd",
              fontWeight: 600,
            }}
          >
            Regime:{" "}
            {isMarketClosedOrPost ? "PAUSED" : priceAction.marketRegime}
          </span>

          {/* ATM Straddle Decay Check (Chop Filter) */}
          <span
            title={
              effectiveStraddleMonitor?.reason ??
              "Waiting for ATM CE + PE straddle premium data."
            }
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              color: "#adb5bd",
            }}
          >
            ATM Straddle:{" "}
            <span
              style={{
                fontSize: 11,
                padding: "2px 8px",
                borderRadius: 999,
                fontWeight: 800,
                backgroundColor:
                  effectiveStraddleMonitor?.straddleState === "EXPANDING"
                    ? "rgba(32, 201, 151, 0.16)"
                    : effectiveStraddleMonitor?.straddleState === "DECAYING"
                      ? "rgba(224, 49, 49, 0.18)"
                      : "rgba(134, 142, 150, 0.15)",
                color:
                  effectiveStraddleMonitor?.straddleState === "EXPANDING"
                    ? "#20c997"
                    : effectiveStraddleMonitor?.straddleState === "DECAYING"
                      ? "#ff8787"
                      : "#adb5bd",
                border: `1px solid ${
                  effectiveStraddleMonitor?.straddleState === "EXPANDING"
                    ? "rgba(32, 201, 151, 0.45)"
                    : effectiveStraddleMonitor?.straddleState === "DECAYING"
                      ? "rgba(224, 49, 49, 0.45)"
                      : "#495057"
                }`,
              }}
            >
              {effectiveStraddleMonitor?.straddleState ?? "WARMING_UP"}
              {effectiveStraddleMonitor?.netChange !== null &&
              effectiveStraddleMonitor?.netChange !== undefined &&
              effectiveStraddleMonitor?.pctChange !== null &&
              effectiveStraddleMonitor?.pctChange !== undefined
                ? ` (${effectiveStraddleMonitor.netChange >= 0 ? "+" : ""}${effectiveStraddleMonitor.netChange.toFixed(2)} pts / ${effectiveStraddleMonitor.pctChange >= 0 ? "+" : ""}${effectiveStraddleMonitor.pctChange.toFixed(2)}%)`
                : effectiveStraddleMonitor?.combinedAtmPremium != null
                  ? ` (₹${effectiveStraddleMonitor.combinedAtmPremium.toFixed(2)})`
                  : ""}
            </span>
          </span>

          {/* Opening Range Breakout (ORB 09:15-09:30 IST) */}
          <span
            title="Opening Range (09:15-09:30 IST) High / Low & Breakout Status"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              color: "#adb5bd",
            }}
          >
            ORB:{" "}
            <span
              style={{
                fontSize: 11,
                padding: "2px 8px",
                borderRadius: 999,
                fontWeight: 800,
                backgroundColor:
                  marketSignal?.orbStatus === "ABOVE_ORB_HIGH"
                    ? "rgba(32, 201, 151, 0.16)"
                    : marketSignal?.orbStatus === "BELOW_ORB_LOW"
                      ? "rgba(224, 49, 49, 0.18)"
                      : marketSignal?.orbStatus === "INSIDE_ORB"
                        ? "rgba(245, 159, 0, 0.14)"
                        : "rgba(134, 142, 150, 0.15)",
                color:
                  marketSignal?.orbStatus === "ABOVE_ORB_HIGH"
                    ? "#20c997"
                    : marketSignal?.orbStatus === "BELOW_ORB_LOW"
                      ? "#ff8787"
                      : marketSignal?.orbStatus === "INSIDE_ORB"
                        ? "#fcc419"
                        : "#adb5bd",
                border: `1px solid ${
                  marketSignal?.orbStatus === "ABOVE_ORB_HIGH"
                    ? "rgba(32, 201, 151, 0.45)"
                    : marketSignal?.orbStatus === "BELOW_ORB_LOW"
                      ? "rgba(224, 49, 49, 0.45)"
                      : marketSignal?.orbStatus === "INSIDE_ORB"
                        ? "rgba(245, 159, 0, 0.45)"
                        : "#495057"
                }`,
              }}
            >
              {marketSignal?.orbHigh != null && marketSignal?.orbLow != null
                ? `${marketSignal.orbHigh.toFixed(1)} / ${marketSignal.orbLow.toFixed(1)} · ${marketSignal.orbStatus ?? "FORMING"}`
                : marketSignal?.orbStatus ?? "FORMING"}
            </span>
          </span>

          {/* Pre-Breakout Coil Tag */}
          {marketSignal?.preBreakoutCoil && (
            <span
              title="Tight 15M range (< 22 pts) with active writer unwinding/squeeze while ATM Straddle stopped decaying"
              style={{
                display: "inline-flex",
                alignItems: "center",
                fontSize: 11,
                padding: "2px 9px",
                borderRadius: 999,
                fontWeight: 800,
                backgroundColor: "rgba(252, 196, 25, 0.18)",
                color: "#fcc419",
                border: "1px solid #fcc419",
                boxShadow: "0 0 8px rgba(252, 196, 25, 0.25)",
              }}
            >
              ⚡ COILED · WATCH BREAKOUT
            </span>
          )}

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

          {/* Spot ATR & Volatility + High/Low/Breakout/Samples (Diagnostics only) */}
          {!focusMode && (
            <>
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

              <span style={{ color: "#adb5bd" }}>
                Recent High:{" "}
                <strong style={{ color: "#e9ecef" }}>
                  {priceAction.recentHigh !== null
                    ? priceAction.recentHigh.toFixed(2)
                    : "--"}
                </strong>
              </span>

              {/* Recent Low */}

              <span style={{ color: "#adb5bd" }}>
                Recent Low:{" "}
                <strong style={{ color: "#e9ecef" }}>
                  {priceAction.recentLow !== null
                    ? priceAction.recentLow.toFixed(2)
                    : "--"}
                </strong>
              </span>

              {/* Breakout */}

              <span
                style={{
                  color: priceAction.breakout ? "#75b798" : "#868e96",
                  fontWeight: 600,
                }}
              >
                Breakout: {priceAction.breakout ? "YES" : "NO"}
              </span>

              {/* Breakdown */}

              <span
                style={{
                  color: priceAction.breakdown ? "#ea868f" : "#868e96",
                  fontWeight: 600,
                }}
              >
                Breakdown: {priceAction.breakdown ? "YES" : "NO"}
              </span>

              {/* Samples */}

              <span style={{ color: "#adb5bd" }}>
                Samples: <strong style={{ color: "#e9ecef" }}>{priceHistory.length}</strong>
              </span>
            </>
          )}

        </div>

      </div>

      {/* =====================================================
          TRADE READINESS (LEFT COLUMN)
      ===================================================== */}

      <TradeReadiness
        rows={rows}
        overallBias={overall.bias}
        marketState={overall.marketState}
        confidence={overall.confidence}
        atmStrike={atmStrike}
        priceAction={priceAction}
        snapshotLabel={snapshotLabel}
        sniperReady={sniperDecision.triggerReady}
        marketClosed={isMarketClosedOrPost || isPreOpen}
        isStale={Boolean(dataFreshness && !dataFreshness.isActionable)}
        dualVwapPass={
          effectiveDualVwap.status === "PASS" ||
          isEarlyMomentumSidewaysBypass({
            dualVwap: effectiveDualVwap,
            agreementState: sniperAgreement?.state ?? null,
            qualityScore: sniperQuality?.score ?? null,
            triggerReady: Boolean(sniperTrigger?.triggerReady),
          })
        }
        straddleBlocked={Boolean(effectiveStraddleMonitor?.isBlocked)}
        entryCutoffBlocked={Boolean(effectiveDualVwap.entryCutoffBlocked || isPastEntryCutoff)}
      />

        </div>

        {/* -------------------------------------------------
            RIGHT COLUMN: LIVE OPTION CHAIN & HISTORY LOOKUP
        ------------------------------------------------- */}
        <div className="cockpit-right">

      {/* =====================================================
          LIVE OPTION CHAIN
      ===================================================== */}

      <div
        style={{
          backgroundColor: "#1a1d21",
          borderRadius: 8,
          border: "1px solid #2b2f33",
          overflow: "hidden",
        }}
      >

        <OiTable
          rows={rows}
          recommendedContract={effectiveRecommendedContract}
          spotPrice={spotPrice}
          atmStrike={atmStrike}
          focusMode={focusMode}
          marketClosed={isMarketClosedOrPost}
        />

      </div>

      {/* =====================================================
          HISTORY LOOKUP
      ===================================================== */}

      <HistoryPanel
        history={priceHistory}
        atmStrike={atmStrike}
        recommendedContract={effectiveRecommendedContract}
      />

        </div>

      </div>

      {/* =====================================================
          DIAGNOSTICS MODE ONLY: SECONDARY DIAGNOSTIC PANELS
      ===================================================== */}

      {!focusMode && (
        <div style={{ marginTop: 20 }}>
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
            lastMarketTimestamp={lastReceivedAtSec ?? lastUpdate}
            backendTimestamp={lastUpdate}
            marketClosed={isMarketClosedOrPost || isPreOpen}
          />

          <OverallNiftyBias
            rows={rows}
            atmStrike={atmStrike}
          />

          <DataReadiness marketClosed={isMarketClosedOrPost} />

          {/* SIGNAL QUALITY & SNIPER QUALIFICATION */}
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
        </div>
      )}

      </div>

    </div>
    </ErrorBoundary>
  );
}




