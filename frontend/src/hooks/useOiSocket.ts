import { useEffect, useRef, useState } from "react";
import type { SnapshotMessage, OiRow } from "../types";

type ConnectionStatus = "connecting" | "open" | "closed" | "error";

const WS_URL = import.meta.env.VITE_WS_URL ?? "ws://localhost:8000/ws/oi";
const RECONNECT_DELAY_MS = 2000;

export function useOiSocket() {
  const [rows, setRows] = useState<OiRow[]>([]);
  const [atmStrike, setAtmStrike] = useState<number | null>(null);
  const [lastUpdate, setLastUpdate] = useState<number | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;

    const connect = () => {
      if (cancelled) return;
      setStatus("connecting");

      const ws = new WebSocket(WS_URL);
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) return;
        setStatus("open");
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as SnapshotMessage;
          if (msg.type === "snapshot") {
            setRows(msg.data);
            setAtmStrike(msg.atmStrike);
            setLastUpdate(msg.timestamp);
          }
        } catch (err) {
          console.error("Failed to parse WS message", err);
        }
      };

      ws.onerror = () => {
        if (cancelled) return;
        setStatus("error");
      };

      ws.onclose = () => {
        if (cancelled) return;
        setStatus("closed");
        reconnectTimerRef.current = window.setTimeout(connect, RECONNECT_DELAY_MS);
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
    };
  }, []);

  return { rows, atmStrike, lastUpdate, status };
}
