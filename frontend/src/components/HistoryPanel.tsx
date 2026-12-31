import { useEffect, useMemo, useRef, useState } from "react";
import type { HistoryResponse } from "../historyTypes";
import { SignalBadge } from "./SignalBadge";
import type { OiSignal, RecommendedContract } from "../types";
import { API_BASE_URL } from "../config";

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

const IST_PARTS_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

const IST_DATE_KEY_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

interface IstTimeParts {
  dateKey: string;
  dateLabel: string;
  timeLabel: string;
  epochMs: number;
}

function getTodayIstDate(): string {
  const parts = Object.fromEntries(
    IST_DATE_KEY_FORMATTER.formatToParts(new Date()).map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function parseIstParts(timestamp: string): IstTimeParts | null {
  const epochMs = Date.parse(timestamp);
  if (Number.isNaN(epochMs)) return null;

  const dateObj = new Date(epochMs);
  const parts = Object.fromEntries(
    IST_PARTS_FORMATTER.formatToParts(dateObj).map((p) => [p.type, p.value]),
  );
  const keyParts = Object.fromEntries(
    IST_DATE_KEY_FORMATTER.formatToParts(dateObj).map((p) => [p.type, p.value]),
  );

  const hour = parts.hour === "24" ? "12" : parts.hour;
  const dayPeriod = (parts.dayPeriod ?? "").toUpperCase();

  return {
    dateKey: `${keyParts.year}-${keyParts.month}-${keyParts.day}`,
    dateLabel: `${parts.day} ${parts.month}`,
    timeLabel: `${hour}:${parts.minute} ${dayPeriod}`.trim(),
    epochMs,
  };
}

function toApiDate(local: string): string {
  // datetime-local gives "YYYY-MM-DDTHH:MM" — backend wants "YYYY-MM-DD HH:MM"
  return local.replace("T", " ");
}

export function HistoryPanel({
  history: _history,
  atmStrike = null,
  recommendedContract = null,
}: {
  history: {
    timestamp: number;
    price: number;
  }[];
  atmStrike?: number | null;
  recommendedContract?: RecommendedContract | null;
}) {
  const [strike, setStrike] = useState(() => (atmStrike != null ? String(atmStrike) : ""));
  const strikeDirtyRef = useRef(false);

  useEffect(() => {
    if (!strikeDirtyRef.current && atmStrike != null) {
      setStrike(String(atmStrike));
    }
  }, [atmStrike]);

  const [optionType, setOptionType] = useState<"CE" | "PE">("CE");
  const [interval, setInterval_] = useState("ONE_MINUTE");
  const [fromdate, setFromdate] = useState(() => `${getTodayIstDate()}T09:15`);
  const [todate, setTodate] = useState(() => `${getTodayIstDate()}T15:30`);
  const [expiry, setExpiry] = useState("");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<HistoryResponse | null>(null);

  const { spansMultipleDates, sortedRows } = useMemo(() => {
    if (!result) {
      return { spansMultipleDates: false, sortedRows: [] };
    }
    const distinctDates = new Set<string>();
    for (const row of result.rows) {
      const parsed = parseIstParts(row.timestamp);
      if (parsed) distinctDates.add(parsed.dateKey);
    }
    const rows = [...result.rows].sort((a, b) => {
      const ta = Date.parse(a.timestamp);
      const tb = Date.parse(b.timestamp);
      if (!Number.isNaN(ta) && !Number.isNaN(tb)) {
        return sortOrder === "asc" ? ta - tb : tb - ta;
      }
      return sortOrder === "asc"
        ? a.timestamp.localeCompare(b.timestamp)
        : b.timestamp.localeCompare(a.timestamp);
    });
    return {
      spansMultipleDates: distinctDates.size > 1,
      sortedRows: rows,
    };
  }, [result, sortOrder]);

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
      const res = await fetch(`${API_BASE_URL}/api/history?${params.toString()}`);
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

  const handleDownloadCsv = () => {
    if (!result || sortedRows.length === 0) return;
    const header = [
      "timestamp",
      "close",
      "price_change",
      "volume",
      "oi",
      "oi_change",
      "oi_change_pct",
      "writer_oi_change",
      "oi_signal",
    ];
    const lines = [
      header.join(","),
      ...sortedRows.map((row) =>
        [
          row.timestamp,
          row.close,
          row.price_change,
          row.volume,
          row.oi ?? "",
          row.oi_change,
          row.oi_change_pct,
          row.writer_oi_change,
          row.oi_signal,
        ].join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `nifty_${result.strike}_${result.optionType}_${result.interval}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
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
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 10,
          flexWrap: "wrap",
          marginBottom: 12,
        }}
      >
        <h2 style={{ fontSize: 16, margin: 0 }}>Look up a past session</h2>

        {(atmStrike !== null || recommendedContract !== null) && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            {atmStrike !== null && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    strikeDirtyRef.current = true;
                    setStrike(String(atmStrike));
                  }}
                  style={presetButtonStyle}
                >
                  ATM ({atmStrike})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    strikeDirtyRef.current = true;
                    setStrike(String(atmStrike - 50));
                    setOptionType("CE");
                  }}
                  style={presetButtonStyle}
                >
                  1-ITM CE ({atmStrike - 50})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    strikeDirtyRef.current = true;
                    setStrike(String(atmStrike + 50));
                    setOptionType("PE");
                  }}
                  style={presetButtonStyle}
                >
                  1-ITM PE ({atmStrike + 50})
                </button>
              </>
            )}
            {recommendedContract !== null && (
              <button
                type="button"
                onClick={() => {
                  strikeDirtyRef.current = true;
                  setStrike(String(recommendedContract.strike));
                  setOptionType(recommendedContract.option_type);
                }}
                style={{
                  ...presetButtonStyle,
                  borderColor: "rgba(59, 130, 246, 0.55)",
                  color: "#93c5fd",
                }}
              >
                Target ({recommendedContract.strike} {recommendedContract.option_type})
              </button>
            )}
          </div>
        )}
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
        <Field label="Strike">
          <input
            value={strike}
            onChange={(e) => {
              strikeDirtyRef.current = true;
              setStrike(e.target.value);
            }}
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
            placeholder="e.g. DDMMMYYYY"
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
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
              marginBottom: 8,
            }}
          >
            <div style={{ fontSize: 13, color: "#adb5bd" }}>
              {result.strike} {result.optionType} · {result.expiry} · {result.interval} ·{" "}
              {result.rows.length} candles
            </div>
            <button
              type="button"
              onClick={handleDownloadCsv}
              disabled={sortedRows.length === 0}
              style={{
                padding: "4px 10px",
                borderRadius: 4,
                border: "1px solid #334155",
                backgroundColor: "#1e293b",
                color: "#cbd5e1",
                fontSize: 12,
                fontWeight: 700,
                cursor: sortedRows.length === 0 ? "not-allowed" : "pointer",
              }}
            >
              Download CSV
            </button>
          </div>
          <table className="tabular-nums" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: "1px solid #495057", textAlign: "left" }}>
                <th style={cellStyle}>
                  <button
                    type="button"
                    onClick={() => setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"))}
                    title="Click to toggle sort order"
                    style={{
                      background: "none",
                      border: "none",
                      padding: 0,
                      color: "#e9ecef",
                      font: "inherit",
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      whiteSpace: "nowrap",
                    }}
                  >
                    <span>Time</span>
                    <span style={{ fontSize: 11, color: "#74c0fc", fontWeight: 600 }}>
                      {sortOrder === "asc" ? "↑ Oldest First" : "↓ Latest First"}
                    </span>
                  </button>
                </th>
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
  {sortedRows.map((row) => {
    const parsedTime = parseIstParts(row.timestamp);
    const formattedTime = parsedTime
      ? spansMultipleDates
        ? `${parsedTime.dateLabel} · ${parsedTime.timeLabel}`
        : parsedTime.timeLabel
      : row.timestamp;

    return (
    <tr
      key={row.timestamp}
      style={{
        borderBottom: "1px solid #2b2f33",
      }}
    >
      <td style={{ ...cellStyle, whiteSpace: "nowrap" }} title={row.timestamp}>
        {formattedTime}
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
    );
  })}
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

const presetButtonStyle: React.CSSProperties = {
  backgroundColor: "#1e293b",
  border: "1px solid #334155",
  borderRadius: 999,
  color: "#cbd5e1",
  padding: "3px 9px",
  fontSize: 11,
  fontWeight: 700,
  cursor: "pointer",
};
