import type {
  SignalLifecycleResult,
} from "./signalLifecycleEngine";

interface Phase14LifecyclePanelProps {
  result: SignalLifecycleResult;
  spotPrice?: number | null;
}

function stateColor(
  state: SignalLifecycleResult["state"]
): string {
  switch (state) {
    case "TRIGGERED":
      return "#20c997";

    case "CONFIRMED":
      return "#51cf66";

    case "FORMING":
      return "#339af0";

    case "WEAKENING":
      return "#fcc419";

    case "INVALIDATED":
      return "#ff6b6b";

    case "DATA_NOT_READY":
      return "#868e96";

    case "WAIT":
    default:
      return "#adb5bd";
  }
}

function directionLabel(
  direction: SignalLifecycleResult["direction"]
): string {
  if (direction === "BULLISH") {
    return "▲ BULLISH";
  }

  if (direction === "BEARISH") {
    return "▼ BEARISH";
  }

  return "— NEUTRAL";
}

function metricColor(
  value: boolean
): string {
  return value
    ? "#20c997"
    : "#868e96";
}

function Metric({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div
      style={{
        padding: "10px 12px",
        borderRadius: 8,
        background: "#17191c",
        border: "1px solid #2b3035",
      }}
    >
      <div
        style={{
          fontSize: 10,
          color: "#868e96",
          letterSpacing: 0.7,
          fontWeight: 700,
        }}
      >
        {label}
      </div>

      <div
        style={{
          marginTop: 4,
          fontSize: 14,
          color: "#f1f3f5",
          fontWeight: 700,
        }}
      >
        {value}
      </div>
    </div>
  );
}

export default function Phase14LifecyclePanel({
  result,
  spotPrice,
}: Phase14LifecyclePanelProps) {
  const color =
    stateColor(result.state);

  return (
    <section
      style={{
        marginTop: 16,
        marginBottom: 16,
        padding: 16,
        borderRadius: 12,
        border: `1px solid ${color}`,
        background: "#111315",
        color: "#f8f9fa",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div>
          <div
            style={{
              fontSize: 11,
              color: "#868e96",
              fontWeight: 800,
              letterSpacing: 1,
            }}
          >
            PAVAN AI · PHASE 14
          </div>

          <div
            style={{
              marginTop: 3,
              fontSize: 18,
              fontWeight: 800,
            }}
          >
            SIGNAL LIFECYCLE
          </div>
        </div>

        <div
          style={{
            padding: "7px 14px",
            borderRadius: 999,
            background: color,
            color: "#111",
            fontWeight: 900,
            fontSize: 13,
          }}
        >
          {result.state}
        </div>
      </div>

      <div
        style={{
          marginTop: 14,
          display: "grid",
          gridTemplateColumns:
            "repeat(auto-fit, minmax(130px, 1fr))",
          gap: 8,
        }}
      >
        <Metric
          label="DIRECTION"
          value={directionLabel(result.direction)}
        />

        <Metric
          label="SPOT"
          value={
            typeof spotPrice === "number"
              ? spotPrice.toFixed(2)
              : "—"
          }
        />

        <Metric
          label="SCORE"
          value={`${result.score.toFixed(0)}/100`}
        />

        <Metric
          label="CONFIDENCE"
          value={`${result.confidence.toFixed(0)}%`}
        />

        <Metric
          label="ENTRY QUALITY"
          value={result.entryQuality}
        />

        <Metric
          label="CONFIRMATIONS"
          value={`${result.confirmationCount}/6`}
        />
      </div>

      <div
        style={{
          marginTop: 10,
          display: "grid",
          gridTemplateColumns:
            "repeat(auto-fit, minmax(110px, 1fr))",
          gap: 8,
        }}
      >
        <div
          style={{
            padding: 9,
            borderRadius: 7,
            background: "#17191c",
            border: "1px solid #2b3035",
          }}
        >
          <span
            style={{
              color: metricColor(
                result.freshMomentum
              ),
              fontWeight: 800,
            }}
          >
            {result.freshMomentum
              ? "✓"
              : "○"}{" "}
            3M + 1M
          </span>
        </div>

        <div
          style={{
            padding: 9,
            borderRadius: 7,
            background: "#17191c",
            border: "1px solid #2b3035",
          }}
        >
          <span
            style={{
              color: metricColor(
                result.oiConfirmed
              ),
              fontWeight: 800,
            }}
          >
            {result.oiConfirmed
              ? "✓"
              : "○"}{" "}
            OI
          </span>
        </div>

        <div
          style={{
            padding: 9,
            borderRadius: 7,
            background: "#17191c",
            border: "1px solid #2b3035",
          }}
        >
          <span
            style={{
              color: metricColor(
                result.volumeConfirmed
              ),
              fontWeight: 800,
            }}
          >
            {result.volumeConfirmed
              ? "✓"
              : "○"}{" "}
            RVOL
          </span>
        </div>

        <div
          style={{
            padding: 9,
            borderRadius: 7,
            background: "#17191c",
            border: "1px solid #2b3035",
          }}
        >
          <span
            style={{
              color:
                result.divergence === "NONE"
                  ? "#20c997"
                  : "#fcc419",
              fontWeight: 800,
            }}
          >
            {result.divergence === "NONE"
              ? "✓ NO DIV"
              : "⚠ DIV"}
          </span>
        </div>
      </div>

      <div
        style={{
          marginTop: 12,
          padding: 11,
          borderRadius: 8,
          background: "#17191c",
          border: "1px solid #2b3035",
          color: "#ced4da",
          fontSize: 13,
          lineHeight: 1.5,
        }}
      >
        <strong
          style={{
            color: "#f8f9fa",
          }}
        >
          Engine:
        </strong>{" "}
        {result.reason}
      </div>

      {result.divergence !== "NONE" && (
        <div
          style={{
            marginTop: 8,
            padding: 10,
            borderRadius: 8,
            background: "#241f12",
            border: "1px solid #665c25",
            color: "#ffe066",
            fontSize: 12,
            fontWeight: 700,
          }}
        >
          Divergence:{" "}
          {result.divergence}
        </div>
      )}

      {result.warnings.length > 0 && (
        <div
          style={{
            marginTop: 8,
            display: "flex",
            flexDirection: "column",
            gap: 4,
          }}
        >
          {result.warnings.map(
            (warning, index) => (
              <div
                key={`${warning}-${index}`}
                style={{
                  fontSize: 11,
                  color: "#adb5bd",
                }}
              >
                • {warning}
              </div>
            )
          )}
        </div>
      )}
    </section>
  );
}