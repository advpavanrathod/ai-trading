import { useEffect, useRef, useState } from "react";
import type {
  SnapshotMessage,
  TickMessage,
  OiRow,
  MarketSignal,
  DualVwapConfirmation,
  StraddleMonitor,
  RecommendedContract,
} from "../types";
import { WS_URL } from "../config";

type ConnectionStatus =
  | "connecting"
  | "open"
  | "closed"
  | "error";

export type SpotPriceSample = {
  timestamp: number;
  price: number;
};

const DEBUG_WS_LOGS =
  import.meta.env.VITE_DEBUG_LOGS === "true";

function wsDebugLog(...args: unknown[]) {
  if (DEBUG_WS_LOGS) {
    // eslint-disable-next-line no-console
    console.log(...args);
  }
}

function wsDebugWarn(...args: unknown[]) {
  if (DEBUG_WS_LOGS) {
    // eslint-disable-next-line no-console
    console.warn(...args);
  }
}

const RECONNECT_BASE_DELAY_MS = 2000;
const RECONNECT_MAX_DELAY_MS = 15_000;
const RECONNECT_JITTER_MS = 500;
const WS_IDLE_CHECK_INTERVAL_MS = 10_000;
const WS_IDLE_TIMEOUT_MS = 45_000;
const MAX_PRICE_HISTORY = 1200;

function computeNextReconnectDelay(attempt: number): number {
  const expDelay = Math.min(
    RECONNECT_MAX_DELAY_MS,
    RECONNECT_BASE_DELAY_MS * Math.pow(2, attempt)
  );
  const jitter = Math.floor(Math.random() * RECONNECT_JITTER_MS);
  return Math.min(RECONNECT_MAX_DELAY_MS + RECONNECT_JITTER_MS, expDelay + jitter);
}

/**
 * Runtime-safe numeric validation.
 */
function isFiniteNumber(
  value: unknown
): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value)
  );
}

/**
 * Validate one backend history sample.
 */
function isValidSpotSample(
  value: unknown
): value is SpotPriceSample {
  if (
    value === null ||
    typeof value !== "object"
  ) {
    return false;
  }

  const item =
    value as Record<string, unknown>;

  return (
    isFiniteNumber(item.timestamp) &&
    isFiniteNumber(item.price)
  );
}

/**
 * Convert backend history into a clean,
 * chronological frontend history.
 *
 * The backend is authoritative.
 * We do NOT append the current tick here.
 */
function normalizeSpotHistory(
  history: unknown
): SpotPriceSample[] {
  if (!Array.isArray(history)) {
    return [];
  }

  const valid = history
    .filter(isValidSpotSample)
    .map((item) => ({
      timestamp: item.timestamp,
      price: item.price,
    }))
    .sort(
      (a, b) =>
        a.timestamp - b.timestamp
    );

  /**
   * Remove duplicate timestamps.
   *
   * This protects the price-action engine from
   * duplicated backend samples while preserving
   * the latest value for a timestamp.
   */
  const deduped: SpotPriceSample[] = [];

  for (const item of valid) {
    const previous =
      deduped[deduped.length - 1];

    if (
      previous &&
      previous.timestamp === item.timestamp
    ) {
      deduped[
        deduped.length - 1
      ] = item;
    } else {
      deduped.push(item);
    }
  }

  return deduped.slice(
    -MAX_PRICE_HISTORY
  );
}

const IST_OFFSET_SECONDS = 5.5 * 3600;

function getIstDateKey(timestampSec: number): string {
  return new Date((timestampSec + IST_OFFSET_SECONDS) * 1000)
    .toISOString()
    .slice(0, 10);
}

/**
 * Merge a trailing backend history slice into existing frontend history,
 * keeping it chronologically sorted, deduplicated, and capped at MAX_PRICE_HISTORY.
 * Replaces outright only if incoming is empty or clearly belongs to a new session.
 */
function mergeSpotHistory(
  prev: SpotPriceSample[],
  incoming: SpotPriceSample[]
): SpotPriceSample[] {
  if (incoming.length === 0 || prev.length === 0) {
    return incoming;
  }

  const prevFirst = prev[0];
  const prevLast = prev[prev.length - 1];
  const incomingLast = incoming[incoming.length - 1];

  const isNewSession =
    getIstDateKey(incomingLast.timestamp) !== getIstDateKey(prevLast.timestamp) ||
    incomingLast.timestamp < prevFirst.timestamp;

  if (isNewSession) {
    return incoming;
  }

  const combined = [...prev, ...incoming].sort(
    (a, b) => a.timestamp - b.timestamp
  );

  const deduped: SpotPriceSample[] = [];
  for (const item of combined) {
    const previous = deduped[deduped.length - 1];
    if (previous && previous.timestamp === item.timestamp) {
      deduped[deduped.length - 1] = item;
    } else {
      deduped.push(item);
    }
  }

  return deduped.slice(-MAX_PRICE_HISTORY);
}

export function useOiSocket(isMarketLive = false) {
  const [rows, setRows] =
    useState<OiRow[]>([]);

  const [atmStrike, setAtmStrike] =
    useState<number | null>(null);

  const [marketSignal, setMarketSignal] =
    useState<MarketSignal | null>(null);

  const [dualVwapConfirmation, setDualVwapConfirmation] =
    useState<DualVwapConfirmation | null>(null);

  const [straddleMonitor, setStraddleMonitor] =
    useState<StraddleMonitor | null>(null);

  const [recommendedContract, setRecommendedContract] =
    useState<RecommendedContract | null>(null);

  // ============================================================
  // LIVE NIFTY PRICE
  // ============================================================

  const [spotPrice, setSpotPrice] =
    useState<number | null>(null);

  const [prevClose, setPrevClose] =
    useState<number | null>(null);

  const [spotTimestamp, setSpotTimestamp] =
    useState<number | null>(null);

  const [brokerLagActive, setBrokerLagActive] =
    useState<boolean>(false);

  const [previousSpotPrice, setPreviousSpotPrice] =
    useState<number | null>(null);

  const [priceHistory, setPriceHistory] =
    useState<SpotPriceSample[]>([]);

  const [lastUpdate, setLastUpdate] =
    useState<number | null>(null);

  const [lastReceivedAtSec, setLastReceivedAtSec] =
    useState<number | null>(null);

  const [snapshotSeq, setSnapshotSeq] =
    useState<number>(0);

  const [status, setStatus] =
    useState<ConnectionStatus>(
      "connecting"
    );

  // ============================================================
  // REFS
  // ============================================================

  const wsRef =
    useRef<WebSocket | null>(null);

  const reconnectTimerRef =
    useRef<number | null>(null);

  const reconnectAttemptRef =
    useRef(0);

  const cancelledRef =
    useRef(false);

  /**
   * Authoritative previous broker tick.
   */
  const previousSpotRef =
    useRef<number | null>(null);

  /**
   * Latest broker tick.
   */
  const latestSpotRef =
    useRef<number | null>(null);

  /**
   * Number of valid snapshots processed.
   */
  const tickCountRef =
    useRef(0);

  /**
   * Client-side monotonic receipt timestamp (ms) for stale detection.
   */
  const lastReceivedAtMsRef =
    useRef<number>(0);

  /**
   * Prevent processing the same backend
   * history snapshot unnecessarily.
   */
  const lastHistorySignatureRef =
    useRef<string>("");

  /**
   * Protect against an old websocket callback
   * updating state after a reconnect.
   */
  const socketGenerationRef =
    useRef(0);

  // ============================================================
  // CONNECT
  // ============================================================

  useEffect(() => {
    cancelledRef.current = false;

    const generation =
      ++socketGenerationRef.current;

    const connect = () => {
      if (cancelledRef.current) {
        return;
      }

      /**
       * Do not create a second connection if
       * an active connection already exists.
       */
      const existing =
        wsRef.current;

      if (
        existing &&
        (
          existing.readyState ===
            WebSocket.OPEN ||
          existing.readyState ===
            WebSocket.CONNECTING
        )
      ) {
        return;
      }

      setStatus("connecting");

      wsDebugLog(
        "[OI WS] Connecting:",
        WS_URL
      );

      const ws =
        new WebSocket(WS_URL);

      wsRef.current = ws;

      // ========================================================
      // OPEN
      // ========================================================

      ws.onopen = () => {
        if (
          cancelledRef.current ||
          generation !==
            socketGenerationRef.current
        ) {
          return;
        }

        setStatus("open");
        reconnectAttemptRef.current = 0;
        lastReceivedAtMsRef.current = Date.now();
        lastHistorySignatureRef.current = "";

        wsDebugLog(
          "[OI WS] CONNECTED:",
          WS_URL
        );
      };

      // ========================================================
      // MESSAGE
      // ========================================================

      ws.onmessage = (event) => {
        if (
          cancelledRef.current ||
          generation !==
            socketGenerationRef.current
        ) {
          return;
        }

        try {
          if (
            typeof event.data !==
            "string"
          ) {
            wsDebugWarn(
              "[OI WS] Ignoring non-string message."
            );

            return;
          }

          const rawMsg =
            JSON.parse(
              event.data
            ) as SnapshotMessage | TickMessage;

          // ======================================================
          // FAST LIGHTWEIGHT TICK DELTA FRAME (<= 40ms)
          // Patch spotPrice, spotTimestamp, lastUpdate, and changed
          // row LTPs synchronously with zero engine overhead.
          // ======================================================

          if (
            rawMsg &&
            rawMsg.type === "tick"
          ) {
            const receivedMs = Date.now();
            lastReceivedAtMsRef.current = receivedMs;
            setLastReceivedAtSec(receivedMs / 1000);

            const tickTs = isFiniteNumber(rawMsg.timestamp)
              ? rawMsg.timestamp
              : receivedMs / 1000;
            setLastUpdate(tickTs);

            if (
              isFiniteNumber(rawMsg.spotTimestamp) &&
              rawMsg.spotTimestamp > 0
            ) {
              setSpotTimestamp(rawMsg.spotTimestamp);
            }

            if (isFiniteNumber(rawMsg.spotPrice)) {
              const incomingSpot = rawMsg.spotPrice;
              const prev = previousSpotRef.current;
              if (incomingSpot !== prev) {
                if (prev !== null) {
                  setPreviousSpotPrice(prev);
                }
                previousSpotRef.current = incomingSpot;
                latestSpotRef.current = incomingSpot;
                tickCountRef.current += 1;
              }
              setSpotPrice(incomingSpot);
            }

            const ltps = rawMsg.ltps;
            if (ltps && typeof ltps === "object") {
              setRows((prevRows) => {
                let changed = false;
                const nextRows = prevRows.map((row) => {
                  const strikeKey = Number.isInteger(row.strike)
                    ? String(row.strike)
                    : String(Number(row.strike));
                  const key = `${strikeKey}|${row.optionType}`;
                  const nextLtp = ltps[key];
                  if (isFiniteNumber(nextLtp) && nextLtp !== row.ltp) {
                    changed = true;
                    return { ...row, ltp: nextLtp };
                  }
                  return row;
                });
                return changed ? nextRows : prevRows;
              });
            }

            return;
          }

          const msg = rawMsg as SnapshotMessage;

          wsDebugLog(
            "[FRONTEND WS] PARSED SNAPSHOT",
            {
              type: msg.type,
              timestamp: msg.timestamp,
              spotPrice: msg.spotPrice,
              atmStrike: msg.atmStrike,

              rows: Array.isArray(msg.data)
                ? msg.data.length
                : "NOT_ARRAY",

              spotHistory: Array.isArray(
                msg.spotHistory
              )
                ? msg.spotHistory.length
                : "NOT_ARRAY",
            }
          );

          wsDebugLog(
            "[FRONTEND WS] FIELD CHECK",
            {
              hasSpotPrice:
                typeof msg.spotPrice === "number" &&
                Number.isFinite(msg.spotPrice),

              hasSpotHistory:
                Array.isArray(msg.spotHistory),

              hasData:
                Array.isArray(msg.data),

              historyLength:
                Array.isArray(msg.spotHistory)
                  ? msg.spotHistory.length
                  : 0,

              firstHistory:
                Array.isArray(msg.spotHistory) &&
                msg.spotHistory.length > 0
                  ? msg.spotHistory[0]
                  : null,

              lastHistory:
                Array.isArray(msg.spotHistory) &&
                msg.spotHistory.length > 0
                  ? msg.spotHistory[
                      msg.spotHistory.length - 1
                    ]
                  : null,
            }
          );

          // ======================================================
          // SNAPSHOT VALIDATION
          // ======================================================

          if (
            !msg ||
            msg.type !== "snapshot"
          ) {
            wsDebugWarn(
              "[OI WS] Ignoring unknown message:",
              msg
            );

            return;
          }

          // ======================================================
          // SNAPSHOT TIMESTAMP
          // ======================================================

          const receivedMs = Date.now();
          lastReceivedAtMsRef.current = receivedMs;
          setLastReceivedAtSec(receivedMs / 1000);

          const timestamp =
            isFiniteNumber(
              msg.timestamp
            )
              ? msg.timestamp
              : receivedMs / 1000;

          setLastUpdate(
            timestamp
          );
          setSnapshotSeq((seq) => seq + 1);

          if (
            isFiniteNumber(
              msg.spotTimestamp
            ) &&
            msg.spotTimestamp > 0
          ) {
            setSpotTimestamp(
              msg.spotTimestamp
            );
          }

          if (
            isFiniteNumber(
              msg.prevClose
            ) &&
            msg.prevClose > 0
          ) {
            setPrevClose(
              msg.prevClose
            );
          }

          setBrokerLagActive(
            Boolean(msg.broker_lag_active)
          );

          // ======================================================
          // LIVE NIFTY SPOT
          //
          // Every valid backend snapshot directly updates
          // the live spot state.
          //
          // IMPORTANT:
          // No equality filter.
          // No debounce.
          // No throttle.
          // ======================================================

          const incomingSpot =
            isFiniteNumber(
              msg.spotPrice
            )
              ? msg.spotPrice
              : null;

          if (
            incomingSpot !== null
          ) {
            const previous =
              previousSpotRef.current;

            latestSpotRef.current =
              incomingSpot;

            previousSpotRef.current =
              incomingSpot;

            tickCountRef.current += 1;

            setSpotPrice(
              incomingSpot
            );

            if (
              previous !== null &&
              previous !== incomingSpot
            ) {
              setPreviousSpotPrice(
                previous
              );
            }

            wsDebugLog(
              `[OI WS] FRONTEND NIFTY TICK #${tickCountRef.current}`,
              {
                spot: incomingSpot,
                previous,
                timestamp,
              }
            );
          }

          // ======================================================
          // OPTION CHAIN
          // ======================================================

          if (
            Array.isArray(msg.data)
          ) {
            setRows(
              msg.data as OiRow[]
            );
          } else {
            wsDebugWarn(
              "[OI WS] Snapshot contains no option rows."
            );
          }

          // ======================================================
          // ATM STRIKE
          // ======================================================

          if (
            isFiniteNumber(
              msg.atmStrike
            )
          ) {
            setAtmStrike(
              msg.atmStrike
            );
          }

          // ======================================================
          // BACKEND MARKET SIGNAL
          // ======================================================

          setMarketSignal(
            msg.marketSignal &&
              typeof msg.marketSignal === "object"
              ? msg.marketSignal
              : null
          );

          const incomingDualVwap =
            msg.dualVwapConfirmation ??
            msg.marketSignal?.dualVwapConfirmation ??
            null;
          setDualVwapConfirmation(incomingDualVwap);

          const incomingStraddle =
            msg.straddleMonitor ??
            msg.marketSignal?.straddleMonitor ??
            null;
          setStraddleMonitor(incomingStraddle);

          const effectiveMsgBias =
            msg.marketSignal?.dualVwapConfirmation?.effectiveBias ??
            msg.dualVwapConfirmation?.effectiveBias ??
            msg.marketSignal?.bias;
          const nextRecommended =
            effectiveMsgBias === "NEUTRAL"
              ? null
              : (msg.recommendedContract ??
                msg.marketSignal?.recommendedContract ??
                null);
          setRecommendedContract(nextRecommended);

          // ======================================================
          // BACKEND PRICE HISTORY
          //
          // The backend is authoritative.
          //
          // DO NOT append incomingSpot here.
          //
          // This prevents:
          //
          // backend history
          //       +
          // frontend duplicate tick
          //
          // which previously could distort 1M/5M/15M
          // price-action calculations.
          // ======================================================

          if (
            Array.isArray(
              msg.spotHistory
            )
          ) {
            const backendHistory =
              normalizeSpotHistory(
                msg.spotHistory
              );

            // ----------------------------------------------------
            // HISTORY DIAGNOSTIC
            // ----------------------------------------------------

            if (
              backendHistory.length > 0
            ) {
              const first =
                backendHistory[0];

              const last =
                backendHistory[
                  backendHistory.length - 1
                ];

              const signature =
                `${backendHistory.length}:` +
                `${first.timestamp}:` +
                `${last.timestamp}:` +
                `${last.price}`;

              if (
                signature !==
                lastHistorySignatureRef.current
              ) {
                lastHistorySignatureRef.current =
                  signature;

                const span =
                  last.timestamp -
                  first.timestamp;

                wsDebugLog(
                  "[OI WS] BACKEND HISTORY:",
                  {
                    samples:
                      backendHistory.length,
                    firstTimestamp:
                      first.timestamp,
                    lastTimestamp:
                      last.timestamp,
                    firstPrice:
                      first.price,
                    lastPrice:
                      last.price,
                    spanSeconds:
                      span,
                    has1M:
                      span >= 60,
                    has5M:
                      span >= 300,
                    has15M:
                      span >= 900,
                  }
                );
              }
            }

            // ----------------------------------------------------
            // HISTORY → REACT STATE
            // ----------------------------------------------------

            if (backendHistory.length > 0) {
              wsDebugLog(
                "========== [OI WS] HISTORY TO REACT ==========",
                {
                  length: backendHistory.length,
                  first: backendHistory[0],
                  last:
                    backendHistory[
                      backendHistory.length - 1
                    ],
                }
              );

              setPriceHistory((prev) =>
                mergeSpotHistory(prev, backendHistory)
              );
            } else if (lastHistorySignatureRef.current !== "") {
              lastHistorySignatureRef.current = "";
              setPriceHistory([]);
            }
            
            /**
             * Always publish the backend history.
             *
             * The backend may replace the oldest sample
             * as its rolling buffer advances.
             */

            
          } else {
            wsDebugWarn(
              "[OI WS] Snapshot has no spotHistory."
            );
          }

          // ======================================================
          // COMPLETE SNAPSHOT DIAGNOSTIC
          // ======================================================

          wsDebugLog(
            "[OI WS] SNAPSHOT PROCESSED:",
            {
              timestamp,
              spot:
                incomingSpot,
              rows:
                Array.isArray(
                  msg.data
                )
                  ? msg.data.length
                  : 0,
              history:
                Array.isArray(
                  msg.spotHistory
                )
                  ? msg.spotHistory.length
                  : 0,
              atmStrike:
                isFiniteNumber(
                  msg.atmStrike
                )
                  ? msg.atmStrike
                  : null,
            }
          );
        } catch (error) {
          console.error(
            "[OI WS] Failed to process message:",
            error,
            event.data
          );
        }
      };

      // ========================================================
      // ERROR
      // ========================================================

      ws.onerror = (error) => {
        if (
          cancelledRef.current ||
          generation !==
            socketGenerationRef.current
        ) {
          return;
        }

        console.error(
          "[OI WS] ERROR:",
          error
        );

        setStatus("error");
      };

      // ========================================================
      // CLOSE
      // ========================================================

      ws.onclose = (
        event
      ) => {
        if (
          cancelledRef.current ||
          generation !==
            socketGenerationRef.current
        ) {
          return;
        }

        setStatus("closed");

        console.warn(
          "[OI WS] DISCONNECTED:",
          {
            code:
              event.code,
            reason:
              event.reason,
            wasClean:
              event.wasClean,
          }
        );

        wsRef.current = null;

        if (
          reconnectTimerRef.current ===
          null
        ) {
          const delayMs = computeNextReconnectDelay(
            reconnectAttemptRef.current
          );
          reconnectAttemptRef.current += 1;
          reconnectTimerRef.current =
            window.setTimeout(
              () => {
                reconnectTimerRef.current =
                  null;

                connect();
              },
              delayMs
            );
        }
      };
    };

    // ==========================================================
    // START
    // ==========================================================

    connect();

    // ==========================================================
    // CLEANUP
    // ==========================================================

    return () => {
      cancelledRef.current = true;

      socketGenerationRef.current++;

      if (
        reconnectTimerRef.current !==
        null
      ) {
        window.clearTimeout(
          reconnectTimerRef.current
        );

        reconnectTimerRef.current =
          null;
      }

      const ws =
        wsRef.current;

      wsRef.current = null;

      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;

        if (
          ws.readyState ===
            WebSocket.OPEN ||
          ws.readyState ===
            WebSocket.CONNECTING
        ) {
          ws.close();
        }
      }
    };
  }, []);

  // ============================================================
  // CLIENT-SIDE WS IDLE WATCHDOG
  // ============================================================

  useEffect(() => {
    if (status !== "open" || !isMarketLive) {
      return;
    }

    const watchedSinceMs = Date.now();

    const intervalId = window.setInterval(() => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        return;
      }

      const referenceMs = Math.max(
        lastReceivedAtMsRef.current,
        watchedSinceMs
      );
      const idleMs = Date.now() - referenceMs;
      if (idleMs >= WS_IDLE_TIMEOUT_MS) {
        console.warn(
          `[OI WS] Idle watchdog: no message for ${Math.round(idleMs / 1000)}s during live market hours; forcing reconnect.`
        );
        ws.close();
      }
    }, WS_IDLE_CHECK_INTERVAL_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [status, isMarketLive]);

  // ============================================================
  // RETURN
  // ============================================================

  return {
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
  };
}