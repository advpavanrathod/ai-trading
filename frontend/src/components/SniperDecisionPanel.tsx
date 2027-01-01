import { useEffect, useRef, useState, type ReactNode } from "react";
import type { OiRow, RecommendedContract } from "../types";
import type { SniperDecisionResult } from "./sniperDecisionEngine";
import { SNIPER_LEG_WEIGHTS, type AgreementLegKey, type LegStatus } from "./sniperAgreementEngine";
import type { PriceActionResult } from "./priceActionEngine";
import type { FreshnessEvaluation, SignalPersistenceState } from "./signalPersistenceEngine";
import type { SniperExecutionResult } from "./sniperExecutionEngine";
import type { OptionExecutionResult } from "./optionExecutionEngine";
import type { SignalQualityResult } from "./signalQualityEngine";
import {
  createTrackedTrade,
  evaluateTrailingStop,
  findTrackedOptionRow,
  type TrackedTradeState,
} from "./trailingStopEngine";

interface SniperDecisionPanelProps {
  decision: SniperDecisionResult;
  priceAction?: PriceActionResult | null;
  dataFreshness?: FreshnessEvaluation | null;
  brokerLagActive?: boolean;
  signalPersistence?: SignalPersistenceState | null;
  signalQuality?: SignalQualityResult | null;
  executionPlan?: SniperExecutionResult | null;
  optionPlan?: OptionExecutionResult | null;
  recommendedContract?: RecommendedContract | null;
  optionRows?: OiRow[] | null;
  marketClosed?: boolean;
  focusMode?: boolean;
}

function formatExecutionPlanText(contract: RecommendedContract): string {
  return `BUY NIFTY ${contract.strike} ${contract.option_type} | Qty: ${contract.suggested_qty} | Entry: ${contract.entry_price.toFixed(2)} | SL: ${contract.stop_loss.toFixed(2)} | T1: ${contract.target_1.toFixed(2)} | T2: ${contract.target_2.toFixed(2)}`;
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
  status: LegStatus | SniperDecisionResult["factors"][number]["status"] | "PAUSED"
): string {
  switch (status) {
    case "PASS":
      return "#20c997";

    case "FAIL":
      return "#e03131";

    case "PAUSED":
      return "#94a3b8";

    case "NOT_READY":
    case "WAITING":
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

const QUALITY_FACTOR_SHORT_LABELS: Record<AgreementLegKey, string> = {
  MARKET_REGIME: "Regime",
  STRUCTURE_15M: "15M",
  MOMENTUM_5M: "5M",
  OI_PRICE: "OI",
  VOLUME: "Vol",
  ATM_VWAP: "VWAP",
  FOUR_LEG_STABILITY: "4-Leg",
  BREAKOUT_RETEST: "BO",
};

const QUALITY_FACTOR_ORDER: AgreementLegKey[] = [
  "MARKET_REGIME",
  "STRUCTURE_15M",
  "MOMENTUM_5M",
  "OI_PRICE",
  "VOLUME",
  "ATM_VWAP",
  "FOUR_LEG_STABILITY",
  "BREAKOUT_RETEST",
];

function getFactorShortLabel(label: string): string {
  switch (label) {
    case "Sniper agreement":
      return "Sniper Agree";
    case "Dual-VWAP confirmation":
      return "Dual-VWAP";
    case "ATM Straddle chop filter":
      return "Straddle Chop";
    case "Signal persistence":
      return "Persistence";
    case "Session window":
      return "Session";
    default:
      return label;
  }
}

function getShortFactorReason(
  key: string,
  reason: string,
  confirmationCount?: number,
  requiredConfirmations?: number
): string {
  const lower = reason.toLowerCase();
  if (key === "DATA_READY" && lower.includes("market closed")) {
    return "Resumes 09:15 IST";
  }
  if (key === "DUAL_VWAP") {
    if (lower.includes("market closed")) return "Resumes 09:15 IST";
    if (lower.includes("sideways")) return "Spot SIDEWAYS";
    if (lower.includes("orb")) return "Inside ORB range";
    if (lower.includes("15:10")) return "After 15:10 IST";
    if (lower.includes("warming")) return "Warming up";
    if (lower.includes("missing spot") && lower.includes("option")) return "Spot & Option pending";
    if (lower.includes("missing spot")) return "Spot leg pending";
    if (lower.includes("missing option")) return "Option leg pending";
  }
  if (key === "STRADDLE_DECAY") {
    if (lower.includes("market is closed") || lower.includes("market closed")) {
      return "Market closed; paused";
    }
    if (lower.includes("decaying")) return "Straddle DECAYING";
    if (lower.includes("warming")) return "Warming up";
    if (lower.includes("neutral")) return "Straddle NEUTRAL";
  }
  if (key === "SIGNAL_PERSISTENCE") {
    if (lower.includes("market closed")) return "Resumes 09:15 IST";
    const req =
      typeof requiredConfirmations === "number" &&
      Number.isFinite(requiredConfirmations) &&
      requiredConfirmations >= 1
        ? Math.round(requiredConfirmations)
        : 2;
    return typeof confirmationCount === "number" && Number.isFinite(confirmationCount)
      ? `Confirming ${confirmationCount}/${req} snaps`
      : `Confirming 0/${req} snaps`;
  }
  if (key === "SESSION_CUTOFF") {
    if (lower.includes("market closed")) {
      return "Market closed — resumes 09:15 IST";
    }
    return "After 15:10 IST";
  }
  if (key === "AGREEMENT") {
    if (lower.includes("avoid")) return "Agreement veto";
    if (lower.includes("not armed")) return "Not armed yet";
    return "Insufficient data";
  }
  if (key === "QUALITY") {
    if (lower.includes("avoid")) return "Quality veto";
    return "Below threshold";
  }
  if (key === "TRIGGER") {
    return "No entry trigger";
  }
  const compact = reason.split(/[—|.]/)[0].trim();
  return compact.length > 36 ? `${compact.slice(0, 33)}…` : compact;
}

export function SniperDecisionPanel({
  decision,
  priceAction,
  dataFreshness,
  brokerLagActive = false,
  signalPersistence,
  signalQuality: _signalQuality,
  executionPlan,
  optionPlan,
  recommendedContract,
  optionRows,
  marketClosed = false,
  focusMode = false,
}: SniperDecisionPanelProps) {
  const [copiedPlan, setCopiedPlan] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const [trackedTrade, setTrackedTrade] = useState<TrackedTradeState | null>(null);

  const trackedRow = trackedTrade ? findTrackedOptionRow(trackedTrade, optionRows) : null;
  const fallbackMatchingContract =
    trackedTrade &&
      recommendedContract &&
      recommendedContract.strike === trackedTrade.strike &&
      recommendedContract.option_type === trackedTrade.optionType
      ? recommendedContract
      : null;
  const trackedLiveLtp = trackedRow?.ltp ?? fallbackMatchingContract?.ltp ?? null;
  const trackedLiveVwap = trackedRow?.vwap10m ?? fallbackMatchingContract?.vwap10m ?? null;

  useEffect(() => {
    if (!trackedTrade || trackedLiveLtp === null || !Number.isFinite(trackedLiveLtp) || trackedLiveLtp <= 0) {
      return;
    }
    setTrackedTrade((prev) => {
      if (!prev) return prev;
      const nextPeak = Number(Math.max(prev.peakLtp, trackedLiveLtp).toFixed(2));
      const nextT1Hit = prev.t1Hit || nextPeak >= prev.target1;
      if (nextPeak === prev.peakLtp && nextT1Hit === prev.t1Hit) {
        return prev;
      }
      return {
        ...prev,
        peakLtp: nextPeak,
        t1Hit: nextT1Hit,
      };
    });
  }, [trackedTrade, trackedLiveLtp]);

  const trailingEval = trackedTrade
    ? evaluateTrailingStop(trackedTrade, trackedLiveLtp, trackedLiveVwap)
    : null;

  const handleToggleEnterTrade = () => {
    if (trackedTrade) {
      return;
    }
    if (!recommendedContract) return;
    const liveMatch = optionRows?.find(
      (r) =>
        r.strike === recommendedContract.strike &&
        r.optionType === recommendedContract.option_type
    );
    setTrackedTrade(
      createTrackedTrade(recommendedContract, liveMatch?.ltp ?? recommendedContract.ltp)
    );
  };

  const handleExitTrackedTrade = () => {
    setTrackedTrade(null);
  };

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyPlan = async () => {
    if (!recommendedContract) return;
    const text = formatExecutionPlanText(recommendedContract);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = text;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand("copy");
        document.body.removeChild(textarea);
      }
      setCopiedPlan(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedPlan(false);
      }, 2000);
    } catch {
      // Ignore clipboard failures safely
    }
  };

  const isMarketClosed =
    marketClosed || (dataFreshness?.status as string | undefined) === "CLOSED";
  const closedDecisionReason =
    "Market is closed — live signals paused until 09:15 IST.";

  const agreement = decision.agreement;
  const liquidity = decision.liquidity ?? agreement?.liquidity;
  const isDataStale = Boolean(dataFreshness && !dataFreshness.isActionable);
  const effectiveState: SniperDecisionResult["state"] =
    isMarketClosed || isDataStale ? "DATA_NOT_READY" : decision.state;
  const stateColor = getStateColor(effectiveState);

  const directionColor =
    decision.direction === "LONG"
      ? "#20c997"
      : decision.direction === "SHORT"
        ? "#e03131"
        : "#adb5bd";

  const liquidityColor =
    isMarketClosed || isDataStale
      ? "#868e96"
      : getLiquidityColor(liquidity?.state);
  const opt = optionPlan ?? decision.optionExecutionPlan;
  const isSniperReady =
    !isMarketClosed &&
    !isDataStale &&
    (decision.state === "TRADE_READY" || Boolean(decision.triggerReady));
  const hasDirectionConflict = Boolean(
    recommendedContract &&
    (decision.direction === null ||
      (decision.direction === "LONG" && recommendedContract.option_type !== "CE") ||
      (decision.direction === "SHORT" && recommendedContract.option_type !== "PE"))
  );

  return (
    <section
      style={{
        marginTop: 0,
        marginBottom: 0,
        padding: "12px 14px",
        borderRadius: 12,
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
                border: `1px solid ${agreement.state === "SNIPER_ARMED"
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
                border: `1px solid ${liquidityColor}`,
                color: liquidityColor,
                fontWeight: 700,
                fontSize: 12,
              }}
            >
              LIQUIDITY: {isMarketClosed ? "PAUSED" : liquidity.state}
            </div>
          )}

          <div
            style={{
              padding: "8px 16px",
              borderRadius: 999,
              background: stateColor,
              color: effectiveState === "AVOID" ? "#ffffff" : "#111",
              fontWeight: 800,
              fontSize: 14,
            }}
          >
            {getStateLabel(effectiveState)}
          </div>
        </div>
      </div>

      {/* =====================================================
          PRIMARY DECISION METRICS
      ===================================================== */}

      <div
        style={{
          marginTop: 10,
          display: "grid",
          gridTemplateColumns:
            "repeat(auto-fit, minmax(125px, 1fr))",
          gap: 8,
        }}
      >
        <Metric
          label="DIRECTION"
          value={
            decision?.direction === "LONG"
              ? isSniperReady
                ? "BUY CE"
                : "Leaning CE"
              : decision?.direction === "SHORT"
                ? isSniperReady
                  ? "BUY PE"
                  : "Leaning PE"
                : "—"
          }
          valueColor={directionColor}
        />

        <Metric
          label="QUALITY SCORE"
          value={marketClosed ? "— / 100" : `${formatNumber(decision.score)} / 100`}
          valueColor={
            marketClosed
              ? "#94a3b8"
              : decision.score >= 75
                ? "#20c997"
                : decision.score >= 60
                  ? "#f59f00"
                  : "#adb5bd"
          }
          subtitle={(() => {
            const factors = decision.quality?.factors ?? [];
            const factorMap = new Map(factors.map((f) => [f.key, f]));
            const hasEightLegBreakdown = QUALITY_FACTOR_ORDER.every((key) =>
              factorMap.has(key)
            );
            if (!hasEightLegBreakdown) {
              return (
                <span
                  style={{
                    fontSize: 9,
                    fontWeight: 600,
                    color: "#868e96",
                    lineHeight: 1.25,
                  }}
                >
                  {`8-leg allocation pending (${QUALITY_FACTOR_ORDER.map(
                    (key) =>
                      `${QUALITY_FACTOR_SHORT_LABELS[key]} ${SNIPER_LEG_WEIGHTS[key]}`
                  ).join(" · ")})`}
                </span>
              );
            }
            const legSum = QUALITY_FACTOR_ORDER.reduce(
              (sum, key) => sum + (factorMap.get(key)?.points ?? 0),
              0
            );
            const squeezeBonus = Math.round(decision.score - legSum);
            return (
              <span
                style={{
                  fontSize: 9,
                  fontWeight: 600,
                  color: "#adb5bd",
                  lineHeight: 1.25,
                }}
              >
                {`${QUALITY_FACTOR_ORDER.map((key) => {
                  const f = factorMap.get(key)!;
                  return `${QUALITY_FACTOR_SHORT_LABELS[key]} ${f.points}/${f.maxPoints}`;
                }).join(" · ")}${squeezeBonus > 0 ? ` · +${squeezeBonus} SQZ` : ""}`}
              </span>
            );
          })()}
        />

        <Metric
          label="TRIGGER TYPE"
          value={decision.triggerType}
          subtitle={
            decision.triggerType === "NONE" ? (() => {
              const rawTriggerReason =
                decision.trigger?.reason || "Waiting for breakout/retest trigger";
              const shortTriggerReason = rawTriggerReason
                .toLowerCase()
                .startsWith("waiting for breakout/retest")
                ? "Waiting for trigger"
                : rawTriggerReason;
              return (
                <span
                  title={rawTriggerReason}
                  style={{
                    display: "block",
                    fontSize: 9,
                    fontWeight: 600,
                    color: "#adb5bd",
                    lineHeight: 1.25,
                    overflowWrap: "break-word",
                  }}
                >
                  {shortTriggerReason}
                </span>
              );
            })() : undefined
          }
        />

        <Metric
          label="SNIPER READY"
          value={decision.triggerReady ? "YES" : "NO"}
          valueColor={decision.triggerReady ? "#20c997" : "#f59f00"}
          subtitle={
            !marketClosed && !decision.triggerReady
              ? (() => {
                  const isStaleData = Boolean(dataFreshness && !dataFreshness.isActionable);
                  const isAgreementBlocked = Boolean(
                    agreement && agreement.state !== "SNIPER_ARMED"
                  );
                  const isQualityBlocked = Boolean(
                    decision.quality && decision.quality.state !== "QUALIFIED"
                  );
                  const isTriggerBlocked = Boolean(
                    decision.trigger && !decision.trigger.triggerReady
                  );
                  const decisionReasonLower = (decision.reason || "").toLowerCase();
                  const isEarlierDecisionBlocked =
                    isAgreementBlocked ||
                    isQualityBlocked ||
                    isTriggerBlocked ||
                    decisionReasonLower.includes("dual-vwap") ||
                    decisionReasonLower.includes("straddle") ||
                    decisionReasonLower.includes("15:10 ist") ||
                    decisionReasonLower.includes("late-session cutoff") ||
                    decisionReasonLower.includes("dangerous market") ||
                    decisionReasonLower.includes("reversal cooldown") ||
                    decisionReasonLower.includes("live data is not ready");
                  const executionBlocker =
                    executionPlan &&
                    !executionPlan.isExecutable &&
                    executionPlan.state !== "EXECUTION_READY"
                      ? executionPlan.structureStatus &&
                        executionPlan.structureStatus !== "NONE"
                        ? `${executionPlan.state} (${executionPlan.structureStatus})`
                        : executionPlan.state
                      : null;
                  const optionBlocker =
                    optionPlan && !optionPlan.isExecutable
                      ? `OPT: ${optionPlan.state}`
                      : null;
                  const blockerText = isStaleData
                    ? Number.isFinite(dataFreshness!.ageSeconds)
                      ? `${dataFreshness!.status} (${dataFreshness!.ageSeconds}s)`
                      : dataFreshness!.status
                    : isEarlierDecisionBlocked
                      ? isTriggerBlocked && decision.trigger?.reason
                        ? decision.trigger.reason
                        : decision.reason || "Waiting for valid setup"
                      : executionBlocker
                        ? executionBlocker
                        : signalPersistence && !signalPersistence.isConfirmed
                          ? `PERSISTENCE (${signalPersistence.confirmationCount} snaps · ${signalPersistence.hysteresisState})`
                          : optionBlocker
                            ? optionBlocker
                            : decision.reason || "Waiting for valid setup";
                  const blockerTitle = isStaleData
                    ? dataFreshness!.reason
                    : isEarlierDecisionBlocked
                      ? decision.reason || blockerText
                      : executionBlocker && executionPlan?.reason
                        ? executionPlan.reason
                        : signalPersistence && !signalPersistence.isConfirmed
                          ? blockerText
                          : optionBlocker && optionPlan?.reason
                            ? optionPlan.reason
                            : decision.reason || blockerText;
                  return (
                    <span
                      title={`Blocked: ${blockerTitle}`}
                      style={{
                        display: "block",
                        marginTop: 2,
                        padding: "1px 6px",
                        borderRadius: 4,
                        fontSize: 9,
                        fontWeight: 700,
                        color:
                          dataFreshness && !dataFreshness.isActionable
                            ? "#ff8787"
                            : "#ffd43b",
                        background:
                          dataFreshness && !dataFreshness.isActionable
                            ? "rgba(224, 49, 49, 0.16)"
                            : "rgba(245, 159, 0, 0.14)",
                        border:
                          dataFreshness && !dataFreshness.isActionable
                            ? "1px solid rgba(224, 49, 49, 0.45)"
                            : "1px solid rgba(245, 159, 0, 0.4)",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      Blocked: {blockerText}
                    </span>
                  );
                })()
              : undefined
          }
        />

        <Metric
          label="AGREEMENT LEGS"
          value={
            agreement
              ? `${agreement.agreementCount} / ${agreement.legs.length} (Req ${agreement.requiredAgreement})`
              : "—"
          }
          valueColor={
            agreement?.state === "SNIPER_ARMED"
              ? "#20c997"
              : agreement?.state === "AVOID"
                ? "#e03131"
                : "#f59f00"
          }
        />

        <Metric
          label="LIQUIDITY SCORE"
          value={isMarketClosed ? "— / 100" : liquidity ? `${liquidity.score} / 100` : "—"}
          valueColor={liquidityColor}
        />

        <Metric
          label="DATA FRESHNESS"
          value={
            marketClosed
              ? "CLOSED"
              : dataFreshness
                ? Number.isFinite(dataFreshness.ageSeconds)
                  ? `${dataFreshness.status} (${dataFreshness.ageSeconds}s)`
                  : "WAITING"
                : "FRESH"
          }
          valueColor={
            marketClosed
              ? "#94a3b8"
              : dataFreshness && !Number.isFinite(dataFreshness.ageSeconds)
                ? "#adb5bd"
                : !dataFreshness || dataFreshness.status === "FRESH"
                  ? "#20c997"
                  : dataFreshness.status === "AGING"
                    ? "#f59f00"
                    : "#e03131"
          }
          subtitle={
            !marketClosed &&
            brokerLagActive &&
            dataFreshness &&
            dataFreshness.status !== "FRESH" ? (
              <span
                style={{
                  display: "inline-block",
                  padding: "1px 6px",
                  borderRadius: 4,
                  fontSize: 9,
                  fontWeight: 700,
                  letterSpacing: 0.6,
                  color: "#ffd43b",
                  background: "rgba(245, 159, 0, 0.14)",
                  border: "1px solid rgba(245, 159, 0, 0.45)",
                }}
              >
                BROKER LAG / RECONNECTING
              </span>
            ) : undefined
          }
        />

        <Metric
          label="PERSISTENCE"
          value={
            marketClosed
              ? "PAUSED"
              : signalPersistence
                ? `${signalPersistence.confirmationCount} snaps (${signalPersistence.hysteresisState})`
                : "WAITING"
          }
          valueColor={
            marketClosed
              ? "#94a3b8"
              : signalPersistence?.isConfirmed
                ? "#20c997"
                : signalPersistence?.hysteresisState === "CONFIRMING"
                  ? "#74c0fc"
                  : signalPersistence?.hysteresisState === "STALE_HOLD"
                    ? "#f59f00"
                    : signalPersistence?.hysteresisState === "INVALIDATED" ||
                        signalPersistence?.hysteresisState === "REVERSING"
                      ? "#e03131"
                      : "#adb5bd"
          }
        />
      </div>

      {/* =====================================================
          SELECTED CONTRACT (AUTOMATED ATM / 1-ITM EXECUTION)
      ===================================================== */}

      <div style={{ marginTop: 12 }}>
        <SectionTitle title="SELECTED CONTRACT (AUTO STRIKE & RISK ENGINE)" />

        <div style={{ minHeight: 215, display: "flex", flexDirection: "column" }}>
          {recommendedContract ? (
            <div
              style={{
                flex: 1,
                padding: 14,
                borderRadius: 12,
                background: "linear-gradient(135deg, rgba(32, 201, 151, 0.10), rgba(17, 24, 39, 0.95))",
                border: "1px solid rgba(32, 201, 151, 0.55)",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                  flexWrap: "wrap",
                  marginBottom: 10,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <span
                    style={{
                      fontSize: 18,
                      fontWeight: 800,
                      color: "#f8f9fa",
                    }}
                  >
                    {recommendedContract.symbol}
                  </span>

                  <span
                    style={{
                      padding: "3px 9px",
                      borderRadius: 999,
                      fontSize: 11,
                      fontWeight: 800,
                      background:
                        recommendedContract.moneyness === "ATM"
                          ? "rgba(116, 192, 252, 0.16)"
                          : "rgba(32, 201, 151, 0.16)",
                      color:
                        recommendedContract.moneyness === "ATM"
                          ? "#74c0fc"
                          : "#20c997",
                      border: `1px solid ${recommendedContract.moneyness === "ATM"
                          ? "rgba(116, 192, 252, 0.45)"
                          : "rgba(32, 201, 151, 0.45)"
                        }`,
                    }}
                  >
                    {recommendedContract.moneyness}
                  </span>

                  {recommendedContract.rvol !== null && (
                    <span style={{ fontSize: 12, color: "#adb5bd" }}>
                      RVOL <strong style={{ color: "#e9ecef" }}>{recommendedContract.rvol.toFixed(2)}x</strong>
                    </span>
                  )}
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <div style={{ fontSize: 12, color: "#adb5bd" }}>
                    {recommendedContract.selection_reason}
                  </div>

                  <button
                    type="button"
                    onClick={handleToggleEnterTrade}
                    disabled={Boolean(trackedTrade) || hasDirectionConflict || !isSniperReady}
                    title={
                      trackedTrade
                        ? "TSL tracker is active. Use Exit / Reset to close."
                        : hasDirectionConflict
                          ? "Entry tracking disabled while contract is in grace hold or conflicts with Sniper direction"
                          : !isSniperReady
                            ? "Locked until SNIPER DECISION reaches TRADE_READY"
                            : "Start live Trailing Stop-Loss tracker"
                    }
                    style={{
                      padding: "4px 10px",
                      borderRadius: 6,
                      fontSize: 11,
                      fontWeight: 800,
                      cursor:
                        trackedTrade || hasDirectionConflict || !isSniperReady
                          ? "not-allowed"
                          : "pointer",
                      opacity: !trackedTrade && (hasDirectionConflict || !isSniperReady) ? 0.5 : 1,
                      background: trackedTrade
                        ? "rgba(32, 201, 151, 0.24)"
                        : isSniperReady && !hasDirectionConflict
                          ? "rgba(16, 185, 129, 0.22)"
                          : "#1e293b",
                      color: trackedTrade
                        ? "#20c997"
                        : isSniperReady && !hasDirectionConflict
                          ? "#34d399"
                          : "#94a3b8",
                      border: `1px solid ${
                        trackedTrade
                          ? "#20c997"
                          : isSniperReady && !hasDirectionConflict
                            ? "#10b981"
                            : "#334155"
                      }`,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {trackedTrade ? "Tracking TSL" : "Enter Trade (Track TSL)"}
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyPlan}
                    disabled={hasDirectionConflict}
                    title={
                      hasDirectionConflict
                        ? "Copy Plan disabled while contract conflicts with Sniper direction"
                        : formatExecutionPlanText(recommendedContract)
                    }
                    style={{
                      padding: "4px 10px",
                      borderRadius: 6,
                      fontSize: 11,
                      fontWeight: 800,
                      cursor: hasDirectionConflict ? "not-allowed" : "pointer",
                      opacity: hasDirectionConflict ? 0.45 : 1,
                      background: copiedPlan
                        ? "rgba(32, 201, 151, 0.25)"
                        : "rgba(59, 130, 246, 0.16)",
                      color: copiedPlan ? "#20c997" : "#93c5fd",
                      border: `1px solid ${copiedPlan ? "#20c997" : "rgba(59, 130, 246, 0.5)"}`,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {copiedPlan ? "Copied!" : "Copy Plan"}
                  </button>
                </div>
              </div>

              {hasDirectionConflict && (
                <div
                  style={{
                    marginBottom: 10,
                    padding: "7px 10px",
                    borderRadius: 8,
                    background: "rgba(245, 159, 0, 0.16)",
                    border: "1px solid rgba(245, 159, 0, 0.55)",
                    color: "#fcc419",
                    fontSize: 11,
                    fontWeight: 800,
                    lineHeight: 1.4,
                    whiteSpace: "normal",
                    overflowWrap: "break-word",
                    wordBreak: "break-word",
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "baseline",
                    gap: "2px 8px",
                  }}
                >
                  <span>HOLDING / DIRECTION CONFLICT — DO NOT ENTER</span>
                  <span style={{ fontWeight: 500, color: "#ffe066", minWidth: 0, overflowWrap: "break-word" }}>
                    {decision.direction === null
                      ? "Sniper direction is currently neutral; contract held briefly during consolidation."
                      : `Sniper direction (${decision.direction}) disagrees with ${recommendedContract.symbol}.`}
                  </span>
                </div>
              )}

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))",
                  gap: 10,
                }}
              >
                <Metric
                  label="ENTRY (MAX CHASE)"
                  value={`₹${formatNumber(recommendedContract.entry_price)} (≤ ₹${formatNumber(recommendedContract.max_chase_price)})`}
                  valueColor="#20c997"
                />

                <Metric
                  label="STOP LOSS (VWAP / %)"
                  value={`₹${formatNumber(recommendedContract.stop_loss)} (-${formatNumber(recommendedContract.sl_points)} / -${recommendedContract.sl_pct}%)`}
                  valueColor="#ff8787"
                />

                <Metric
                  label="T1 (1:1.5) & T2 (1:2.5)"
                  value={`₹${formatNumber(recommendedContract.target_1)} / ₹${formatNumber(recommendedContract.target_2)}`}
                  valueColor="#69db7c"
                />

                <Metric
                  label={`QTY (${recommendedContract.suggested_qty}) / CAPITAL / RISK`}
                  value={`₹${recommendedContract.capital_required.toLocaleString("en-IN")} | Risk ₹${recommendedContract.max_risk_inr.toLocaleString("en-IN")}`}
                  valueColor="#74c0fc"
                />
              </div>
            </div>
          ) : (
            <div
              style={{
                flex: 1,
                display: "flex",
                alignItems: "center",
                padding: 14,
                borderRadius: 10,
                background: "#1f2937",
                border: "1px solid #374151",
                color: "#868e96",
                fontSize: 13,
              }}
            >
              No contract selected yet
            </div>
          )}
        </div>

        {trackedTrade && trailingEval && (
          <div
            style={{
              marginTop: 12,
              padding: 14,
              borderRadius: 12,
              background: trailingEval.slHit
                ? "linear-gradient(135deg, rgba(224, 49, 49, 0.16), rgba(17, 24, 39, 0.96))"
                : trailingEval.t1Hit
                  ? "linear-gradient(135deg, rgba(32, 201, 151, 0.18), rgba(17, 24, 39, 0.96))"
                  : "linear-gradient(135deg, rgba(252, 196, 25, 0.12), rgba(17, 24, 39, 0.96))",
              border: `1px solid ${trailingEval.slHit
                  ? "#e03131"
                  : trailingEval.t1Hit
                    ? "#20c997"
                    : "rgba(252, 196, 25, 0.55)"
                }`,
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 10,
                flexWrap: "wrap",
                marginBottom: 10,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 12, fontWeight: 800, letterSpacing: 0.7, color: "#adb5bd" }}>
                  LIVE TSL TRACKER · {trackedTrade.symbol}
                </span>

                {trailingEval.t1Hit ? (
                  <span
                    style={{
                      padding: "3px 10px",
                      borderRadius: 999,
                      fontSize: 11,
                      fontWeight: 800,
                      background: "rgba(32, 201, 151, 0.24)",
                      color: "#20c997",
                      border: "1px solid #20c997",
                    }}
                  >
                    T1 HIT · RISK FREE
                  </span>
                ) : (
                  <span
                    style={{
                      padding: "3px 10px",
                      borderRadius: 999,
                      fontSize: 11,
                      fontWeight: 800,
                      background: "rgba(252, 196, 25, 0.16)",
                      color: "#fcc419",
                      border: "1px solid rgba(252, 196, 25, 0.5)",
                    }}
                  >
                    INITIAL SL ACTIVE
                  </span>
                )}

                {trailingEval.slHit && (
                  <span
                    style={{
                      padding: "3px 10px",
                      borderRadius: 999,
                      fontSize: 11,
                      fontWeight: 800,
                      background: "rgba(224, 49, 49, 0.25)",
                      color: "#ff8787",
                      border: "1px solid #e03131",
                    }}
                  >
                    TSL HIT · EXIT
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={handleExitTrackedTrade}
                style={{
                  padding: "4px 10px",
                  borderRadius: 6,
                  fontSize: 11,
                  fontWeight: 800,
                  cursor: "pointer",
                  background: "rgba(224, 49, 49, 0.18)",
                  color: "#ff8787",
                  border: "1px solid rgba(224, 49, 49, 0.5)",
                  whiteSpace: "nowrap",
                }}
              >
                Exit / Reset
              </button>
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(125px, 1fr))",
                gap: 10,
              }}
            >
              <Metric
                label="RECORDED ENTRY"
                value={`₹${formatNumber(trackedTrade.entryPrice)}`}
                valueColor="#74c0fc"
              />
              <Metric
                label="LIVE LTP (PEAK)"
                value={`₹${formatNumber(trailingEval.currentLtp)} (₹${formatNumber(trailingEval.peakLtp)})`}
                valueColor={trailingEval.pnlPoints >= 0 ? "#20c997" : "#ff8787"}
              />
              <Metric
                label={`TRAILING SL (${trailingEval.slMode})`}
                value={`₹${formatNumber(trailingEval.trailingSl)}`}
                valueColor={trailingEval.t1Hit ? "#20c997" : "#ff8787"}
              />
              <Metric
                label="UNREALIZED P&L"
                value={`${trailingEval.pnlPoints >= 0 ? "+" : ""}${trailingEval.pnlPoints.toFixed(2)} pts (${trailingEval.pnlInr >= 0 ? "+" : "-"}₹${Math.abs(trailingEval.pnlInr).toLocaleString("en-IN")})`}
                valueColor={trailingEval.pnlPoints >= 0 ? "#20c997" : "#ff8787"}
              />
            </div>
          </div>
        )}
      </div>

      {/* =====================================================
          OPTION BUYER EXECUTION PLAN (STEP 47C — LEGACY REFERENCE)
      ===================================================== */}

      {!focusMode && !recommendedContract && (
        <div style={{ marginTop: 18 }}>
          <SectionTitle title="LEGACY ATM REFERENCE (INFORMATIONAL ONLY)" />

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
      )}

      {/* =====================================================
          UNDERLYING SPOT PLAN (INDEX LEVELS — DIAGNOSTICS)
      ===================================================== */}

      {!focusMode && (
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
      )}

      {/* =====================================================
          VOLATILITY & DYNAMIC ATR THRESHOLDS (STEP 40 — DIAGNOSTICS)
      ===================================================== */}

      {!focusMode && priceAction && (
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
          SNIPER AGREEMENT LEGS (8-LEG MATRIX — DIAGNOSTICS)
      ===================================================== */}

      {!focusMode && agreement && agreement.legs.length > 0 && (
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
          LIQUIDITY & HARD VETOES (DIAGNOSTICS)
      ===================================================== */}

      {!focusMode && (liquidity || (agreement && agreement.hardVetoes.length > 0)) && (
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
                <strong style={{ color: liquidityColor }}>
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

      <div style={{ marginTop: 12 }}>
        <SectionTitle title="DECISION REASON" />

        <div
          title={
            isMarketClosed
              ? closedDecisionReason
              : decision.reason || "No decision reason available."
          }
          style={{
            padding: "8px 12px",
            borderRadius: 9,
            background: "#1f2937",
            color: "#dee2e6",
            lineHeight: 1.35,
            fontSize: 12.5,
            display: "-webkit-box",
            WebkitLineClamp: 3,
            WebkitBoxOrient: "vertical",
            overflow: "hidden",
          }}
        >
          {isMarketClosed
            ? closedDecisionReason
            : (decision.reason || "No decision reason available.")
                .split("|")
                .map((part) => part.trim().replace(/\.+$/, ""))
                .filter(Boolean)
                .join("; ")}
        </div>
      </div>

      {/* =====================================================
          DECISION FACTORS
      ===================================================== */}

      {decision.factors.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <SectionTitle title="DECISION SUMMARY FACTORS" />

          <div className="decision-factors-grid">
            {decision.factors.map(
              (factor, index) => {
                const isClosedDataReady =
                  isMarketClosed && factor.key === "DATA_READY";
                const isClosedSession =
                  isMarketClosed && factor.key === "SESSION_CUTOFF";
                const isClosedDualVwap =
                  isMarketClosed && factor.key === "DUAL_VWAP";
                const isClosedPersistence =
                  isMarketClosed && factor.key === "SIGNAL_PERSISTENCE";
                const displayStatus =
                  isClosedDataReady ||
                  isClosedSession ||
                  isClosedDualVwap ||
                  isClosedPersistence
                    ? ("PAUSED" as const)
                    : factor.status;
                const displayReason = isClosedDataReady
                  ? "Market closed — live stream resumes at 09:15 IST"
                  : isClosedSession
                    ? "Market closed — resumes 09:15 IST"
                    : isClosedDualVwap || isClosedPersistence
                      ? "Market closed — paused until 09:15 IST"
                      : factor.reason;
                const factorColor = getFactorColor(displayStatus);
                const isPass = displayStatus === "PASS";

                return (
                  <div
                    key={`${factor.key}-${index}`}
                    title={`${factor.label}: ${displayReason}`}
                    style={{
                      padding: isPass ? "5px 7px" : "6px 7px",
                      borderRadius: 7,
                      background: "#1f2937",
                      border: `1px solid ${isPass ? "#374151" : factorColor}`,
                      display: "flex",
                      flexDirection: "column",
                      justifyContent: "center",
                      minWidth: 0,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 6,
                        minWidth: 0,
                      }}
                    >
                      <strong
                        style={{
                          fontSize: 10,
                          color: "#f1f3f5",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {getFactorShortLabel(factor.label)}
                      </strong>

                      <span
                        style={{
                          padding: "1px 5px",
                          borderRadius: 999,
                          fontSize: 9,
                          fontWeight: 800,
                          color: factorColor,
                          border: `1px solid ${factorColor}`,
                          whiteSpace: "nowrap",
                          flexShrink: 0,
                        }}
                      >
                        {displayStatus}
                      </span>
                    </div>

                    {!isPass && (
                      <div
                        style={{
                          marginTop: 2,
                          fontSize: 9.5,
                          color: "#adb5bd",
                          lineHeight: 1.2,
                          display: "-webkit-box",
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: "vertical",
                          overflow: "hidden",
                          overflowWrap: "break-word",
                        }}
                      >
                        {getShortFactorReason(
                          factor.key,
                          displayReason,
                          signalPersistence?.confirmationCount,
                          signalPersistence?.requiredConfirmations
                        )}
                      </div>
                    )}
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
        marginBottom: 6,
        fontSize: 11,
        fontWeight: 800,
        letterSpacing: 0.9,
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
  subtitle,
}: {
  label: string;
  value: string | number;
  valueColor?: string;
  subtitle?: ReactNode;
}) {
  return (
    <div
      style={{
        minWidth: 0,
        padding: "7px 10px",
        borderRadius: 8,
        background: "#1f2937",
        border: "1px solid #374151",
      }}
    >
      <div
        style={{
          fontSize: 10,
          fontWeight: 700,
          color: "#adb5bd",
          letterSpacing: 0.7,
        }}
      >
        {label}
      </div>

      <div
        className="tabular-nums"
        style={{
          marginTop: 4,
          fontSize: 13,
          lineHeight: 1.35,
          fontWeight: 800,
          color: valueColor,
          overflowWrap: "break-word",
          wordBreak: "normal",
        }}
      >
        {value}
      </div>

      {subtitle && (
        <div style={{ marginTop: 3 }}>
          {subtitle}
        </div>
      )}
    </div>
  );
}

export default SniperDecisionPanel;
