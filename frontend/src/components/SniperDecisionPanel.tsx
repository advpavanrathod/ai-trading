import type { SniperDecisionResult } from "./sniperDecisionEngine";
import type { LegStatus } from "./sniperAgreementEngine";
import type { PriceActionResult } from "./priceActionEngine";
import type { FreshnessEvaluation, SignalPersistenceState } from "./signalPersistenceEngine";
import type { SniperExecutionResult } from "./sniperExecutionEngine";
import type { OptionExecutionResult } from "./optionExecutionEngine";

interface SniperDecisionPanelProps {
  decision: SniperDecisionResult;
  priceAction?: PriceActionResult | null;
  dataFreshness?: FreshnessEvaluation | null;
  signalPersistence?: SignalPersistenceState | null;
  executionPlan?: SniperExecutionResult | null;
  optionPlan?: OptionExecutionResult | null;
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
  status: LegStatus | SniperDecisionResult["factors"][number]["status"]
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

function getLiquidityColor(state: string | undefined): string {
  switch (state) {
    case "HIGH":
      return "#20c997";
    case "MEDIUM":
      return "#f59f00";
    case "LOW":
      return "#e03131";
    case "NOT_READY":
    default:
      return "#868e96";
  }
}

export function SniperDecisionPanel({
  decision,
  priceAction,
  dataFreshness,
  signalPersistence,
  executionPlan,
  optionPlan,
}: SniperDecisionPanelProps) {
  const stateColor = getStateColor(decision.state);

  const directionColor =
    decision.direction === "LONG"
      ? "#20c997"
      : decision.direction === "SHORT"
        ? "#e03131"
        : "#adb5bd";

  const agreement = decision.agreement;
  const liquidity = decision.liquidity ?? agreement?.liquidity;
  const opt = optionPlan ?? decision.optionExecutionPlan;

  return (
    <section
      style={{
        marginTop: 20,
        marginBottom: 20,
        padding: 20,
        borderRadius: 14,
        border: `1px solid ${stateColor}`,
        background: "#111827",
        color: "#f8f9fa",
        boxShadow: "0 8px 30px rgba(0,0,0,0.25)",
      }}
    >
      {/* =====================================================
          HEADER & STATUS BADGES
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
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          {agreement && (
            <div
              style={{
                padding: "6px 12px",
                borderRadius: 999,
                background: "#1f2937",
                border: `1px solid ${
                  agreement.state === "SNIPER_ARMED"
                    ? "#20c997"
                    : agreement.state === "AVOID"
                      ? "#e03131"
                      : "#f59f00"
                }`,
                color:
                  agreement.state === "SNIPER_ARMED"
                    ? "#20c997"
                    : agreement.state === "AVOID"
                      ? "#e03131"
                      : "#f59f00",
                fontWeight: 700,
                fontSize: 12,
              }}
            >
              AGREEMENT: {agreement.state} ({agreement.agreementCount}/{agreement.legs.length})
            </div>
          )}

          {liquidity && (
            <div
              style={{
                padding: "6px 12px",
                borderRadius: 999,
                background: "#1f2937",
                border: `1px solid ${getLiquidityColor(liquidity.state)}`,
                color: getLiquidityColor(liquidity.state),
                fontWeight: 700,
                fontSize: 12,
              }}
            >
              LIQUIDITY: {liquidity.state}
            </div>
          )}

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
      </div>

      {/* =====================================================
          PRIMARY DECISION METRICS
      ===================================================== */}

      <div
        style={{
          marginTop: 18,
          display: "grid",
          gridTemplateColumns:
            "repeat(auto-fit, minmax(140px, 1fr))",
          gap: 12,
        }}
      >
        <Metric
          label="DIRECTION"
          value={decision?.direction ?? "—"}
          valueColor={directionColor}
        />

        <Metric
          label="QUALITY SCORE"
          value={`${formatNumber(decision.score)} / 100`}
          valueColor={decision.score >= 80 ? "#20c997" : decision.score >= 60 ? "#f59f00" : "#adb5bd"}
        />

        <Metric
          label="TRIGGER TYPE"
          value={decision.triggerType}
        />

        <Metric
          label="TRIGGER READY"
          value={decision.triggerReady ? "YES" : "NO"}
          valueColor={decision.triggerReady ? "#20c997" : "#f59f00"}
        />

        <Metric
          label="AGREEMENT LEGS"
          value={
            agreement
              ? `${agreement.agreementCount} / ${agreement.legs.length} (Req ${agreement.requiredAgreement})`
              : "—"
          }
          valueColor={
            agreement && agreement.agreementCount >= agreement.requiredAgreement
              ? "#20c997"
              : "#f59f00"
          }
        />

        <Metric
          label="LIQUIDITY SCORE"
          value={liquidity ? `${liquidity.score} / 100` : "—"}
          valueColor={getLiquidityColor(liquidity?.state)}
        />

        <Metric
          label="DATA FRESHNESS"
          value={dataFreshness ? `${dataFreshness.status} (${dataFreshness.ageSeconds}s)` : "FRESH"}
          valueColor={
            dataFreshness?.status === "FRESH"
              ? "#20c997"
              : dataFreshness?.status === "AGING"
                ? "#f59f00"
                : "#e03131"
          }
        />

        <Metric
          label="PERSISTENCE"
          value={
            signalPersistence
              ? `${signalPersistence.confirmationCount} snaps (${signalPersistence.hysteresisState})`
              : "READY"
          }
          valueColor={
            signalPersistence?.isConfirmed
              ? "#20c997"
              : signalPersistence?.hysteresisState === "CONFIRMING"
                ? "#74c0fc"
                : "#adb5bd"
          }
        />
      </div>

      {/* =====================================================
          OPTION BUYER EXECUTION PLAN (STEP 47C)
      ===================================================== */}

      <div style={{ marginTop: 18 }}>
        <SectionTitle title="OPTION BUYER EXECUTION PLAN" />

        <div
          style={{
            display: "grid",
            gridTemplateColumns:
              "repeat(auto-fit, minmax(130px, 1fr))",
            gap: 10,
          }}
        >
          <Metric
            label="CONTRACT"
            value={opt?.contract ?? (decision.direction === "LONG" ? "ATM CE" : decision.direction === "SHORT" ? "ATM PE" : "—")}
            valueColor="#74c0fc"
          />

          <Metric
            label="OPTION LTP"
            value={opt?.optionLtp !== null && opt?.optionLtp !== undefined ? `₹${formatNumber(opt.optionLtp)}` : "—"}
          />

          <Metric
            label="OPTION ENTRY"
            value={opt?.optionEntry !== null && opt?.optionEntry !== undefined ? `₹${formatNumber(opt.optionEntry)}` : "—"}
            valueColor="#20c997"
          />

          <Metric
            label="OPTION SL"
            value={opt?.optionStopLoss !== null && opt?.optionStopLoss !== undefined ? `₹${formatNumber(opt.optionStopLoss)}` : "—"}
            valueColor="#ff8787"
          />

          <Metric
            label="TARGET 1 (1.5R)"
            value={opt?.target1 !== null && opt?.target1 !== undefined ? `₹${formatNumber(opt.target1)}` : "—"}
            valueColor="#69db7c"
          />

          <Metric
            label="TARGET 2 (2.5R)"
            value={opt?.target2 !== null && opt?.target2 !== undefined ? `₹${formatNumber(opt.target2)}` : "—"}
            valueColor="#51cf66"
          />

          <Metric
            label="OPTION RISK"
            value={opt?.optionRisk ? `₹${formatNumber(opt.optionRisk)}` : "—"}
          />

          <Metric
            label="R:R 1"
            value={opt?.riskReward1 ? `${opt.riskReward1}R` : "1.5R"}
            valueColor="#74c0fc"
          />

          <Metric
            label="R:R 2"
            value={opt?.riskReward2 ? `${opt.riskReward2}R` : "2.5R"}
            valueColor="#74c0fc"
          />

          <Metric
            label="OPTION STATE"
            value={opt?.state ?? (decision.state === "TRADE_READY" ? "EXECUTION_READY" : "WAIT")}
            valueColor={
              opt?.state === "EXECUTION_READY" || decision.state === "TRADE_READY"
                ? "#20c997"
                : opt?.state === "RETEST_CONFIRMED" || opt?.state === "READY_FOR_RESUMPTION"
                  ? "#74c0fc"
                  : "#adb5bd"
            }
          />
        </div>
      </div>

      {/* =====================================================
          UNDERLYING SPOT PLAN (INDEX LEVELS)
      ===================================================== */}

      <div style={{ marginTop: 18 }}>
        <SectionTitle title="UNDERLYING SPOT PLAN" />

        <div
          style={{
            display: "grid",
            gridTemplateColumns:
              "repeat(auto-fit, minmax(130px, 1fr))",
            gap: 10,
          }}
        >
          <Metric
            label="SPOT EXEC STATE"
            value={executionPlan?.state ?? (decision.state === "TRADE_READY" ? "EXECUTION_READY" : "WAIT")}
            valueColor={
              executionPlan?.state === "EXECUTION_READY" || decision.state === "TRADE_READY"
                ? "#20c997"
                : executionPlan?.state === "RETEST_CONFIRMED" || executionPlan?.state === "READY_FOR_RESUMPTION"
                  ? "#74c0fc"
                  : "#adb5bd"
            }
          />

          <Metric
            label="5M STRUCTURE"
            value={
              executionPlan?.structureValidity === "VALID"
                ? "VALID"
                : executionPlan?.structureStatus === "INSUFFICIENT_HISTORY"
                  ? "INSUFFICIENT_HISTORY"
                  : (executionPlan?.structureValidity ?? "WAITING FOR 5M STRUCTURE")
            }
            valueColor={
              executionPlan?.structureValidity === "VALID"
                ? "#20c997"
                : executionPlan?.structureValidity === "INVALIDATED"
                  ? "#ff8787"
                  : "#adb5bd"
            }
          />

          <Metric
            label="SPOT ENTRY"
            value={formatNumber(decision.entryPrice)}
          />

          <Metric
            label="SPOT ENTRY ZONE"
            value={
              decision.entryLow !== null && decision.entryHigh !== null
                ? `${formatNumber(decision.entryLow)} - ${formatNumber(decision.entryHigh)}`
                : "—"
            }
            valueColor="#74c0fc"
          />

          <Metric
            label="SL REFERENCE"
            value={
              executionPlan?.stopReferencePrice !== null && executionPlan?.stopReferencePrice !== undefined
                ? `${formatNumber(executionPlan.stopReferencePrice)} (${decision.direction === "LONG" ? "5M Swing Low" : "5M Swing High"})`
                : "—"
            }
            valueColor="#74c0fc"
          />

          <Metric
            label="SPOT INVALIDATION (SL)"
            value={formatNumber(decision.stopLoss)}
            valueColor="#ff8787"
          />

          <Metric
            label="STRUCTURAL TARGET"
            value={
              executionPlan?.structuralTarget !== null && executionPlan?.structuralTarget !== undefined
                ? `${formatNumber(executionPlan.structuralTarget)} (${decision.direction === "LONG" ? "5M Swing High" : "5M Swing Low"})`
                : (decision.target1 !== null ? formatNumber(decision.target1) : "—")
            }
            valueColor="#69db7c"
          />

          <Metric
            label="SPOT TARGET 2 (2.5R)"
            value={formatNumber(decision.target2)}
            valueColor="#51cf66"
          />

          <Metric
            label="SPOT RISK"
            value={decision.risk ? `${formatNumber(decision.risk)} pts` : "—"}
          />

          <Metric
            label="SPOT R:R 1"
            value={decision.riskReward1 ? `${formatNumber(decision.riskReward1)}R` : "1.5R"}
            valueColor="#74c0fc"
          />

          <Metric
            label="SPOT R:R 2 (2.5R)"
            value={decision.riskReward2 ? `${formatNumber(decision.riskReward2)}R` : "2.5R"}
            valueColor="#74c0fc"
          />
        </div>
      </div>

      {/* =====================================================
          VOLATILITY & DYNAMIC ATR THRESHOLDS (STEP 40)
      ===================================================== */}

      {priceAction && (
        <div style={{ marginTop: 18 }}>
          <SectionTitle title="SPOT VOLATILITY & DYNAMIC ATR THRESHOLDS" />

          <div
            style={{
              display: "grid",
              gridTemplateColumns:
                "repeat(auto-fit, minmax(130px, 1fr))",
              gap: 10,
            }}
          >
            <Metric
              label="SPOT ATR (14M)"
              value={priceAction.atr ? `${formatNumber(priceAction.atr)} pts` : "UNAVAILABLE"}
              valueColor={priceAction.atr ? "#74c0fc" : "#adb5bd"}
            />

            <Metric
              label="VOLATILITY STATE"
              value={priceAction.volatilityState ?? "UNAVAILABLE"}
              valueColor={
                priceAction.volatilityState === "HIGH"
                  ? "#ff8787"
                  : priceAction.volatilityState === "NORMAL"
                    ? "#20c997"
                    : priceAction.volatilityState === "LOW"
                      ? "#74c0fc"
                      : "#adb5bd"
              }
            />

            <Metric
              label="1M THRESHOLD"
              value={priceAction.thresholds ? `${priceAction.thresholds.oneMin} pts` : "4.0 pts"}
            />

            <Metric
              label="3M THRESHOLD"
              value={priceAction.thresholds ? `${priceAction.thresholds.threeMin} pts` : "6.0 pts"}
            />

            <Metric
              label="5M THRESHOLD"
              value={priceAction.thresholds ? `${priceAction.thresholds.fiveMin} pts` : "9.0 pts"}
            />

            <Metric
              label="15M THRESHOLD"
              value={priceAction.thresholds ? `${priceAction.thresholds.fifteenMin} pts` : "18.0 pts"}
            />
          </div>
        </div>
      )}

      {/* =====================================================
          SNIPER AGREEMENT LEGS (8-LEG MATRIX)
      ===================================================== */}

      {agreement && agreement.legs.length > 0 && (
        <div style={{ marginTop: 22 }}>
          <SectionTitle title={`AGREEMENT ENGINE LEGS (${agreement.agreementCount}/${agreement.legs.length} PASS)`} />

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
              gap: 10,
            }}
          >
            {agreement.legs.map((leg, index) => {
              const color = getFactorColor(leg.status);

              return (
                <div
                  key={`${leg.key}-${index}`}
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    background: "#1f2937",
                    border: `1px solid ${leg.status === "PASS" ? "#374151" : color}`,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <strong
                      style={{
                        fontSize: 13,
                        color: "#f1f3f5",
                      }}
                    >
                      {leg.label}
                    </strong>

                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      {leg.direction && (
                        <span
                          style={{
                            fontSize: 10,
                            fontWeight: 700,
                            color: leg.direction === "LONG" ? "#20c997" : "#e03131",
                          }}
                        >
                          {leg.direction}
                        </span>
                      )}

                      <span
                        style={{
                          padding: "2px 7px",
                          borderRadius: 999,
                          fontSize: 10,
                          fontWeight: 800,
                          color: color,
                          border: `1px solid ${color}`,
                        }}
                      >
                        {leg.status} ({leg.points}/{leg.maxPoints})
                      </span>
                    </div>
                  </div>

                  <div
                    style={{
                      marginTop: 6,
                      fontSize: 12,
                      color: "#adb5bd",
                      lineHeight: 1.4,
                    }}
                  >
                    {leg.reason}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* =====================================================
          LIQUIDITY & HARD VETOES
      ===================================================== */}

      {(liquidity || (agreement && agreement.hardVetoes.length > 0)) && (
        <div style={{ marginTop: 18 }}>
          <SectionTitle title="LIQUIDITY & MARKET SAFETY" />

          <div
            style={{
              padding: 14,
              borderRadius: 10,
              background: "#1f2937",
              border: "1px solid #374151",
              fontSize: 13,
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            {liquidity && (
              <div>
                <strong style={{ color: getLiquidityColor(liquidity.state) }}>
                  Liquidity ({liquidity.state} - {liquidity.score}/100):
                </strong>{" "}
                <span style={{ color: "#dee2e6" }}>{liquidity.reason}</span>
              </div>
            )}

            {agreement && agreement.hardVetoes.length > 0 && (
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
                <strong style={{ color: "#e03131" }}>Active Vetoes:</strong>
                {agreement.hardVetoes.map((veto, idx) => (
                  <span
                    key={`${veto}-${idx}`}
                    style={{
                      padding: "2px 8px",
                      borderRadius: 4,
                      background: "#3b1212",
                      border: "1px solid #e03131",
                      color: "#ff8787",
                      fontSize: 11,
                      fontWeight: 700,
                    }}
                  >
                    {veto}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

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
          {decision.reason || "No decision reason available."}
        </div>
      </div>

      {/* =====================================================
          DECISION FACTORS
      ===================================================== */}

      {decision.factors.length > 0 && (
        <div style={{ marginTop: 18 }}>
          <SectionTitle title="DECISION SUMMARY FACTORS" />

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
                      border: "1px solid #374151",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 10,
                      }}
                    >
                      <strong
                        style={{
                          fontSize: 13,
                          color: "#f1f3f5",
                        }}
                      >
                        {factor.label}
                      </strong>

                      <span
                        style={{
                          padding: "3px 8px",
                          borderRadius: 999,
                          fontSize: 10,
                          fontWeight: 800,
                          color: factorColor,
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
                        color: "#adb5bd",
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
          fontSize: 15,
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