import { useEffect, useMemo, useRef, useState } from "react";
import type {
  OiRow,
  WindowChange,
  OiEvent,
  OiEventType,
  OiEventStrength,
  KeyTakeaway,
  RecommendedContract,
} from "../types";

import { SignalBadge } from "./SignalBadge";

/**
 * ============================================================
 * PAVAN AI SMART OPTION CHAIN
 *
 * STEP 33.9
 * ADVANCED OI EVENT VISUAL INTELLIGENCE
 *
 * STEP 33.9-C
 * CONTROLLED EXPLOSIVE EVENT TEST
 * ============================================================
 *
 * IMPORTANT:
 *
 * This component ONLY displays OI Event intelligence.
 *
 * It does NOT:
 *
 * - place orders
 * - generate BUY/SELL orders
 * - modify TradeReadiness
 * - modify Overall NIFTY Bias
 * - modify backend OI calculations
 *
 * Backend remains the source of truth.
 */

/* ============================================================
   COMPACT NUMBER FORMATTING
   ============================================================ */

function formatCompactNumber(
  value: number,
  signed = false
): string {
  const abs = Math.abs(value);
  const sign = signed && value > 0 ? "+" : value < 0 ? "-" : "";

  if (abs >= 1_000_000) {
    return `${sign}${(abs / 1_000_000).toFixed(2)}M`;
  }
  if (abs >= 1_000) {
    return `${sign}${(abs / 1_000).toFixed(1)}K`;
  }
  return `${sign}${abs.toLocaleString()}`;
}

/* ============================================================
   NIFTY BIAS CALCULATION
   ============================================================ */

function getNiftyBias(
  optionType: "CE" | "PE",
  signal: WindowChange["signal"]
): {
  label: "Bullish" | "Bearish" | "Neutral";
  symbol: "🟢" | "🔴" | "⚪";
} {
  /*
   * No directional signal yet.
   */

  if (
    signal === "NEUTRAL" ||
    signal === "PENDING" ||
    signal === "NONE"
  ) {
    return {
      label: "Neutral",
      symbol: "⚪",
    };
  }

  /*
   * Interpretation of the option contract itself.
   */

  const bullishOptionSignal =
    signal === "LONG_BUILDUP" ||
    signal === "SHORT_COVERING";

  const bearishOptionSignal =
    signal === "SHORT_BUILDUP" ||
    signal === "LONG_UNWINDING";

  /*
   * CE interpretation for NIFTY.
   */

  if (optionType === "CE") {
    if (bullishOptionSignal) {
      return {
        label: "Bullish",
        symbol: "🟢",
      };
    }

    if (bearishOptionSignal) {
      return {
        label: "Bearish",
        symbol: "🔴",
      };
    }
  }

  /*
   * PE interpretation for NIFTY.
   */

  if (optionType === "PE") {
    if (bearishOptionSignal) {
      return {
        label: "Bullish",
        symbol: "🟢",
      };
    }

    if (bullishOptionSignal) {
      return {
        label: "Bearish",
        symbol: "🔴",
      };
    }
  }

  return {
    label: "Neutral",
    symbol: "⚪",
  };
}

/* ============================================================
   NIFTY BIAS BADGE
   ============================================================ */

function BiasBadge({
  optionType,
  signal,
}: {
  optionType: "CE" | "PE";
  signal: WindowChange["signal"];
}) {
  const bias = getNiftyBias(
    optionType,
    signal
  );

  const background =
    bias.label === "Bullish"
      ? "#0f5132"
      : bias.label === "Bearish"
        ? "#842029"
        : "#495057";

  const foreground =
    bias.label === "Bullish"
      ? "#d1e7dd"
      : bias.label === "Bearish"
        ? "#f8d7da"
        : "#e9ecef";

  return (
    <span
      style={{
        display: "inline-block",
        padding: "3px 9px",
        borderRadius: 5,
        fontSize: 12,
        fontWeight: 700,
        backgroundColor: background,
        color: foreground,
        whiteSpace: "nowrap",
      }}
    >
      {bias.symbol} {bias.label}
    </span>
  );
}

/* ============================================================
   CHANGE CELL
   ============================================================ */

function ChangeCell({
  change,
  marketClosed = false,
}: {
  change: WindowChange;
  marketClosed?: boolean;
}) {
  const isWarmingOrMissing =
    change.signal === "PENDING" ||
    change.signal === "NONE" ||
    change.oiChange === null ||
    (change.signal === "NEUTRAL" && change.oiChange === 0);
  return (
    <td
      style={{
        padding: "7px 6px",
        verticalAlign: "top",
        whiteSpace: "nowrap",
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 3,
        }}
      >
        {marketClosed && isWarmingOrMissing ? (
          <span
            style={{
              display: "inline-block",
              padding: "2px 6px",
              borderRadius: 4,
              fontSize: 10,
              fontWeight: 700,
              color: "#94a3b8",
              backgroundColor: "rgba(148, 163, 184, 0.12)",
              border: "1px solid rgba(148, 163, 184, 0.3)",
            }}
          >
            CLOSED
          </span>
        ) : (
          <SignalBadge
            signal={change.signal}
          />
        )}

        <span
          title={
            change.oiChange !== null
              ? change.oiChange.toLocaleString()
              : undefined
          }
          style={{
            fontSize: 11,
            color: "#adb5bd",
          }}
        >
          {change.oiChange !== null
            ? `ΔOI ${formatCompactNumber(change.oiChange, true)}`
            : "—"}
        </span>

        <span
          style={{
            fontSize: 11,
            color: "#868e96",
          }}
        >
          {change.priceChange !== null
            ? `ΔLTP ${
                change.priceChange >= 0
                  ? "+"
                  : ""
              }${change.priceChange.toFixed(2)}`
            : "—"}
        </span>
      </div>
    </td>
  );
}

function VwapCell({
  row,
  marketClosed = false,
}: {
  row: OiRow;
  marketClosed?: boolean;
}) {
  const vwap = row.vwap10m;

  if (vwap === null || vwap === undefined || vwap <= 0) {
    return (
      <td style={{ padding: "8px 6px", color: "#868e96", fontSize: 11, whiteSpace: "nowrap" }}>
        {marketClosed ? "—" : "Warming…"}
      </td>
    );
  }

  const difference = row.ltp - vwap;
  const above = difference > 0;

  return (
    <td style={{ padding: "8px 6px", fontSize: 12, whiteSpace: "nowrap" }}>
      <div style={{ fontWeight: 700, color: "#e9ecef" }}>{vwap.toFixed(2)}</div>
      <div style={{ fontSize: 11, color: above ? "#75b798" : "#ea868f" }}>
        {above ? "▲" : "▼"} {difference >= 0 ? "+" : ""}{difference.toFixed(2)}
      </div>
    </td>
  );
}

function DeltaOiCell({
  value,
  warmingWhenNull = false,
  marketClosed = false,
  maxAbsValue,
}: {
  value: number | null | undefined;
  warmingWhenNull?: boolean;
  marketClosed?: boolean;
  maxAbsValue?: number;
}) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    if (warmingWhenNull) {
      if (marketClosed) {
        return (
          <td style={{ padding: "6px 6px", whiteSpace: "nowrap" }}>
            <span
              style={{
                display: "inline-block",
                padding: "2px 6px",
                borderRadius: 4,
                fontSize: 10,
                fontWeight: 700,
                color: "#94a3b8",
                backgroundColor: "rgba(148, 163, 184, 0.12)",
                border: "1px solid rgba(148, 163, 184, 0.3)",
              }}
            >
              CLOSED
            </span>
          </td>
        );
      }
      return (
        <td style={{ padding: "6px 6px", whiteSpace: "nowrap" }}>
          <span
            style={{
              display: "inline-block",
              padding: "2px 6px",
              borderRadius: 4,
              fontSize: 10,
              fontWeight: 600,
              backgroundColor: "rgba(148, 163, 184, 0.08)",
              color: "rgba(217, 179, 118, 0.78)",
              border: "1px solid rgba(148, 163, 184, 0.22)",
            }}
          >
            WARMING
          </span>
        </td>
      );
    }

    return (
      <td style={{ padding: "8px 6px", color: "#868e96", fontSize: 12 }}>
        —
      </td>
    );
  }

  const isPositive = value > 0;
  const isNegative = value < 0;
  const color = isPositive
    ? "#75b798"
    : isNegative
      ? "#ea868f"
      : "#adb5bd";
  const bg = isPositive
    ? "rgba(32, 201, 151, 0.12)"
    : isNegative
      ? "rgba(224, 49, 49, 0.12)"
      : "transparent";
  const showBar =
    typeof maxAbsValue === "number" &&
    Number.isFinite(maxAbsValue) &&
    maxAbsValue > 0 &&
    value !== 0;
  const barWidthPct = showBar
    ? Math.min(100, (Math.abs(value) / maxAbsValue) * 100)
    : 0;
  const barColor = isPositive
    ? "rgba(32, 201, 151, 0.18)"
    : "rgba(220, 53, 69, 0.18)";

  return (
    <td
      title={value.toLocaleString()}
      style={{
        position: "relative",
        overflow: "hidden",
        padding: "8px 6px",
        whiteSpace: "nowrap",
      }}
    >
      {showBar && (
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            width: `${barWidthPct}%`,
            backgroundColor: barColor,
            pointerEvents: "none",
            zIndex: 0,
          }}
        />
      )}
      <span
        style={{
          position: "relative",
          zIndex: 1,
          display: "inline-block",
          padding: isPositive || isNegative ? "2px 6px" : "0",
          borderRadius: 4,
          fontSize: 11,
          fontWeight: 700,
          color,
          backgroundColor: bg,
        }}
      >
        {formatCompactNumber(value, true)}
      </span>
    </td>
  );
}

function KeyTakeawayBadge({
  takeaway,
}: {
  takeaway?: KeyTakeaway | null;
}) {
  const label = takeaway?.label ?? "NEUTRAL";
  const sentiment = takeaway?.sentiment ?? "NEUTRAL";
  const isSqueeze = Boolean(takeaway?.squeeze_active);
  const reason = takeaway?.reason ?? "Balanced or warming up option flow.";

  const styleMap: Record<
    string,
    { bg: string; fg: string; border: string }
  > = {
    BULLISH: {
      bg: "#0f5132",
      fg: "#d1e7dd",
      border: "#20c997",
    },
    BEARISH: {
      bg: "#842029",
      fg: "#f8d7da",
      border: "#e03131",
    },
    SOFT_BULLISH: {
      bg: "rgba(32, 201, 151, 0.15)",
      fg: "#75b798",
      border: "rgba(32, 201, 151, 0.45)",
    },
    SOFT_BEARISH: {
      bg: "rgba(224, 49, 49, 0.15)",
      fg: "#ea868f",
      border: "rgba(224, 49, 49, 0.45)",
    },
    CHOP: {
      bg: "#343a40",
      fg: "#ced4da",
      border: "#6c757d",
    },
    UNWINDING: {
      bg: "rgba(245, 159, 0, 0.16)",
      fg: "#f59f00",
      border: "rgba(245, 159, 0, 0.45)",
    },
    NEUTRAL: {
      bg: "#212529",
      fg: "#868e96",
      border: "#343a40",
    },
  };

  const palette = styleMap[sentiment] ?? styleMap.NEUTRAL;
  const border = isSqueeze ? "#fcc419" : palette.border;

  return (
    <span
      title={reason}
      style={{
        display: "inline-block",
        padding: "4px 9px",
        borderRadius: 5,
        fontSize: 11,
        fontWeight: 800,
        letterSpacing: 0.3,
        backgroundColor: palette.bg,
        color: isSqueeze ? "#fff3bf" : palette.fg,
        border: `1px solid ${border}`,
        boxShadow: isSqueeze ? "0 0 8px rgba(252, 196, 25, 0.35)" : undefined,
        whiteSpace: "nowrap",
      }}
    >
      {isSqueeze ? `⚡ ${label}` : label}
    </span>
  );
}

/* ============================================================
   EVENT COLOR
   ============================================================ */

function getEventColor(
  event: OiEventType
): string {
  switch (event) {
    case "LONG_BUILDUP":
      return "#198754";

    case "SHORT_BUILDUP":
      return "#dc3545";

    case "SHORT_COVERING":
      return "#0d6efd";

    case "LONG_UNWINDING":
      return "#fd7e14";

    case "NONE":
    default:
      return "#495057";
  }
}

/* ============================================================
   EVENT ICON
   ============================================================ */

function getEventIcon(
  event: OiEventType
): string {
  switch (event) {
    case "LONG_BUILDUP":
      return "🟢";

    case "SHORT_BUILDUP":
      return "🔴";

    case "SHORT_COVERING":
      return "🔵";

    case "LONG_UNWINDING":
      return "🟠";

    case "NONE":
    default:
      return "⚪";
  }
}

/* ============================================================
   STRENGTH COLOR
   ============================================================ */

function getStrengthColor(
  strength: OiEventStrength
): string {
  switch (strength) {
    case "EXPLOSIVE":
      return "#dc3545";

    case "STRONG":
      return "#fd7e14";

    case "NORMAL":
    default:
      return "#6c757d";
  }
}

/* ============================================================
   EVENT BADGE
   ============================================================ */

function EventBadge({
  event,
  row,
  focusMode = false,
}: {
  event: OiEvent;
  row?: OiRow;
  focusMode?: boolean;
}) {
  const eventColor =
    getEventColor(event.event);

  const strengthColor =
    getStrengthColor(event.strength);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 4,
        minWidth: 185,
      }}
    >
      {/* ------------------------------------------------------
         EVENT + STRENGTH + CONFIDENCE
         ------------------------------------------------------ */}

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        {/* EVENT */}

        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            padding: "4px 9px",
            borderRadius: 5,
            backgroundColor: eventColor,
            color: "#ffffff",
            fontSize: 12,
            fontWeight: 800,
            letterSpacing: 0.2,
          }}
        >
          {getEventIcon(event.event)}
          {event.event}
        </span>

        {/* STRENGTH */}

        <span
          style={{
            display: "inline-block",
            padding: "4px 8px",
            borderRadius: 5,
            backgroundColor:
              strengthColor,
            color: "#ffffff",
            fontSize: 11,
            fontWeight: 800,
          }}
        >
          {event.strength}
        </span>

        {/* CONFIDENCE */}

        <span
          style={{
            fontSize: 11,
            color: "#ced4da",
            fontWeight: 700,
          }}
        >
          {event.confidence.toFixed(0)}%
        </span>

        {/* ENRICHED ACCEL / RVOL BADGES */}
        {row?.relativeVolume && row.relativeVolume !== "NORMAL" && (
          <span
            style={{
              fontSize: 10,
              padding: "2px 6px",
              borderRadius: 4,
              backgroundColor: "rgba(88, 166, 255, 0.15)",
              color: "#58a6ff",
              border: "1px solid rgba(88, 166, 255, 0.3)",
              fontWeight: 700,
            }}
          >
            {row.volumeRatio ? `${row.volumeRatio.toFixed(1)}x ` : ""}{row.relativeVolume} RVOL
          </span>
        )}

        {row?.oiTrend && row.oiTrend !== "FLAT" && (
          <span
            style={{
              fontSize: 10,
              padding: "2px 6px",
              borderRadius: 4,
              backgroundColor: row.oiTrend === "ACCELERATING" ? "rgba(46, 160, 67, 0.2)" : "rgba(210, 153, 34, 0.2)",
              color: row.oiTrend === "ACCELERATING" ? "#3fb950" : "#d29922",
              border: `1px solid ${row.oiTrend === "ACCELERATING" ? "rgba(46, 160, 67, 0.4)" : "rgba(210, 153, 34, 0.4)"}`,
              fontWeight: 700,
            }}
          >
            {row.oiTrend === "ACCELERATING" ? "▲▲ ACCEL" : "▼▼ DECEL"}
          </span>
        )}
      </div>

      {/* ------------------------------------------------------
         EVENT METRICS
         ------------------------------------------------------ */}

      {event.event !== "NONE" && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 8,
            fontSize: 11,
            color: "#adb5bd",
          }}
        >
          {/* PRICE */}

          <span>
            ΔLTP{" "}
            {event.priceChange !== null
              ? `${
                  event.priceChange >= 0
                    ? "+"
                    : ""
                }${event.priceChange.toFixed(
                  2
                )}`
              : "—"}
          </span>

          {/* OI */}

          <span
            title={
              event.oiChange !== null
                ? event.oiChange.toLocaleString()
                : undefined
            }
          >
            ΔOI{" "}
            {event.oiChange !== null
              ? formatCompactNumber(event.oiChange, true)
              : "—"}
          </span>

          {/* VOLUME */}

          <span>
            Vol{" "}
            {event.volumeRatio !== null
              ? `${event.volumeRatio.toFixed(
                  2
                )}x`
              : "—"}
          </span>
        </div>
      )}

      {/* ------------------------------------------------------
         DETAILED PERCENTAGES
         ------------------------------------------------------ */}

      {event.event !== "NONE" && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 8,
            fontSize: 10,
            color: "#868e96",
          }}
        >
          <span>
            ΔLTP %{" "}
            {event.priceChangePct !== null
              ? `${
                  event.priceChangePct >= 0
                    ? "+"
                    : ""
                }${event.priceChangePct.toFixed(
                  3
                )}%`
              : "—"}
          </span>

          <span>
            ΔOI %{" "}
            {event.oiChangePct !== null
              ? `${
                  event.oiChangePct >= 0
                    ? "+"
                    : ""
                }${event.oiChangePct.toFixed(
                  3
                )}%`
              : "—"}
          </span>
        </div>
      )}

      {/* ------------------------------------------------------
         EVENT REASON
         ------------------------------------------------------ */}

      {!focusMode && (
        <span
          style={{
            fontSize: 11,
            lineHeight: 1.4,
            color:
              event.event === "NONE"
                ? "#868e96"
                : "#ced4da",
          }}
        >
          {event.reason}
        </span>
      )}
    </div>
  );
}

/* ============================================================
   MAIN OPTION CHAIN TABLE
   ============================================================ */

export function OiTable({
  rows,
  recommendedContract = null,
  spotPrice = null,
  atmStrike = null,
  focusMode = false,
  marketClosed = false,
}: {
  rows: OiRow[];
  recommendedContract?: RecommendedContract | null;
  spotPrice?: number | null;
  atmStrike?: number | null;
  focusMode?: boolean;
  marketClosed?: boolean;
}) {
  const [strikeFilter, setStrikeFilter] = useState<"ATM_3" | "ALL">("ATM_3");
  const targetRowRef = useRef<HTMLTableRowElement | null>(null);
  const atmRowRef = useRef<HTMLTableRowElement | null>(null);
  const lastScrolledAtmRef = useRef<number | null>(null);

  useEffect(() => {
    const el = targetRowRef.current;
    if (!el || typeof el.getBoundingClientRect !== "function") {
      return;
    }
    const rect = el.getBoundingClientRect();
    const nearEdge = rect.bottom > window.innerHeight - 60 || rect.top < 80;
    if (nearEdge) {
      el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [recommendedContract?.strike, recommendedContract?.option_type]);

  useEffect(() => {
    if (recommendedContract || atmStrike === null || atmStrike === undefined) {
      return;
    }
    if (lastScrolledAtmRef.current === atmStrike) {
      return;
    }
    const el = atmRowRef.current;
    if (!el || typeof el.getBoundingClientRect !== "function") {
      return;
    }
    lastScrolledAtmRef.current = atmStrike;
    const rect = el.getBoundingClientRect();
    const tuckedAtEdge = rect.bottom > window.innerHeight - 100 || rect.top < 80;
    if (tuckedAtEdge) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [atmStrike, recommendedContract]);

  const hasValidSpot =
    spotPrice !== null &&
    spotPrice !== undefined &&
    Number.isFinite(spotPrice) &&
    spotPrice > 0;

  const targetAtm = hasValidSpot
    ? (atmStrike ?? Math.round((spotPrice as number) / 50) * 50)
    : null;

  const effectiveFilter = hasValidSpot ? strikeFilter : "ALL";

  const { sorted, totalStrikes, visibleStrikes, maxAbsDayOiChange } = useMemo(() => {
    const uniqueStrikes = Array.from(new Set(rows.map((r) => r.strike)));
    let allowedStrikes: Set<number> | null = null;

    if (effectiveFilter === "ATM_3" && targetAtm !== null) {
      const nearest = [...uniqueStrikes]
        .sort((a, b) => {
          const diff = Math.abs(a - targetAtm) - Math.abs(b - targetAtm);
          return diff !== 0 ? diff : a - b;
        })
        .slice(0, 7);
      allowedStrikes = new Set(nearest);
    }

    const filteredRows = allowedStrikes
      ? rows.filter((r) => allowedStrikes!.has(r.strike))
      : rows;

    const sortedRows = [...filteredRows].sort((a, b) => {
      if (a.strike !== b.strike) {
        return b.strike - a.strike;
      }

      return a.optionType === "CE" ? -1 : 1;
    });

    const visibleStrikeCount = allowedStrikes
      ? allowedStrikes.size
      : uniqueStrikes.length;

    let maxAbs = 0;
    for (const r of sortedRows) {
      const v = r.day_delta_oi;
      if (typeof v === "number" && Number.isFinite(v)) {
        const abs = Math.abs(v);
        if (abs > maxAbs) maxAbs = abs;
      }
    }

    return {
      sorted: sortedRows,
      totalStrikes: uniqueStrikes.length,
      visibleStrikes: visibleStrikeCount,
      maxAbsDayOiChange: maxAbs,
    };
  }, [rows, effectiveFilter, targetAtm]);

  const safeVisibleStrikes = Number.isFinite(visibleStrikes) ? visibleStrikes : 0;
  const safeTotalStrikes = Number.isFinite(totalStrikes) ? totalStrikes : 0;

  return (
    <div style={{ width: "100%" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
          padding: "10px 14px",
          backgroundColor: "#17191c",
          borderBottom: "1px solid #2b2f33",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span
            style={{
              fontSize: 12,
              fontWeight: 800,
              letterSpacing: 0.8,
              color: "#e9ecef",
            }}
          >
            LIVE OPTION CHAIN
          </span>

          <span style={{ fontSize: 11, color: "#adb5bd" }}>
            Showing <strong style={{ color: "#e9ecef" }}>{safeVisibleStrikes}</strong> of{" "}
            <strong style={{ color: "#e9ecef" }}>{safeTotalStrikes}</strong> strikes (
            <strong style={{ color: "#e9ecef" }}>{sorted.length}</strong> legs)
            {targetAtm !== null ? ` · ATM ${targetAtm}` : ""}
          </span>
        </div>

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
            disabled={!hasValidSpot}
            onClick={() => setStrikeFilter("ATM_3")}
            title={
              hasValidSpot
                ? "Show 7 nearest strikes around ATM (ATM ± 3)"
                : "Waiting for valid spot price"
            }
            style={{
              padding: "4px 10px",
              borderRadius: 999,
              border: "none",
              fontSize: 11,
              fontWeight: 700,
              cursor: hasValidSpot ? "pointer" : "not-allowed",
              opacity: hasValidSpot ? 1 : 0.5,
              backgroundColor:
                effectiveFilter === "ATM_3"
                  ? "rgba(59, 130, 246, 0.25)"
                  : "transparent",
              color: effectiveFilter === "ATM_3" ? "#e2e8f0" : "#94a3b8",
            }}
          >
            ATM ± 3
          </button>

          <button
            type="button"
            onClick={() => setStrikeFilter("ALL")}
            title="Show all loaded option strikes"
            style={{
              padding: "4px 10px",
              borderRadius: 999,
              border: "none",
              fontSize: 11,
              fontWeight: 700,
              cursor: "pointer",
              backgroundColor:
                effectiveFilter === "ALL"
                  ? "rgba(59, 130, 246, 0.25)"
                  : "transparent",
              color: effectiveFilter === "ALL" ? "#e2e8f0" : "#94a3b8",
            }}
          >
            All Strikes
          </button>
        </div>
      </div>

      <div
        style={{
          width: "100%",
          overflowX: "auto",
        }}
      >
      <table
        className="tabular-nums oi-table"
        style={{
          width: "100%",
          minWidth: focusMode ? 630 : 1200,
          borderCollapse: "collapse",
          color: "#e9ecef",
          fontSize: 12,
        }}
      >
        {/* ====================================================
            TABLE HEADER
            ==================================================== */}

        <thead>
          <tr
            style={{
              borderBottom:
                "1px solid #495057",
              textAlign: "left",
              backgroundColor: "#1a1d21",
            }}
          >
            <th
              style={{
                position: "sticky",
                left: 0,
                zIndex: 5,
                width: 64,
                minWidth: 64,
                padding: "8px 6px",
                backgroundColor: "#1a1d21",
                whiteSpace: "nowrap",
              }}
            >
              Strike
            </th>

            <th
              style={{
                position: "sticky",
                left: 64,
                zIndex: 5,
                width: 44,
                minWidth: 44,
                padding: "8px 6px",
                backgroundColor: "#1a1d21",
                borderRight: "1px solid #2b2f33",
                whiteSpace: "nowrap",
              }}
            >
              Type
            </th>

            <th
              style={{
                padding: "8px 6px",
                whiteSpace: "nowrap",
              }}
            >
              LTP
            </th>

            <th
              style={{
                padding: "8px 6px",
                whiteSpace: "nowrap",
              }}
            >
              10M VWAP
            </th>

            {!focusMode && (
              <th
                style={{
                  padding: "8px 6px",
                  whiteSpace: "nowrap",
                }}
              >
                OI
              </th>
            )}

            <th
              style={{
                padding: "8px 6px",
                whiteSpace: "nowrap",
              }}
            >
              Day ΔOI
            </th>

            <th
              style={{
                padding: "8px 6px",
                whiteSpace: "nowrap",
              }}
            >
              15M ΔOI
            </th>

            {!focusMode && (
              <th
                style={{
                  minWidth: 84,
                  paddingTop: 8,
                  paddingBottom: 8,
                  paddingLeft: 6,
                  paddingRight: 14,
                  whiteSpace: "nowrap",
                }}
              >
                Volume
              </th>
            )}

            {!focusMode && (
              <th
                style={{
                  padding: "8px 6px",
                  whiteSpace: "nowrap",
                }}
              >
                Instant
              </th>
            )}

            {!focusMode && (
              <th
                style={{
                  padding: "8px 6px",
                  whiteSpace: "nowrap",
                }}
              >
                1 min
              </th>
            )}

            <th
              style={{
                padding: "8px 6px",
                whiteSpace: "nowrap",
              }}
            >
              5 min
            </th>

            {!focusMode && (
              <th
                style={{
                  padding: "8px 6px",
                  minWidth: 190,
                }}
              >
                OI Event
              </th>
            )}

            {!focusMode && (
              <th
                style={{
                  padding: "8px 8px",
                  whiteSpace: "nowrap",
                }}
              >
                NIFTY Bias
              </th>
            )}

            <th
              style={{
                position: "sticky",
                right: 0,
                zIndex: 6,
                padding: "8px 8px",
                backgroundColor: "#1a1d21",
                backgroundClip: "padding-box",
                borderLeft: "1px solid #2b2f33",
                boxShadow: "-6px 0 12px rgba(0, 0, 0, 0.35)",
                whiteSpace: "nowrap",
              }}
            >
              Key Takeaway
            </th>
          </tr>
        </thead>

        {/* ====================================================
            TABLE BODY
            ==================================================== */}

        <tbody>
          {sorted.map((row) => {
            // ==================================================
            // STEP 33.9-D
            // REAL BACKEND EVENT ONLY
            //
            // Demo event injection has been disabled.
            // OiTable now displays row.oiEvent directly.
            // ==================================================

            const displayEvent = row.oiEvent;

            const isExplosive =
              displayEvent.strength ===
              "EXPLOSIVE";

            const isStrong =
              displayEvent.strength ===
              "STRONG";

            const isRecommended =
              recommendedContract !== null &&
              recommendedContract !== undefined &&
              row.strike === recommendedContract.strike &&
              row.optionType === recommendedContract.option_type;

            const isAtmStrike =
              atmStrike !== null &&
              atmStrike !== undefined &&
              row.strike === atmStrike;

            const isSqueezeActive = Boolean(row.key_takeaway?.squeeze_active);
            const isNeutralRow =
              !isRecommended &&
              !isAtmStrike &&
              !isExplosive &&
              !isStrong &&
              !isSqueezeActive &&
              (!row.key_takeaway || row.key_takeaway.sentiment === "NEUTRAL");

            const rowBg = isRecommended
              ? "rgba(32, 201, 151, 0.14)"
              : isExplosive
                ? "rgba(220, 53, 69, 0.10)"
                : isStrong
                  ? "rgba(253, 126, 20, 0.07)"
                  : isAtmStrike
                    ? "rgba(59, 130, 246, 0.18)"
                    : "transparent";

            // Opaque composite over #1a1d21 so scrolled cells don't bleed under sticky columns
            const stickyBg = isRecommended
              ? "#1b342f"
              : isExplosive
                ? "#2e2026"
                : isStrong
                  ? "#2a2420"
                  : isAtmStrike
                    ? "#22324a"
                    : "#1a1d21";

            return (
              <tr
                key={row.token}
                ref={
                  isRecommended
                    ? targetRowRef
                    : isAtmStrike && row.optionType === "CE"
                      ? atmRowRef
                      : undefined
                }
                style={{
                  borderBottom:
                    row.optionType === "PE"
                      ? "2px solid #495057"
                      : "1px solid #2b2f33",
                  boxShadow: isRecommended
                    ? "inset 4px 0 0 #20c997, inset 0 1px 0 rgba(32, 201, 151, 0.55), inset 0 -1px 0 rgba(32, 201, 151, 0.55), 0 0 12px rgba(32, 201, 151, 0.16)"
                    : isAtmStrike
                      ? row.optionType === "CE"
                        ? "inset 3px 0 0 #60a5fa, inset 0 1px 0 rgba(96, 165, 250, 0.4)"
                        : "inset 3px 0 0 #60a5fa, inset 0 -1px 0 rgba(96, 165, 250, 0.4)"
                      : undefined,

                  /* ------------------------------------------
                     STEP 33.9
                     EVENT SEVERITY HIGHLIGHT
                     ------------------------------------------ */

                  backgroundColor: rowBg,
                  opacity: isNeutralRow ? 0.62 : 1,

                  transition:
                    "background-color 0.2s ease, opacity 0.2s ease",
                }}
              >
                {/* STRIKE (STICKY LEFT) */}

                <td
                  style={{
                    position: "sticky",
                    left: 0,
                    zIndex: 2,
                    width: 64,
                    minWidth: 64,
                    padding: "6px 6px",
                    fontWeight: 700,
                    whiteSpace: "nowrap",
                    backgroundColor: stickyBg,
                    borderLeft: isRecommended
                      ? "4px solid #20c997"
                      : isAtmStrike
                        ? "3px solid #60a5fa"
                        : "3px solid transparent",
                  }}
                >
                  <div>{row.strike}</div>
                  {isAtmStrike && (
                    <div style={{ marginTop: 2 }}>
                      <span
                        title="Active At-The-Money strike"
                        style={{
                          display: "inline-block",
                          padding: "1px 5px",
                          borderRadius: 4,
                          fontSize: 9,
                          fontWeight: 800,
                          letterSpacing: 0.4,
                          backgroundColor: "rgba(116, 192, 252, 0.14)",
                          color: "#74c0fc",
                          border: "1px solid rgba(116, 192, 252, 0.38)",
                        }}
                      >
                        ATM
                      </span>
                    </div>
                  )}
                  {isRecommended && (
                    <div style={{ marginTop: 3 }}>
                      <span
                        title={recommendedContract?.selection_reason ?? "Selected contract"}
                        style={{
                          display: "inline-block",
                          padding: "1px 5px",
                          borderRadius: 4,
                          fontSize: 9,
                          fontWeight: 800,
                          backgroundColor: "rgba(32, 201, 151, 0.2)",
                          color: "#20c997",
                          border: "1px solid rgba(32, 201, 151, 0.5)",
                        }}
                      >
                        TARGET
                      </span>
                    </div>
                  )}
                </td>

                {/* OPTION TYPE (STICKY LEFT) */}

                <td
                  style={{
                    position: "sticky",
                    left: 64,
                    zIndex: 2,
                    width: 44,
                    minWidth: 44,
                    padding: "8px 6px",
                    backgroundColor: stickyBg,
                    borderRight: "1px solid #2b2f33",
                    whiteSpace: "nowrap",
                  }}
                >
                  <span
                    style={{
                      fontWeight: 700,
                      color:
                        row.optionType ===
                        "CE"
                          ? "#74c0fc"
                          : "#ff8787",
                    }}
                  >
                    {row.optionType}
                  </span>
                </td>

                {/* LTP */}

                <td
                  style={{
                    padding: "8px 6px",
                    whiteSpace: "nowrap",
                  }}
                >
                  {row.ltp.toFixed(2)}
                </td>

                <VwapCell row={row} marketClosed={marketClosed} />

                {/* OI */}

                {!focusMode && (
                  <td
                    title={row.oi.toLocaleString()}
                    style={{
                      padding: "8px 6px",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {formatCompactNumber(row.oi)}
                  </td>
                )}

                {/* DAY DELTA OI */}

                <DeltaOiCell
                  value={row.day_delta_oi}
                  maxAbsValue={maxAbsDayOiChange}
                />

                {/* 15M DELTA OI */}

                <DeltaOiCell
                  value={row.delta_oi_15m}
                  warmingWhenNull
                  marketClosed={marketClosed}
                />

                {/* VOLUME */}

                {!focusMode && (
                  <td
                    title={row.volume.toLocaleString()}
                    style={{
                      minWidth: 84,
                      paddingTop: 8,
                      paddingBottom: 8,
                      paddingLeft: 6,
                      paddingRight: 14,
                      color: "#adb5bd",
                      fontSize: 12,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {formatCompactNumber(row.volume)}
                  </td>
                )}

                {/* INSTANT */}

                {!focusMode && (
                  <ChangeCell
                    change={row.instant}
                    marketClosed={marketClosed}
                  />
                )}

                {/* 1 MIN */}

                {!focusMode && (
                  <ChangeCell
                    change={row.oneMin}
                    marketClosed={marketClosed}
                  />
                )}

                {/* 5 MIN */}

                <ChangeCell
                  change={row.fiveMin}
                  marketClosed={marketClosed}
                />

                {/* =================================================
                    STEP 33.9
                    ADVANCED OI EVENT
                    ================================================= */}

                {!focusMode && (
                  <td
                    style={{
                      padding: "8px 8px",
                      verticalAlign: "top",
                    }}
                  >
                    <EventBadge
                      event={displayEvent}
                      row={row}
                      focusMode={focusMode}
                    />
                  </td>
                )}

                {/* =================================================
                    NIFTY BIAS
                    ================================================= */}

                {!focusMode && (
                  <td
                    style={{
                      padding: "8px 8px",
                      verticalAlign: "top",
                      whiteSpace: "nowrap",
                    }}
                  >
                    <BiasBadge
                      optionType={
                        row.optionType
                      }
                      signal={
                        displayEvent.event
                      }
                    />
                  </td>
                )}

                {/* =================================================
                    KEY TAKEAWAY (STICKY RIGHT)
                    ================================================= */}

                <td
                  style={{
                    position: "sticky",
                    right: 0,
                    zIndex: 2,
                    padding: "8px 8px",
                    verticalAlign: "top",
                    backgroundColor: stickyBg,
                    backgroundClip: "padding-box",
                    borderLeft: "1px solid #2b2f33",
                    boxShadow: "-6px 0 12px rgba(0, 0, 0, 0.35)",
                    whiteSpace: "nowrap",
                  }}
                >
                  <KeyTakeawayBadge
                    takeaway={row.key_takeaway}
                  />
                </td>
              </tr>
            );
          })}

          {/* ==================================================
              EMPTY STATE
              ================================================== */}

          {sorted.length === 0 && (
            <tr>
              <td
                colSpan={focusMode ? 8 : 14}
                style={{
                  padding: 24,
                  textAlign: "center",
                  color: "#868e96",
                }}
              >
                Waiting for first
                snapshot…
              </td>
            </tr>
          )}
        </tbody>
      </table>
      </div>
    </div>
  );
}
