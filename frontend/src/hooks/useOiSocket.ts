import { useEffect, useRef, useState } from "react";
import type { SnapshotMessage, OiRow } from "../types";

type ConnectionStatus =
  | "connecting"
  | "open"
  | "closed"
  | "error";

export type SpotPriceSample = {
  timestamp: number;
  price: number;
};

const WS_URL =
  import.meta.env.VITE_WS_URL ??
  "ws://localhost:8000/ws/oi";

const RECONNECT_DELAY_MS = 2000;

// Keep enough history for:
// 1-minute analysis
// 5-minute analysis
// 15-minute analysis
//
// 1200 samples gives a safe buffer for future
// price-action analysis.
const MAX_PRICE_HISTORY = 1200;

export function useOiSocket() {
  // ======================================================
  // OPTION CHAIN
  // ======================================================

  const [rows, setRows] = useState<OiRow[]>([]);

  // ======================================================
  // ATM
  // ======================================================

  const [atmStrike, setAtmStrike] =
    useState<number | null>(null);

  // ======================================================
  // NIFTY SPOT
  // ======================================================

  const [spotPrice, setSpotPrice] =
    useState<number | null>(null);

  const [
    previousSpotPrice,
    setPreviousSpotPrice,
  ] = useState<number | null>(null);

  // ======================================================
  // PRICE HISTORY
  // ======================================================

  const [
    priceHistory,
    setPriceHistory,
  ] = useState<SpotPriceSample[]>([]);

  // ======================================================
  // LAST UPDATE
  // ======================================================

  const [lastUpdate, setLastUpdate] =
    useState<number | null>(null);

  // ======================================================
  // CONNECTION STATUS
  // ======================================================

  const [status, setStatus] =
    useState<ConnectionStatus>("connecting");

  // ======================================================
  // WEBSOCKET REFS
  // ======================================================

  const wsRef =
    useRef<WebSocket | null>(null);

  const reconnectTimerRef =
    useRef<number | null>(null);

  // ======================================================
  // WEBSOCKET EFFECT
  // ======================================================

  useEffect(() => {
    let cancelled = false;

    // ====================================================
    // CONNECT
    // ====================================================

    const connect = () => {
      if (cancelled) {
        return;
      }

      setStatus("connecting");

      console.log(
        "Connecting to OI WebSocket:",
        WS_URL
      );

      const ws = new WebSocket(WS_URL);

      wsRef.current = ws;

      // ==================================================
      // OPEN
      // ==================================================

      ws.onopen = () => {
        if (cancelled) {
          return;
        }

        setStatus("open");

        console.log(
          "OI WebSocket connected:",
          WS_URL
        );
      };

      // ==================================================
      // MESSAGE
      // ==================================================

      ws.onmessage = (event) => {
        try {
          const msg =
            JSON.parse(
              event.data
            ) as SnapshotMessage;

          // ------------------------------------------------
          // Only process snapshot messages
          // ------------------------------------------------

          if (
            msg.type !== "snapshot"
          ) {
            return;
          }

          // ------------------------------------------------
          // OPTION CHAIN DATA
          // ------------------------------------------------

          setRows(
            Array.isArray(msg.data)
              ? msg.data
              : []
          );

          // ------------------------------------------------
          // ATM STRIKE
          // ------------------------------------------------

          setAtmStrike(
            typeof msg.atmStrike ===
              "number" &&
              Number.isFinite(
                msg.atmStrike
              )
              ? msg.atmStrike
              : null
          );

          // ------------------------------------------------
          // LAST UPDATE
          // ------------------------------------------------

          setLastUpdate(
            typeof msg.timestamp ===
              "number" &&
              Number.isFinite(
                msg.timestamp
              )
              ? msg.timestamp
              : null
          );

          // =================================================
          // NIFTY SPOT PRICE
          // =================================================

          const incomingSpot =
            typeof msg.spotPrice ===
              "number" &&
              Number.isFinite(
                msg.spotPrice
              )
              ? msg.spotPrice
              : null;

          // If backend does not provide a valid spot,
          // keep option-chain processing alive.
          if (
            incomingSpot === null
          ) {
            return;
          }

          // =================================================
          // PREVIOUS SPOT PRICE
          // =================================================

          setSpotPrice(
            (previous) => {
              if (
                previous !== null &&
                previous !==
                incomingSpot
              ) {
                setPreviousSpotPrice(
                  previous
                );
              }

              return incomingSpot;
            }
          );

          // =================================================
          // CURRENT LIVE SAMPLE
          // =================================================

          const sample: SpotPriceSample = {
            timestamp:
              msg.timestamp,
            price:
              incomingSpot,
          };

          // =================================================
          // UPDATE PRICE HISTORY
          // =================================================

          // ======================================================
          // PRICE HISTORY
          // ======================================================
          //
          // Backend is the authoritative source when spotHistory
          // is available.
          //
          // Flow:
          // 1. Read backend spotHistory.
          // 2. Validate every history item.
          // 3. Use backend history when available.
          // 4. Otherwise preserve frontend history.
          // 5. Append current live sample.
          // 6. Remove duplicate timestamps.
          // 7. Sort oldest -> newest.
          // 8. Keep latest MAX_PRICE_HISTORY samples.
          // ======================================================

          setPriceHistory((previousHistory) => {
            // ----------------------------------------------------
            // READ + VALIDATE BACKEND HISTORY
            // ----------------------------------------------------

            const backendHistory: SpotPriceSample[] =
              Array.isArray(msg.spotHistory)
                ? msg.spotHistory
                  .filter(
                    (item): item is {
                      timestamp: number;
                      price: number;
                    } =>
                      item !== null &&
                      typeof item === "object" &&
                      typeof (item as { timestamp?: unknown })
                        .timestamp === "number" &&
                      Number.isFinite(
                        (item as { timestamp: number }).timestamp
                      ) &&
                      typeof (item as { price?: unknown }).price ===
                      "number" &&
                      Number.isFinite(
                        (item as { price: number }).price
                      )
                  )
                  .map((item) => ({
                    timestamp: (
                      item as {
                        timestamp: number;
                      }
                    ).timestamp,

                    price: (
                      item as {
                        price: number;
                      }
                    ).price,
                  }))
                : [];

            // ----------------------------------------------------
            // BACKEND IS AUTHORITATIVE WHEN AVAILABLE
            // ----------------------------------------------------

            const sourceHistory =
              backendHistory.length > 0
                ? backendHistory
                : previousHistory;

            // ----------------------------------------------------
            // APPEND CURRENT LIVE SAMPLE
            // ----------------------------------------------------

            const mergedHistory: SpotPriceSample[] = [
              ...sourceHistory,
              sample,
            ];

            // ----------------------------------------------------
            // REMOVE DUPLICATE TIMESTAMPS
            // ----------------------------------------------------

            const uniqueHistory = Array.from(
              new Map(
                mergedHistory.map((item) => [
                  item.timestamp,
                  item,
                ])
              ).values()
            );

            // ----------------------------------------------------
            // SORT OLDEST -> NEWEST
            // ----------------------------------------------------

            uniqueHistory.sort(
              (a, b) => a.timestamp - b.timestamp
            );

            // ----------------------------------------------------
            // KEEP ONLY LATEST HISTORY
            // ----------------------------------------------------

            return uniqueHistory.slice(
              -MAX_PRICE_HISTORY
            );
          });
        } catch (err) {
          console.error(
            "Failed to parse WS message",
            err
          );
        }
      };

      // ==================================================
      // ERROR
      // ==================================================

      ws.onerror = (error) => {
        if (cancelled) {
          return;
        }

        console.error(
          "OI WebSocket error:",
          error
        );

        setStatus("error");
      };

      // ==================================================
      // CLOSE
      // ==================================================

      ws.onclose = () => {
        if (cancelled) {
          return;
        }

        setStatus("closed");

        console.warn(
          "OI WebSocket disconnected."
        );

        // Prevent multiple reconnect timers.
        if (
          reconnectTimerRef.current !==
          null
        ) {
          return;
        }

        reconnectTimerRef.current =
          window.setTimeout(
            () => {
              reconnectTimerRef.current =
                null;

              connect();
            },
            RECONNECT_DELAY_MS
          );
      };
    };

    // ====================================================
    // INITIAL CONNECTION
    // ====================================================

    connect();

    // ====================================================
    // CLEANUP
    // ====================================================

    return () => {
      cancelled = true;

      // Clear reconnect timer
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

      // Close websocket
      if (
        wsRef.current
      ) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, []);

  // ======================================================
  // RETURN
  // ======================================================

  return {
    rows,

    atmStrike,

    spotPrice,
    previousSpotPrice,

    priceHistory,

    lastUpdate,

    status,
  };
}