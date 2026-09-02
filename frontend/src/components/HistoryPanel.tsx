import { useState } from "react";
import type { HistoryResponse } from "../historyTypes";
import { SignalBadge } from "./SignalBadge";
import type { OiSignal } from "../types";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:8000";

const INTERVALS = [
  "ONE_MINUTE",
  "THREE_MINUTE",
  "FIVE_MINUTE",
  "TEN_MINUTE",
  "FIFTEEN_MINUTE",
  "THIRTY_MINUTE",
  "ONE_HOUR",
  "ONE_DAY",
];

function toApiDate(local: string): string {
  // datetime-local gives "YYYY-MM-DDTHH:MM" — backend wants "YYYY-MM-DD HH:MM"
  return local.replace("T", " ");
}

export function HistoryPanel({
  history,
}: {
  history: {
    timestamp: number;
    price: number;
  }[];
}) {
  console.log("HISTORY PANEL RECEIVED:", history.length, history);
  
  const [strike, setStrike] = useState("24500");
  const [optionType, setOptionType] = useState<"CE" | "PE">("CE");
  const [interval, setInterval_] = useState("ONE_MINUTE");
  const [fromdate, setFromdate] = useState("2026-08-07T09:15");
  const [todate, setTodate] = useState("2026-08-07T12:15");
  const [expiry, setExpiry] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<HistoryResponse | null>(null);

  const handleFetch = async () => {
    setLoading(true);
    setError(null);
    setResult(null);

    const params = new URLSearchParams({
      strike,
      optionType,
      interval,
      fromdate: toApiDate(fromdate),
      todate: toApiDate(todate),
    });
    if (expiry.trim()) params.set("expiry", expiry.trim());

    try {
      const res = await fetch(`${API_URL}/api/history?${params.toString()}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail ?? `Request failed with ${res.status}`);
      }
      const data = (await res.json()) as HistoryResponse;
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        backgroundColor: "#1a1d21",
        borderRadius: 8,
        border: "1px solid #2b2f33",
        padding: 16,
        marginTop: 24,
        color: "#e9ecef",
      }}
    >
      <h2 style={{ fontSize: 16, margin: "0 0 12px" }}>Look up a past session</h2>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
        <Field label="Strike">
          <input
            value={strike}
            onChange={(e) => setStrike(e.target.value)}
            style={inputStyle}
          />
        </Field>

        <Field label="Type">
          <select
            value={optionType}
            onChange={(e) => setOptionType(e.target.value as "CE" | "PE")}
            style={inputStyle}
          >
            <option value="CE">CE</option>
            <option value="PE">PE</option>
          </select>
        </Field>

        <Field label="Interval">
          <select
            value={interval}
            onChange={(e) => setInterval_(e.target.value)}
            style={inputStyle}
          >
            {INTERVALS.map((i) => (
              <option key={i} value={i}>
                {i}
              </option>
            ))}
          </select>
        </Field>

        <Field label="From">
          <input
            type="datetime-local"
            value={fromdate}
            onChange={(e) => setFromdate(e.target.value)}
            style={inputStyle}
          />
        </Field>

        <Field label="To">
          <input
            type="datetime-local"
            value={todate}
            onChange={(e) => setTodate(e.target.value)}
            style={inputStyle}
          />
        </Field>

        <Field label="Expiry (optional)">
          <input
            placeholder="e.g. 21JUL2026"
            value={expiry}
            onChange={(e) => setExpiry(e.target.value)}
            style={inputStyle}
          />
        </Field>

        <button onClick={handleFetch} disabled={loading} style={buttonStyle}>
          {loading ? "Loading…" : "Fetch"}
        </button>
      </div>

      {error && (
        <div style={{ color: "#f8d7da", marginTop: 12, fontSize: 13 }}>{error}</div>
      )}

      {result && (
        <div style={{ marginTop: 16, overflowX: "auto" }}>
          <div style={{ fontSize: 13, color: "#adb5bd", marginBottom: 8 }}>
            {result.strike} {result.optionType} · {result.expiry} · {result.interval} ·{" "}
            {result.rows.length} candles
          </div>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: "1px solid #495057", textAlign: "left" }}>
                <th style={cellStyle}>Time</th>
                  <th style={cellStyle}>Close</th>
                  <th style={cellStyle}>Price Δ</th>
                  <th style={cellStyle}>Volume</th>
                  <th style={cellStyle}>OI</th>
                  <th style={cellStyle}>OI Δ</th>
                  <th style={cellStyle}>OI Δ%</th>
                  <th style={cellStyle}>Writer OI</th>
                  <th style={cellStyle}>Signal</th>
              </tr>
            </thead>
            <tbody>
  {result.rows.map((row) => (
    <tr
      key={row.timestamp}
      style={{
        borderBottom: "1px solid #2b2f33",
      }}
    >
      <td style={cellStyle}>
        {row.timestamp}
      </td>

      <td style={cellStyle}>
        {row.close}
      </td>

      <td style={cellStyle}>
        {row.price_change > 0 ? "+" : ""}
        {row.price_change.toFixed(2)}
      </td>

      <td style={cellStyle}>
        {row.volume.toLocaleString()}
      </td>

      <td style={cellStyle}>
        {row.oi?.toLocaleString() ?? "-"}
      </td>

      <td style={cellStyle}>
        {row.oi_change > 0 ? "+" : ""}
        {row.oi_change.toLocaleString()}
      </td>

      <td style={cellStyle}>
        {row.oi_change_pct > 0 ? "+" : ""}
        {row.oi_change_pct.toFixed(2)}%
      </td>

      <td style={cellStyle}>
        {row.writer_oi_change > 0
          ? row.writer_oi_change.toLocaleString()
          : "-"}
      </td>

      <td style={cellStyle}>
        <SignalBadge
          signal={row.oi_signal as OiSignal}
        />
      </td>
    </tr>
  ))}
</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: "#adb5bd" }}>
      {label}
      {children}
    </label>
  );
}

const inputStyle: React.CSSProperties = {
  backgroundColor: "#121417",
  border: "1px solid #495057",
  borderRadius: 4,
  color: "#e9ecef",
  padding: "6px 8px",
  fontSize: 13,
};

const cellStyle: React.CSSProperties = {
  padding: "6px 10px",
};

const buttonStyle: React.CSSProperties = {
  backgroundColor: "#0a58ca",
  border: "none",
  borderRadius: 4,
  color: "#fff",
  padding: "8px 16px",
  fontSize: 13,
  cursor: "pointer",
  height: 32,
};
