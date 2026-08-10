import { useOiSocket } from "./hooks/useOiSocket";
import { OiTable } from "./components/OiTable";
import { HistoryPanel } from "./components/HistoryPanel";
import {
  OverallNiftyBias,
  calculateOverallNiftyBias,
} from "./components/OverallNiftyBias";
import { TradeReadiness } from "./components/TradeReadiness";

const STATUS_COLORS: Record<string, string> = {
  connecting: "#f0ad4e",
  open: "#2ecc71",
  closed: "#e74c3c",
  error: "#e74c3c",
};

export default function App() {
  const {
    rows,
    atmStrike,
    lastUpdate,
    status,
  } = useOiSocket();

  /*
   * =========================================================
   * OVERALL NIFTY CALCULATION
   * =========================================================
   *
   * Calculate once and pass the same result to the
   * Overall Bias and Trade Readiness components.
   *
   * This prevents the two components from producing
   * different bias/confidence values.
   */
  const overall = calculateOverallNiftyBias(
    rows,
    atmStrike
  );

  return (
    <div
      style={{
        minHeight: "100vh",
        backgroundColor: "#121417",
        fontFamily: "system-ui, sans-serif",
        padding: 24,
        boxSizing: "border-box",
      }}
    >
      {/* =====================================================
          HEADER
      ===================================================== */}

      <header
        style={{
          display: "flex",
          alignItems: "center",
          gap: 16,
          marginBottom: 16,
          flexWrap: "wrap",
        }}
      >
        <h1
          style={{
            color: "#e9ecef",
            fontSize: 20,
            margin: 0,
          }}
        >
          NIFTY Options — Live OI
        </h1>

        {/* Connection status */}

        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            fontSize: 13,
            color: "#adb5bd",
          }}
        >
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              backgroundColor:
                STATUS_COLORS[status] ??
                "#868e96",
              display: "inline-block",
            }}
          />

          {status}
        </span>

        {/* ATM */}

        {atmStrike !== null && (
          <span
            style={{
              fontSize: 13,
              color: "#adb5bd",
            }}
          >
            ATM: {atmStrike}
          </span>
        )}

        {/* Last update */}

        {lastUpdate !== null && (
          <span
            style={{
              fontSize: 13,
              color: "#868e96",
            }}
          >
            Updated{" "}
            {new Date(
              lastUpdate * 1000
            ).toLocaleTimeString()}
          </span>
        )}
      </header>

      {/* =====================================================
          OVERALL NIFTY BIAS
      ===================================================== */}

      <OverallNiftyBias
        rows={rows}
        atmStrike={atmStrike}
      />

      {/* =====================================================
          TRADE READINESS
      ===================================================== */}

      <TradeReadiness
        rows={rows}
        overallBias={overall.bias}
        marketState={overall.marketState}
        confidence={overall.confidence}
        atmStrike={atmStrike}
      />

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
        <OiTable rows={rows} />
      </div>

      {/* =====================================================
          HISTORY
      ===================================================== */}

      <HistoryPanel />
    </div>
  );
}