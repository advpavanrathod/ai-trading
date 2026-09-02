import type {
  OiRow,
  WindowChange,
  OiEvent,
  OiEventType,
  OiEventStrength,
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
}: {
  change: WindowChange;
}) {
  return (
    <td
      style={{
        padding: "8px 12px",
        verticalAlign: "top",
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 4,
        }}
      >
        <SignalBadge
          signal={change.signal}
        />

        <span
          style={{
            fontSize: 12,
            color: "#adb5bd",
          }}
        >
          {change.oiChange !== null
            ? `ΔOI ${
                change.oiChange >= 0
                  ? "+"
                  : ""
              }${change.oiChange.toLocaleString()}`
            : "—"}
        </span>

        <span
          style={{
            fontSize: 12,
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

function VwapCell({ row }: { row: OiRow }) {
  const vwap = row.vwap10m;

  if (vwap === null || vwap === undefined || vwap <= 0) {
    return <td style={{ padding: "10px 12px", color: "#868e96", fontSize: 12 }}>Warming up…</td>;
  }

  const difference = row.ltp - vwap;
  const above = difference > 0;

  return (
    <td style={{ padding: "10px 12px", fontSize: 12, whiteSpace: "nowrap" }}>
      <div style={{ fontWeight: 700, color: "#e9ecef" }}>{vwap.toFixed(2)}</div>
      <div style={{ color: above ? "#75b798" : "#ea868f" }}>
        {above ? "▲" : "▼"} {difference >= 0 ? "+" : ""}{difference.toFixed(2)}
      </div>
    </td>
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
}: {
  event: OiEvent;
  row?: OiRow;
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
        gap: 5,
        minWidth: 260,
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

          <span>
            ΔOI{" "}
            {event.oiChange !== null
              ? `${
                  event.oiChange >= 0
                    ? "+"
                    : ""
                }${event.oiChange.toLocaleString()}`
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
    </div>
  );
}

/* ============================================================
   MAIN OPTION CHAIN TABLE
   ============================================================ */

export function OiTable({
  rows,
}: {
  rows: OiRow[];
}) {
  // ============================================================
  // STEP 33.9-C
  // CONTROLLED EXPLOSIVE EVENT TEST
  //
  // true  = temporary visual test
  // false = real backend OI event
  //
  // IMPORTANT:
  // This is ONLY for frontend validation.
  // ============================================================

  /* ----------------------------------------------------------
     SORT OPTION CHAIN
     ---------------------------------------------------------- */

  const sorted = [...rows].sort(
    (a, b) => {
      if (a.strike !== b.strike) {
        return b.strike - a.strike;
      }

      return a.optionType === "CE"
        ? -1
        : 1;
    }
  );

  return (
    <div
      style={{
        width: "100%",
        overflowX: "auto",
      }}
    >
      <table
        style={{
          width: "100%",
          minWidth: 1580,
          borderCollapse: "collapse",
          color: "#e9ecef",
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
            }}
          >
            <th
              style={{
                padding: "9px 12px",
              }}
            >
              Strike
            </th>

            <th
              style={{
                padding: "9px 12px",
              }}
            >
              Type
            </th>

            <th
              style={{
                padding: "9px 12px",
              }}
            >
              LTP
            </th>

            <th
              style={{
                padding: "9px 12px",
              }}
            >
              10M VWAP
            </th>

            <th
              style={{
                padding: "9px 12px",
              }}
            >
              OI
            </th>

            <th
              style={{
                padding: "9px 12px",
              }}
            >
              Volume
            </th>

            <th
              style={{
                padding: "9px 12px",
              }}
            >
              Instant
            </th>

            <th
              style={{
                padding: "9px 12px",
              }}
            >
              1 min
            </th>

            <th
              style={{
                padding: "9px 12px",
              }}
            >
              5 min
            </th>

            <th
              style={{
                padding: "9px 12px",
                minWidth: 320,
              }}
            >
              OI Event
            </th>

            <th
              style={{
                padding: "9px 12px",
              }}
            >
              NIFTY Bias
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

            return (
              <tr
                key={row.token}
                style={{
                  borderBottom:
                    "1px solid #2b2f33",

                  /* ------------------------------------------
                     STEP 33.9
                     EVENT SEVERITY HIGHLIGHT
                     ------------------------------------------ */

                  backgroundColor:
                    isExplosive
                      ? "rgba(220, 53, 69, 0.10)"
                      : isStrong
                        ? "rgba(253, 126, 20, 0.07)"
                        : "transparent",

                  transition:
                    "background-color 0.2s ease",
                }}
              >
                {/* STRIKE */}

                <td
                  style={{
                    padding: "10px 12px",
                    fontWeight: 700,
                  }}
                >
                  {row.strike}
                </td>

                {/* OPTION TYPE */}

                <td
                  style={{
                    padding: "10px 12px",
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
                    padding: "10px 12px",
                  }}
                >
                  {row.ltp.toFixed(2)}
                </td>

                <VwapCell row={row} />

                {/* OI */}

                <td
                  style={{
                    padding: "10px 12px",
                  }}
                >
                  {row.oi.toLocaleString()}
                </td>

                {/* VOLUME */}

                <td
                  style={{
                    padding: "10px 12px",
                    color: "#adb5bd",
                    fontSize: 12,
                  }}
                >
                  {row.volume.toLocaleString()}
                </td>

                {/* INSTANT */}

                <ChangeCell
                  change={row.instant}
                />

                {/* 1 MIN */}

                <ChangeCell
                  change={row.oneMin}
                />

                {/* 5 MIN */}

                <ChangeCell
                  change={row.fiveMin}
                />

                {/* =================================================
                    STEP 33.9
                    ADVANCED OI EVENT
                    ================================================= */}

                <td
                  style={{
                    padding: "10px 12px",
                    verticalAlign: "top",
                  }}
                >
                  <EventBadge
                    event={displayEvent}
                    row={row}
                  />
                </td>

                {/* =================================================
                    NIFTY BIAS
                    ================================================= */}

                <td
                  style={{
                    padding: "10px 12px",
                    verticalAlign: "top",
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
              </tr>
            );
          })}

          {/* ==================================================
              EMPTY STATE
              ================================================== */}

          {sorted.length === 0 && (
            <tr>
              <td
                colSpan={11}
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
  );
}
