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

// STEP 35.19.1
// Keep a 20-minute safety buffer for 15-minute
// price-action historical analysis.
const MAX_PRICE_HISTORY = 1200;

export function useOiSocket() {
  const [rows, setRows] = useState<OiRow[]>([]);

  const [atmStrike, setAtmStrike] =
    useState<number | null>(null);

  const [spotPrice, setSpotPrice] =
    useState<number | null>(null);

  const [
    previousSpotPrice,
    setPreviousSpotPrice,
  ] = useState<number | null>(null);

  const [
    priceHistory,
    setPriceHistory,
  ] = useState<SpotPriceSample[]>([]);

  const [lastUpdate, setLastUpdate] =
    useState<number | null>(null);

  const [status, setStatus] =
    useState<ConnectionStatus>("connecting");

  const wsRef =
    useRef<WebSocket | null>(null);

  const reconnectTimerRef =
    useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;

    const connect = () => {
      if (cancelled) {
        return;
      }

      setStatus("connecting");

      const ws = new WebSocket(WS_URL);

      wsRef.current = ws;

      // ======================================================
      // CONNECTION OPEN
      // ======================================================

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

      // ======================================================
      // MESSAGE
      // ======================================================

      ws.onmessage = (event) => {
        try {
          const msg =
            JSON.parse(
              event.data
            ) as SnapshotMessage;

          if (
            msg.type !== "snapshot"
          ) {
            return;
          }

          // --------------------------------------------------
          // OPTION CHAIN DATA
          // --------------------------------------------------

          setRows(msg.data);

          setAtmStrike(
            msg.atmStrike
          );

          setLastUpdate(
            msg.timestamp
          );

          // --------------------------------------------------
          // NIFTY SPOT PRICE
          // --------------------------------------------------

          const incomingSpot =
            typeof msg.spotPrice ===
              "number" &&
            Number.isFinite(
              msg.spotPrice
            )
              ? msg.spotPrice
              : null;

          if (
            incomingSpot === null
          ) {
            return;
          }

          // --------------------------------------------------
          // PREVIOUS SPOT PRICE
          // --------------------------------------------------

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

          // --------------------------------------------------
          // CURRENT LIVE PRICE SAMPLE
          // --------------------------------------------------

          const sample: SpotPriceSample =
            {
              timestamp:
                msg.timestamp,
              price:
                incomingSpot,
            };

          // --------------------------------------------------
          // PRICE HISTORY
          // --------------------------------------------------
          //
          // The backend is now the authoritative source
          // for NIFTY historical price data.
          //
          // This is important because after a browser
          // refresh the frontend should NOT start with:
          //
          //     Samples: 0
          //
          // when the backend already has 5+ minutes of
          // historical NIFTY price data.
          //
          // We therefore:
          //
          // 1. Use backend spotHistory when available.
          // 2. Append the current live sample.
          // 3. Prevent duplicate timestamps.
          // 4. Keep the latest MAX_PRICE_HISTORY samples.
          // --------------------------------------------------

          setPriceHistory(
            (previousHistory) => {
              // ------------------------------------------------
              // Read backend historical history.
              // ------------------------------------------------

              const backendHistory =
                Array.isArray(
                  msg.spotHistory
                )
                  ? msg.spotHistory
                      .filter(
                        (item) =>
                          item !== null &&
                          typeof item ===
                            "object" &&
                          typeof item.timestamp ===
                            "number" &&
                          Number.isFinite(
                            item.timestamp
                          ) &&
                          typeof item.price ===
                            "number" &&
                          Number.isFinite(
                            item.price
                          )
                      )
                      .map(
                        (item) => ({
                          timestamp:
                            item.timestamp,
                          price:
                            item.price,
                        })
                      )
                  : [];

              // ------------------------------------------------
              // Backend history is authoritative when present.
              //
              // If backend history is not available yet,
              // preserve the existing frontend history.
              // ------------------------------------------------

              let baseHistory =
                backendHistory.length > 0
                  ? backendHistory
                  : previousHistory;

              // ------------------------------------------------
              // Protect against duplicate timestamps.
              // ------------------------------------------------

              const last =
                baseHistory[
                  baseHistory.length -
                    1
                ];

              if (
                last &&
                last.timestamp ===
                  sample.timestamp
              ) {
                const updated = [
                  ...baseHistory,
                ];

                updated[
                  updated.length - 1
                ] = sample;

                if (
                  updated.length >
                  MAX_PRICE_HISTORY
                ) {
                  return updated.slice(
                    updated.length -
                      MAX_PRICE_HISTORY
                  );
                }

                return updated;
              }

              // ------------------------------------------------
              // Append latest live sample.
              // ------------------------------------------------

              const updated = [
                ...baseHistory,
                sample,
              ];

              // ------------------------------------------------
              // Keep only latest history.
              // ------------------------------------------------

              if (
                updated.length >
                MAX_PRICE_HISTORY
              ) {
                return updated.slice(
                  updated.length -
                    MAX_PRICE_HISTORY
                );
              }

              return updated;
            }
          );
        } catch (err) {
          console.error(
            "Failed to parse WS message",
            err
          );
        }
      };

      // ======================================================
      // ERROR
      // ======================================================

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

      // ======================================================
      // CONNECTION CLOSED
      // ======================================================

      ws.onclose = () => {
        if (cancelled) {
          return;
        }

        setStatus("closed");

        console.warn(
          "OI WebSocket disconnected."
        );

        reconnectTimerRef.current =
          window.setTimeout(
            () => {
              connect();
            },
            RECONNECT_DELAY_MS
          );
      };
    };

    // ========================================================
    // INITIAL CONNECTION
    // ========================================================

    connect();

    // ========================================================
    // CLEANUP
    // ========================================================

    return () => {
      cancelled = true;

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

      wsRef.current?.close();

      wsRef.current = null;
    };
  }, []);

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