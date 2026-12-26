import React from "react";
import type { MarketSignal } from "../types";

interface MarketSignalDiagnosticProps {
  marketSignal?: MarketSignal | null;
  spotPrice?: number | null;
  previousSpotPrice?: number | null;
}

export const MarketSignalDiagnostic: React.FC<MarketSignalDiagnosticProps> = ({
  marketSignal,
  spotPrice,
  previousSpotPrice,
}) => {
  if (!marketSignal) {
    return (
      <div style={containerStyle}>
        <div style={{ color: "#8b949e", fontSize: "13px", padding: "12px", textAlign: "center" }}>
          ⏳ Initializing NIFTY Real-time Signal Engine... Waiting for authoritative market stream.
        </div>
      </div>
    );
  }

  const {
    direction,
    score,
    confidence,
    structure5m,
    impulse3m,
    execution1m,
    oiFlow,
    relativeVolume,
    reason,
    breakdown,
  } = marketSignal;

  const isFiniteNum = (v: unknown): v is number =>
    typeof v === "number" && Number.isFinite(v);
  const fmtFixed = (v: unknown, digits: number, fallback = "--"): string =>
    isFiniteNum(v) ? v.toFixed(digits) : fallback;
  const fmtSigned = (v: unknown, digits?: number): string => {
    if (!isFiniteNum(v)) return "--";
    const formatted = digits !== undefined ? v.toFixed(digits) : String(v);
    return v >= 0 ? `+${formatted}` : formatted;
  };

  const safeDirection = typeof direction === "string" && direction ? direction : "NEUTRAL";
  const safeReason = typeof reason === "string" && reason ? reason : "--";
  const s5Dir = structure5m?.direction ?? "NEUTRAL";
  const s3Dir = impulse3m?.direction ?? "NEUTRAL";
  const s1Dir = execution1m?.direction ?? "NEUTRAL";
  const oiBias = oiFlow?.bias ?? "NEUTRAL";
  const oiAccel = oiFlow?.acceleration ?? "--";
  const oiPersistence = oiFlow?.persistence ?? "--";
  const rvolLevel = relativeVolume?.level ?? "LOW";

  // Direction color helper
  const getDirectionColor = (dir: string) => {
    switch (dir) {
      case "STRONG_BULLISH":
        return "#2ea043"; // Bright green
      case "BULLISH":
      case "EARLY_BULLISH":
        return "#3fb950"; // Green
      case "STRONG_BEARISH":
        return "#f85149"; // Bright red
      case "BEARISH":
      case "EARLY_BEARISH":
        return "#da3633"; // Red
      case "CONFLICT":
        return "#d29922"; // Amber / warning
      default:
        return "#8b949e"; // Neutral slate
    }
  };

  const getRvolColor = (level: string) => {
    switch (level) {
      case "EXCEPTIONAL":
        return "#a371f7"; // Purple
      case "STRONG":
        return "#2ea043";
      case "ELEVATED":
        return "#58a6ff";
      case "NORMAL":
        return "#8b949e";
      default:
        return "#6e7681";
    }
  };

  const getArrow = (dir: string, strength?: string) => {
    if (dir === "BULLISH") {
      return strength === "EXPLOSIVE" || strength === "STRONG" ? "▲▲" : "▲";
    }
    if (dir === "BEARISH") {
      return strength === "EXPLOSIVE" || strength === "STRONG" ? "▼▼" : "▼";
    }
    return "▬";
  };

  const spotDiff =
    isFiniteNum(spotPrice) && isFiniteNum(previousSpotPrice)
      ? spotPrice - previousSpotPrice
      : 0;

  const dirColor = getDirectionColor(safeDirection);
  const confidenceColor = isFiniteNum(confidence)
    ? confidence >= 75
      ? "#3fb950"
      : confidence >= 50
        ? "#d29922"
        : "#f85149"
    : "#8b949e";

  return (
    <div style={containerStyle}>
      {/* Top Main Status Bar */}
      <div style={headerRowStyle}>
        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ fontSize: "11px", color: "#8b949e", textTransform: "uppercase", letterSpacing: "0.5px" }}>
              NIFTY SPOT
            </span>
            <div style={{ display: "flex", alignItems: "baseline", gap: "6px" }}>
              <span style={{ fontSize: "18px", fontWeight: "700", color: "#f0f6fc", fontFamily: "monospace" }}>
                {fmtFixed(spotPrice, 2)}
              </span>
              {spotDiff !== 0 && (
                <span
                  style={{
                    fontSize: "11px",
                    fontWeight: "600",
                    color: spotDiff > 0 ? "#3fb950" : "#f85149",
                  }}
                >
                  {spotDiff > 0 ? `+${spotDiff.toFixed(2)}` : spotDiff.toFixed(2)}
                </span>
              )}
            </div>
          </div>

          <div
            style={{
              padding: "6px 14px",
              borderRadius: "6px",
              backgroundColor: `${dirColor}20`,
              border: `1px solid ${dirColor}60`,
              display: "flex",
              alignItems: "center",
              gap: "8px",
            }}
          >
            <span style={{ fontSize: "16px", fontWeight: "800", color: dirColor, letterSpacing: "0.5px" }}>
              {safeDirection.replace("_", " ")}
            </span>
            <span
              style={{
                fontSize: "13px",
                fontWeight: "700",
                color: "#f0f6fc",
                backgroundColor: "#21262d",
                padding: "2px 8px",
                borderRadius: "4px",
              }}
            >
              {fmtFixed(score, 0)} / 100
            </span>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
          {/* Confidence Meter */}
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: "11px", color: "#8b949e", textTransform: "uppercase" }}>Confidence</div>
            <div style={{ fontSize: "15px", fontWeight: "700", color: confidenceColor }}>
              {fmtFixed(confidence, 0)}%
            </div>
          </div>
        </div>
      </div>

      {/* 5-Column Core Indicator Grid */}
      <div style={gridStyle}>
        {/* 5M Structure */}
        <div style={cardStyle}>
          <div style={cardLabelStyle}>5M STRUCTURE</div>
          <div style={{ display: "flex", alignItems: "center", gap: "6px", margin: "4px 0" }}>
            <span style={{ color: getDirectionColor(s5Dir), fontWeight: "700", fontSize: "14px" }}>
              {getArrow(s5Dir, structure5m?.strength)} {s5Dir}
            </span>
          </div>
          <div style={cardSubtextStyle}>
            {fmtSigned(structure5m?.change)} pts ({fmtFixed(structure5m?.score, 0)}/25)
          </div>
        </div>

        {/* 3M Impulse */}
        <div style={cardStyle}>
          <div style={cardLabelStyle}>3M IMPULSE</div>
          <div style={{ display: "flex", alignItems: "center", gap: "6px", margin: "4px 0" }}>
            <span style={{ color: getDirectionColor(s3Dir), fontWeight: "700", fontSize: "14px" }}>
              {getArrow(s3Dir, impulse3m?.strength)} {s3Dir}
            </span>
          </div>
          <div style={cardSubtextStyle}>
            {fmtSigned(impulse3m?.change)} pts ({fmtFixed(impulse3m?.score, 0)}/25)
          </div>
        </div>

        {/* 1M Execution */}
        <div style={cardStyle}>
          <div style={cardLabelStyle}>1M EXECUTION</div>
          <div style={{ display: "flex", alignItems: "center", gap: "6px", margin: "4px 0" }}>
            <span style={{ color: getDirectionColor(s1Dir), fontWeight: "700", fontSize: "14px" }}>
              {getArrow(s1Dir)} {s1Dir}
            </span>
          </div>
          <div style={cardSubtextStyle}>
            {fmtSigned(execution1m?.change)} pts ({fmtFixed(execution1m?.score, 0)}/20)
          </div>
        </div>

        {/* OI Flow & Persistence */}
        <div style={cardStyle}>
          <div style={cardLabelStyle}>OI FLOW & PERSISTENCE</div>
          <div style={{ display: "flex", alignItems: "center", gap: "6px", margin: "4px 0" }}>
            <span style={{ color: getDirectionColor(oiBias), fontWeight: "700", fontSize: "13px" }}>
              {isFiniteNum(oiFlow?.changePct) ? `${fmtSigned(oiFlow.changePct, 2)}%` : "--"}
            </span>
            <span
              style={{
                fontSize: "10px",
                padding: "2px 5px",
                borderRadius: "3px",
                backgroundColor: oiAccel === "ACCELERATING" ? "#238636" : "#21262d",
                color: "#f0f6fc",
              }}
            >
              {oiAccel}
            </span>
          </div>
          <div style={cardSubtextStyle}>
            Persistence: <strong>{oiPersistence}</strong> ({fmtFixed(oiFlow?.score, 0)}/15)
          </div>
        </div>

        {/* Relative Volume */}
        <div style={cardStyle}>
          <div style={cardLabelStyle}>RELATIVE VOLUME (RVOL)</div>
          <div style={{ display: "flex", alignItems: "center", gap: "6px", margin: "4px 0" }}>
            <span style={{ fontSize: "15px", fontWeight: "800", color: "#f0f6fc", fontFamily: "monospace" }}>
              {fmtFixed(relativeVolume?.ratio, 1)}x
            </span>
            <span
              style={{
                fontSize: "10px",
                fontWeight: "700",
                padding: "2px 6px",
                borderRadius: "3px",
                backgroundColor: `${getRvolColor(rvolLevel)}25`,
                color: getRvolColor(rvolLevel),
                border: `1px solid ${getRvolColor(rvolLevel)}50`,
              }}
            >
              {rvolLevel}
            </span>
          </div>
          <div style={cardSubtextStyle}>Score: {fmtFixed(relativeVolume?.score, 0)}/15</div>
        </div>
      </div>

      {/* Explanatory Rationale Box */}
      <div style={reasonContainerStyle}>
        <span style={{ color: "#58a6ff", fontWeight: "700", marginRight: "6px" }}>WHY:</span>
        <span style={{ color: "#c9d1d9", fontSize: "12px", lineHeight: "1.4" }}>{safeReason}</span>
      </div>

      {/* Compact Score Breakdown Progress */}
      <div style={breakdownContainerStyle}>
        <span style={{ fontSize: "10px", color: "#8b949e", textTransform: "uppercase" }}>Component Scoring:</span>
        <div style={scorePillStyle}>5M: {fmtFixed(breakdown?.structure5m, 0)}/25</div>
        <div style={scorePillStyle}>3M: {fmtFixed(breakdown?.impulse3m, 0)}/25</div>
        <div style={scorePillStyle}>1M: {fmtFixed(breakdown?.execution1m, 0)}/20</div>
        <div style={scorePillStyle}>OI: {fmtFixed(breakdown?.oi, 0)}/15</div>
        <div style={scorePillStyle}>RVOL: {fmtFixed(breakdown?.volume, 0)}/15</div>
        <div style={{ fontSize: "11px", fontWeight: "700", color: "#f0f6fc", marginLeft: "auto" }}>
          Total: {fmtFixed(breakdown?.total, 0)} / 100
        </div>
      </div>
    </div>
  );
};

// ============================================================
// STYLES
// ============================================================

const containerStyle: React.CSSProperties = {
  backgroundColor: "#0d1117",
  border: "1px solid #30363d",
  borderRadius: "8px",
  padding: "14px 18px",
  marginBottom: "16px",
  boxShadow: "0 4px 12px rgba(0, 0, 0, 0.4)",
};

const headerRowStyle: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  paddingBottom: "12px",
  borderBottom: "1px solid #21262d",
  marginBottom: "12px",
  flexWrap: "wrap",
  gap: "10px",
};

const gridStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
  gap: "10px",
  marginBottom: "12px",
};

const cardStyle: React.CSSProperties = {
  backgroundColor: "#161b22",
  border: "1px solid #21262d",
  borderRadius: "6px",
  padding: "8px 12px",
};

const cardLabelStyle: React.CSSProperties = {
  fontSize: "10px",
  fontWeight: "700",
  color: "#8b949e",
  letterSpacing: "0.5px",
};

const cardSubtextStyle: React.CSSProperties = {
  fontSize: "11px",
  color: "#8b949e",
};

const reasonContainerStyle: React.CSSProperties = {
  backgroundColor: "#161b22",
  borderLeft: "3px solid #58a6ff",
  borderRadius: "4px",
  padding: "8px 12px",
  marginBottom: "10px",
  display: "flex",
  alignItems: "center",
};

const breakdownContainerStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "8px",
  flexWrap: "wrap",
  fontSize: "11px",
};

const scorePillStyle: React.CSSProperties = {
  backgroundColor: "#21262d",
  color: "#c9d1d9",
  padding: "2px 6px",
  borderRadius: "4px",
  fontSize: "10px",
  fontFamily: "monospace",
};
