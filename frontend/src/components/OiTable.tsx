import type { OiRow, WindowChange } from "../types";
import { SignalBadge } from "./SignalBadge";

/**
 * Converts an option-contract signal into an underlying NIFTY directional bias.
 *
 * CE:
 * LONG_BUILDUP      -> Bullish
 * SHORT_BUILDUP     -> Bearish
 * SHORT_COVERING    -> Bullish
 * LONG_UNWINDING    -> Bearish
 *
 * PE:
 * LONG_BUILDUP      -> Bearish
 * SHORT_BUILDUP     -> Bullish
 * SHORT_COVERING    -> Bearish
 * LONG_UNWINDING    -> Bullish
 */
function getNiftyBias(
  optionType: "CE" | "PE",
  signal: WindowChange["signal"]
): {
  label: "Bullish" | "Bearish" | "Neutral";
  symbol: "🟢" | "🔴" | "⚪";
} {
  // No directional signal yet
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

  // Interpretation of the OPTION CONTRACT itself
  const bullishOptionSignal =
    signal === "LONG_BUILDUP" ||
    signal === "SHORT_COVERING";

  const bearishOptionSignal =
    signal === "SHORT_BUILDUP" ||
    signal === "LONG_UNWINDING";

  // CE interpretation for NIFTY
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

  // PE interpretation for NIFTY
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

function BiasBadge({
  optionType,
  signal,
}: {
  optionType: "CE" | "PE";
  signal: WindowChange["signal"];
}) {
  const bias = getNiftyBias(optionType, signal);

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
        padding: "2px 8px",
        borderRadius: 4,
        fontSize: 12,
        fontWeight: 600,
        backgroundColor: background,
        color: foreground,
        whiteSpace: "nowrap",
      }}
    >
      {bias.symbol} {bias.label}
    </span>
  );
}

function ChangeCell({
  change,
}: {
  change: WindowChange;
}) {
  return (
    <td style={{ padding: "8px 12px" }}>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 4,
        }}
      >
        <SignalBadge signal={change.signal} />

        <span
          style={{
            fontSize: 12,
            color: "#adb5bd",
          }}
        >
          {change.oiChange !== null
            ? `ΔOI ${
                change.oiChange >= 0 ? "+" : ""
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
                change.priceChange >= 0 ? "+" : ""
              }${change.priceChange.toFixed(2)}`
            : "—"}
        </span>
      </div>
    </td>
  );
}

export function OiTable({
  rows,
}: {
  rows: OiRow[];
}) {
  const sorted = [...rows].sort((a, b) => {
    if (a.strike !== b.strike) {
      return b.strike - a.strike;
    }

    return a.optionType === "CE" ? -1 : 1;
  });

  return (
    <table
      style={{
        width: "100%",
        borderCollapse: "collapse",
        color: "#e9ecef",
      }}
    >
      <thead>
        <tr
          style={{
            borderBottom: "1px solid #495057",
            textAlign: "left",
          }}
        >
          <th style={{ padding: "8px 12px" }}>
            Strike
          </th>

          <th style={{ padding: "8px 12px" }}>
            Type
          </th>

          <th style={{ padding: "8px 12px" }}>
            LTP
          </th>

          <th style={{ padding: "8px 12px" }}>
            OI
          </th>

          <th style={{ padding: "8px 12px" }}>
            Instant
          </th>

          <th style={{ padding: "8px 12px" }}>
            1 min
          </th>

          <th style={{ padding: "8px 12px" }}>
            5 min
          </th>

          <th style={{ padding: "8px 12px" }}>
            NIFTY Bias
          </th>
        </tr>
      </thead>

      <tbody>
        {sorted.map((row) => (
          <tr
            key={row.token}
            style={{
              borderBottom: "1px solid #2b2f33",
            }}
          >
            <td
              style={{
                padding: "8px 12px",
                fontWeight: 600,
              }}
            >
              {row.strike}
            </td>

            <td style={{ padding: "8px 12px" }}>
              {row.optionType}
            </td>

            <td style={{ padding: "8px 12px" }}>
              {row.ltp.toFixed(2)}
            </td>

            <td style={{ padding: "8px 12px" }}>
              {row.oi.toLocaleString()}
            </td>

            <ChangeCell change={row.instant} />

            <ChangeCell change={row.oneMin} />

            <ChangeCell change={row.fiveMin} />

            <td style={{ padding: "8px 12px" }}>
              <BiasBadge
                optionType={row.optionType}
                signal={row.oneMin.signal}
              />
            </td>
          </tr>
        ))}

        {sorted.length === 0 && (
          <tr>
            <td
              colSpan={8}
              style={{
                padding: 24,
                textAlign: "center",
                color: "#868e96",
              }}
            >
              Waiting for first snapshot…
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
}