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
    spotPrice !== null && spotPrice !== undefined && previousSpotPrice !== null && previousSpotPrice !== undefined
      ? spotPrice - previousSpotPrice
      : 0;

  const dirColor = getDirectionColor(direction);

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
                {spotPrice !== null && spotPrice !== undefined ? spotPrice.toFixed(2) : "--"}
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
              {direction.replace("_", " ")}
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
              {score.toFixed(0)} / 100
            </span>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
          {/* Confidence Meter */}
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: "11px", color: "#8b949e", textTransform: "uppercase" }}>Confidence</div>
            <div style={{ fontSize: "15px", fontWeight: "700", color: confidence >= 75 ? "#3fb950" : confidence >= 50 ? "#d29922" : "#f85149" }}>
              {confidence.toFixed(0)}%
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
            <span style={{ color: getDirectionColor(structure5m.direction), fontWeight: "700", fontSize: "14px" }}>
              {getArrow(structure5m.direction, structure5m.strength)} {structure5m.direction}
            </span>
          </div>
          <div style={cardSubtextStyle}>
            {structure5m.change >= 0 ? `+${structure5m.change}` : structure5m.change} pts ({structure5m.score.toFixed(0)}/25)
          </div>
        </div>

        {/* 3M Impulse */}
        <div style={cardStyle}>
          <div style={cardLabelStyle}>3M IMPULSE</div>
          <div style={{ display: "flex", alignItems: "center", gap: "6px", margin: "4px 0" }}>
            <span style={{ color: getDirectionColor(impulse3m.direction), fontWeight: "700", fontSize: "14px" }}>
              {getArrow(impulse3m.direction, impulse3m.strength)} {impulse3m.direction}
            </span>
          </div>
          <div style={cardSubtextStyle}>
            {impulse3m.change >= 0 ? `+${impulse3m.change}` : impulse3m.change} pts ({impulse3m.score.toFixed(0)}/25)
          </div>
        </div>

        {/* 1M Execution */}
        <div style={cardStyle}>
          <div style={cardLabelStyle}>1M EXECUTION</div>
          <div style={{ display: "flex", alignItems: "center", gap: "6px", margin: "4px 0" }}>
            <span style={{ color: getDirectionColor(execution1m.direction), fontWeight: "700", fontSize: "14px" }}>
              {getArrow(execution1m.direction)} {execution1m.direction}
            </span>
          </div>
          <div style={cardSubtextStyle}>
            {execution1m.change >= 0 ? `+${execution1m.change}` : execution1m.change} pts ({execution1m.score.toFixed(0)}/20)
          </div>
        </div>

        {/* OI Flow & Persistence */}
        <div style={cardStyle}>
          <div style={cardLabelStyle}>OI FLOW & PERSISTENCE</div>
          <div style={{ display: "flex", alignItems: "center", gap: "6px", margin: "4px 0" }}>
            <span style={{ color: getDirectionColor(oiFlow.bias), fontWeight: "700", fontSize: "13px" }}>
              {oiFlow.changePct >= 0 ? `+${oiFlow.changePct.toFixed(2)}%` : `${oiFlow.changePct.toFixed(2)}%`}
            </span>
            <span
              style={{
                fontSize: "10px",
                padding: "2px 5px",
                borderRadius: "3px",
                backgroundColor: oiFlow.acceleration === "ACCELERATING" ? "#238636" : "#21262d",
                color: "#f0f6fc",
              }}
            >
              {oiFlow.acceleration}
            </span>
          </div>
          <div style={cardSubtextStyle}>
            Persistence: <strong>{oiFlow.persistence}</strong> ({oiFlow.score.toFixed(0)}/15)
          </div>
        </div>

        {/* Relative Volume */}
        <div style={cardStyle}>
          <div style={cardLabelStyle}>RELATIVE VOLUME (RVOL)</div>
          <div style={{ display: "flex", alignItems: "center", gap: "6px", margin: "4px 0" }}>
            <span style={{ fontSize: "15px", fontWeight: "800", color: "#f0f6fc", fontFamily: "monospace" }}>
              {relativeVolume.ratio.toFixed(1)}x
            </span>
            <span
              style={{
                fontSize: "10px",
                fontWeight: "700",
                padding: "2px 6px",
                borderRadius: "3px",
                backgroundColor: `${getRvolColor(relativeVolume.level)}25`,
                color: getRvolColor(relativeVolume.level),
                border: `1px solid ${getRvolColor(relativeVolume.level)}50`,
              }}
            >
              {relativeVolume.level}
            </span>
          </div>
          <div style={cardSubtextStyle}>Score: {relativeVolume.score.toFixed(0)}/15</div>
        </div>
      </div>

      {/* Explanatory Rationale Box */}
      <div style={reasonContainerStyle}>
        <span style={{ color: "#58a6ff", fontWeight: "700", marginRight: "6px" }}>WHY:</span>
        <span style={{ color: "#c9d1d9", fontSize: "12px", lineHeight: "1.4" }}>{reason}</span>
      </div>

      {/* Compact Score Breakdown Progress */}
      <div style={breakdownContainerStyle}>
        <span style={{ fontSize: "10px", color: "#8b949e", textTransform: "uppercase" }}>Component Scoring:</span>
        <div style={scorePillStyle}>5M: {breakdown.structure5m.toFixed(0)}/25</div>
        <div style={scorePillStyle}>3M: {breakdown.impulse3m.toFixed(0)}/25</div>
        <div style={scorePillStyle}>1M: {breakdown.execution1m.toFixed(0)}/20</div>
        <div style={scorePillStyle}>OI: {breakdown.oi.toFixed(0)}/15</div>
        <div style={scorePillStyle}>RVOL: {breakdown.volume.toFixed(0)}/15</div>
        <div style={{ fontSize: "11px", fontWeight: "700", color: "#f0f6fc", marginLeft: "auto" }}>
          Total: {breakdown.total.toFixed(0)} / 100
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
