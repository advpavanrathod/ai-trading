import type { SniperDecisionResult } from "./sniperDecisionEngine";

interface SniperDecisionPanelProps {
  decision: SniperDecisionResult;
}

function getStateColor(
  state: SniperDecisionResult["state"]
): string {
  switch (state) {
    case "TRADE_READY":
      return "#20c997";

    case "AVOID":
      return "#e03131";

    case "DATA_NOT_READY":
      return "#868e96";

    case "WAIT":
    default:
      return "#f59f00";
  }
}

// function formatPrice(value: number | null): string {
//   return value === null ? "—" : value.toFixed(2);
// }

function getStateLabel(
  state: SniperDecisionResult["state"]
): string {
  switch (state) {
    case "TRADE_READY":
      return "TRADE READY";

    case "AVOID":
      return "AVOID";

    case "DATA_NOT_READY":
      return "DATA NOT READY";

    case "WAIT":
    default:
      return "WAIT";
  }
}

function formatNumber(
  value: number | null | undefined
): string {
  if (
    value === null ||
    value === undefined ||
    !Number.isFinite(value)
  ) {
    return "—";
  }

  return value.toFixed(2);
}

function getFactorColor(
  status: SniperDecisionResult["factors"][number]["status"]
): string {
  switch (status) {
    case "PASS":
      return "#20c997";

    case "FAIL":
      return "#e03131";

    case "NOT_READY":
      return "#f59f00";

    case "NEUTRAL":
    default:
      return "#adb5bd";
  }
}

export function SniperDecisionPanel({
  decision,
}: SniperDecisionPanelProps) {
  const stateColor = getStateColor(decision.state);
  console.log("SniperDecisionPanel decision:", decision);

  const directionColor =
    decision.direction === "LONG"
      ? "#20c997"
      : decision.direction === "SHORT"
        ? "#e03131"
        : "#adb5bd";

  return (
    <section
      style={{
        marginTop: 20,
        padding: 20,
        borderRadius: 14,
        border: `1px solid ${stateColor}`,
        background: "#111827",
        color: "#f8f9fa",
        boxShadow:
          "0 8px 30px rgba(0,0,0,0.25)",
      }}
    >
      {/* =====================================================
          HEADER
      ===================================================== */}

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 16,
          flexWrap: "wrap",
        }}
      >
        <div>
          <div
            style={{
              fontSize: 12,
              fontWeight: 700,
              letterSpacing: 1.2,
              color: "#adb5bd",
            }}
          >
            PAVAN AI
          </div>

          <h2
            style={{
              margin: "4px 0 0",
              fontSize: 22,
            }}
          >
            SNIPER DECISION
          </h2>
        </div>

        <div
          style={{
            padding: "8px 16px",
            borderRadius: 999,
            background: stateColor,
            color: "#111",
            fontWeight: 800,
            fontSize: 14,
          }}
        >
          {getStateLabel(decision.state)}
        </div>
      </div>

      {/* =====================================================
          PRIMARY DECISION
      ===================================================== */}

      <div
        style={{
          marginTop: 18,
          display: "grid",
          gridTemplateColumns:
            "repeat(auto-fit, minmax(150px, 1fr))",
          gap: 12,
        }}
      >
        <Metric
          label="DIRECTION"
          value={decision?.direction ?? "—"}
          valueColor={directionColor}
        />

        <Metric
          label="SCORE"
          value={formatNumber(decision.score)}
        />

        <Metric
          label="TRIGGER"
          value={decision.triggerType}
        />

        <Metric
          label="TRIGGER READY"
          value={
            decision.triggerReady
              ? "YES"
              : "NO"
          }
          valueColor={
            decision.triggerReady
              ? "#20c997"
              : "#f59f00"
          }
        />
      </div>

      {/* =====================================================
          TRADE PLAN
      ===================================================== */}

      <div style={{ marginTop: 18 }}>
        <SectionTitle title="TRADE PLAN" />

        <div
          style={{
            display: "grid",
            gridTemplateColumns:
              "repeat(auto-fit, minmax(130px, 1fr))",
            gap: 10,
          }}
        >
          <Metric
            label="ENTRY"
            value={formatNumber(
              decision.entryPrice
            )}
          />

          <Metric
            label="STOP LOSS"
            value={formatNumber(
              decision.stopLoss
            )}
            valueColor="#ff8787"
          />

          <Metric
            label="TARGET 1"
            value={formatNumber(
              decision.target1
            )}
            valueColor="#69db7c"
          />

          <Metric
            label="TARGET 2"
            value={formatNumber(
              decision.target2
            )}
            valueColor="#51cf66"
          />

          <Metric
            label="RISK"
            value={formatNumber(
              decision.risk
            )}
          />

          <Metric
            label="REWARD 1"
            value={formatNumber(
              decision.reward1
            )}
          />

          <Metric
            label="REWARD 2"
            value={formatNumber(
              decision.reward2
            )}
          />

          <Metric
            label="R:R 1"
            value={formatNumber(
              decision.riskReward1
            )}
            valueColor="#74c0fc"
          />

          <Metric
            label="R:R 2"
            value={formatNumber(
              decision.riskReward2
            )}
            valueColor="#74c0fc"
          />
        </div>
      </div>

      {/* =====================================================
          DECISION REASON
      ===================================================== */}

      <div style={{ marginTop: 18 }}>
        <SectionTitle title="DECISION REASON" />

        <div
          style={{
            padding: 14,
            borderRadius: 10,
            background: "#1f2937",
            color: "#dee2e6",
            lineHeight: 1.5,
            fontSize: 14,
          }}
        >
          {decision.reason ||
            "No decision reason available."}
        </div>
      </div>

      {/* =====================================================
          DECISION FACTORS
      ===================================================== */}

      {decision.factors.length > 0 && (
        <div style={{ marginTop: 18 }}>
          <SectionTitle title="DECISION FACTORS" />

          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            {decision.factors.map(
              (factor, index) => {
                const factorColor =
                  getFactorColor(
                    factor.status
                  );

                return (
                  <div
                    key={`${factor.key}-${index}`}
                    style={{
                      padding: 11,
                      borderRadius: 9,
                      background: "#1f2937",
                      border:
                        "1px solid #374151",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent:
                          "space-between",
                        alignItems:
                          "center",
                        gap: 10,
                      }}
                    >
                      <strong
                        style={{
                          fontSize: 13,
                          color:
                            "#f1f3f5",
                        }}
                      >
                        {factor.label}
                      </strong>

                      <span
                        style={{
                          padding:
                            "3px 8px",
                          borderRadius: 999,
                          fontSize: 10,
                          fontWeight: 800,
                          color:
                            factorColor,
                          border: `1px solid ${factorColor}`,
                        }}
                      >
                        {factor.status}
                      </span>
                    </div>

                    <div
                      style={{
                        marginTop: 5,
                        fontSize: 12,
                        color:
                          "#adb5bd",
                        lineHeight: 1.4,
                      }}
                    >
                      {factor.reason}
                    </div>
                  </div>
                );
              }
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/* ============================================================
   UI HELPERS
============================================================ */

function SectionTitle({
  title,
}: {
  title: string;
}) {
  return (
    <div
      style={{
        marginBottom: 10,
        fontSize: 12,
        fontWeight: 800,
        letterSpacing: 1,
        color: "#868e96",
      }}
    >
      {title}
    </div>
  );
}

function Metric({
  label,
  value,
  valueColor = "#f8f9fa",
}: {
  label: string;
  value: string | number;
  valueColor?: string;
}) {
  return (
    <div
      style={{
        padding: 12,
        borderRadius: 10,
        background: "#1f2937",
        border: "1px solid #374151",
      }}
    >
      <div
        style={{
          fontSize: 10,
          fontWeight: 700,
          color: "#868e96",
          letterSpacing: 0.8,
        }}
      >
        {label}
      </div>

      <div
        style={{
          marginTop: 5,
          fontSize: 16,
          fontWeight: 800,
          color: valueColor,
          wordBreak: "break-word",
        }}
      >
        {value}
      </div>
    </div>
  );
}

export default SniperDecisionPanel;