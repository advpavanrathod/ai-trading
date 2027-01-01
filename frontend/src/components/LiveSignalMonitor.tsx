import { useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_FRESHNESS_CONFIG } from "./signalPersistenceEngine";

export type LiveSignalLifecycle =
  | "WAITING"
  | "FORMING"
  | "CONFIRMED"
  | "TRIGGERED"
  | "WEAKENING"
  | "INVALIDATED"
  | "STALE";

export type LiveSignalDirection =
  | "BULLISH"
  | "BEARISH"
  | "NEUTRAL";

export interface LiveSignalMonitorProps {
  spotPrice: number | null | undefined;
  previousSpotPrice?: number | null;

  marketSignal?: any;

  priceHistory?: Array<{
    timestamp: number;
    price: number;
  }>;

  rows?: any[];

  websocketConnected?: boolean;

  /**
   * Optional externally supplied freshness timestamp.
   * If omitted, the component uses the latest priceHistory timestamp.
   */
  lastMarketTimestamp?: number | null;

  /**
   * Backend/server timestamp in milliseconds.
   */
  backendTimestamp?: number | null;

  marketClosed?: boolean;

  className?: string;
}

interface MetricProps {
  label: string;
  value: string;
  status?: "good" | "warning" | "bad" | "neutral";
  sub?: string;
}

const COLORS = {
  text: "#e5e7eb",
  muted: "#94a3b8",
  border: "rgba(148,163,184,0.18)",
  panel: "rgba(15,23,42,0.78)",
  panel2: "rgba(30,41,59,0.65)",
  green: "#22c55e",
  red: "#ef4444",
  yellow: "#f59e0b",
  blue: "#38bdf8",
};

function numberOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function stringOrNull(value: unknown): string | null {
  if (typeof value === "string" && value.trim() !== "") {
    return value.trim();
  }

  return null;
}

function firstNumber(
  source: any,
  keys: string[],
): number | null {
  if (!source) return null;

  for (const key of keys) {
    const value = numberOrNull(source?.[key]);

    if (value !== null) {
      return value;
    }
  }

  return null;
}

function firstString(
  source: any,
  keys: string[],
): string | null {
  if (!source) return null;

  for (const key of keys) {
    const value = stringOrNull(source?.[key]);

    if (value !== null) {
      return value;
    }
  }

  return null;
}

function normalizeDirection(value: unknown): LiveSignalDirection {
  const text = String(value ?? "").toUpperCase();

  if (
    text.includes("BULL") ||
    text.includes("CALL") ||
    text.includes("LONG")
  ) {
    return "BULLISH";
  }

  if (
    text.includes("BEAR") ||
    text.includes("PUT") ||
    text.includes("SHORT")
  ) {
    return "BEARISH";
  }

  return "NEUTRAL";
}

function directionSymbol(
  direction: LiveSignalDirection,
): string {
  if (direction === "BULLISH") return "▲";
  if (direction === "BEARISH") return "▼";
  return "—";
}

function directionColor(
  direction: LiveSignalDirection,
): string {
  if (direction === "BULLISH") return COLORS.green;
  if (direction === "BEARISH") return COLORS.red;
  return COLORS.muted;
}

function statusColor(
  status: MetricProps["status"],
): string {
  if (status === "good") return COLORS.green;
  if (status === "warning") return COLORS.yellow;
  if (status === "bad") return COLORS.red;
  return COLORS.muted;
}

function formatNumber(
  value: number | null,
  decimals = 2,
): string {
  if (value === null) return "—";

  return value.toLocaleString("en-IN", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function formatPercent(
  value: number | null,
  decimals = 2,
): string {
  if (value === null) return "—";

  return `${value.toFixed(decimals)}%`;
}

function getSignalObject(marketSignal: any): any {
  if (!marketSignal) return {};

  return (
    marketSignal.signal ??
    marketSignal.marketSignal ??
    marketSignal
  );
}

function getScore(marketSignal: any): number | null {
  const signal = getSignalObject(marketSignal);

  return firstNumber(signal, [
    "score",
    "signalScore",
    "totalScore",
    "qualityScore",
  ]);
}

function getConfidence(
  marketSignal: any,
): number | null {
  const signal = getSignalObject(marketSignal);

  return firstNumber(signal, [
    "confidence",
    "confidenceScore",
  ]);
}

function getDirection(
  marketSignal: any,
): LiveSignalDirection {
  const signal = getSignalObject(marketSignal);

  return normalizeDirection(
    firstString(signal, [
      "direction",
      "bias",
      "marketBias",
      "signal",
    ]),
  );
}

function getReason(
  marketSignal: any,
): string {
  const signal = getSignalObject(marketSignal);

  return (
    firstString(signal, [
      "reason",
      "reasoning",
      "message",
      "explanation",
    ]) ??
    "Waiting for sufficient market confirmation."
  );
}

function getTimeframeMetric(
  marketSignal: any,
  timeframe: "5m" | "3m" | "1m",
): any {
  const signal = getSignalObject(marketSignal);

  const candidates =
    timeframe === "5m"
      ? [
          signal.fiveMin,
          signal.fiveM,
          signal["5m"],
          signal.structure5m,
          signal.fiveMinStructure,
        ]
      : timeframe === "3m"
        ? [
            signal.threeMin,
            signal.threeM,
            signal["3m"],
            signal.impulse3m,
            signal.threeMinImpulse,
          ]
        : [
            signal.oneMin,
            signal.oneM,
            signal["1m"],
            signal.execution1m,
            signal.oneMinExecution,
          ];

  for (const candidate of candidates) {
    if (candidate && typeof candidate === "object") {
      return candidate;
    }
  }

  return {};
}

function getTimeframeDirection(
  marketSignal: any,
  timeframe: "5m" | "3m" | "1m",
): LiveSignalDirection {
  const metric = getTimeframeMetric(
    marketSignal,
    timeframe,
  );

  const direction =
    firstString(metric, [
      "direction",
      "bias",
      "trend",
      "signal",
      "status",
    ]) ??
    firstString(
      getSignalObject(marketSignal),
      [
        timeframe === "5m"
          ? "fiveMinDirection"
          : timeframe === "3m"
            ? "threeMinDirection"
            : "oneMinDirection",
      ],
    );

  return normalizeDirection(direction);
}

function getOIMetric(
  marketSignal: any,
): any {
  const signal = getSignalObject(marketSignal);

  return (
    signal.oi ??
    signal.oiFlow ??
    signal.openInterest ??
    signal.oiMetrics ??
    {}
  );
}

function getRVOLMetric(
  marketSignal: any,
): any {
  const signal = getSignalObject(marketSignal);

  return (
    signal.rvol ??
    signal.relativeVolume ??
    signal.volume ??
    {}
  );
}

function calculateLifecycle(args: {
  connected: boolean;
  stale: boolean;
  marketClosed?: boolean;
  direction: LiveSignalDirection;
  score: number | null;
  confidence: number | null;
  fiveM: LiveSignalDirection;
  threeM: LiveSignalDirection;
  oneM: LiveSignalDirection;
}): LiveSignalLifecycle {
  const {
    connected,
    stale,
    marketClosed = false,
    direction,
    score,
    confidence,
    fiveM,
    threeM,
    oneM,
  } = args;

  if (marketClosed) {
    return "WAITING";
  }

  if (!connected || stale) {
    return "STALE";
  }

  if (direction === "NEUTRAL") {
    return "WAITING";
  }

  const usableScore = score ?? 0;
  const usableConfidence = confidence ?? 0;

  const aligned =
    fiveM === direction &&
    threeM === direction &&
    oneM === direction;

  const executionAligned =
    threeM === direction &&
    oneM === direction;

  if (
    usableScore >= 80 &&
    usableConfidence >= 70 &&
    aligned
  ) {
    return "TRIGGERED";
  }

  if (
    usableScore >= 70 &&
    usableConfidence >= 60 &&
    executionAligned
  ) {
    return "CONFIRMED";
  }

  if (
    usableScore >= 50 ||
    executionAligned
  ) {
    return "FORMING";
  }

  if (
    fiveM !== "NEUTRAL" &&
    fiveM !== direction
  ) {
    return "WEAKENING";
  }

  return "INVALIDATED";
}

function Metric({
  label,
  value,
  status = "neutral",
  sub,
}: MetricProps) {
  return (
    <div
      style={{
        border: `1px solid ${COLORS.border}`,
        background: COLORS.panel2,
        borderRadius: 10,
        padding: "9px 10px",
        minWidth: 0,
      }}
    >
      <div
        style={{
          fontSize: 10,
          color: COLORS.muted,
          textTransform: "uppercase",
          letterSpacing: "0.06em",
          marginBottom: 5,
        }}
      >
        {label}
      </div>

      <div
        style={{
          fontSize: 15,
          fontWeight: 700,
          color: statusColor(status),
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {value}
      </div>

      {sub && (
        <div
          style={{
            fontSize: 10,
            color: COLORS.muted,
            marginTop: 3,
          }}
        >
          {sub}
        </div>
      )}
    </div>
  );
}

function LifecycleBadge({
  lifecycle,
}: {
  lifecycle: LiveSignalLifecycle;
}) {
  const map: Record<
    LiveSignalLifecycle,
    {
      color: string;
      background: string;
    }
  > = {
    WAITING: {
      color: COLORS.muted,
      background: "rgba(148,163,184,0.10)",
    },
    FORMING: {
      color: COLORS.yellow,
      background: "rgba(245,158,11,0.12)",
    },
    CONFIRMED: {
      color: COLORS.blue,
      background: "rgba(56,189,248,0.12)",
    },
    TRIGGERED: {
      color: COLORS.green,
      background: "rgba(34,197,94,0.12)",
    },
    WEAKENING: {
      color: COLORS.yellow,
      background: "rgba(245,158,11,0.12)",
    },
    INVALIDATED: {
      color: COLORS.red,
      background: "rgba(239,68,68,0.12)",
    },
    STALE: {
      color: COLORS.red,
      background: "rgba(239,68,68,0.12)",
    },
  };

  const item = map[lifecycle];

  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        padding: "5px 9px",
        borderRadius: 999,
        background: item.background,
        color: item.color,
        fontSize: 11,
        fontWeight: 800,
        letterSpacing: "0.04em",
      }}
    >
      {lifecycle}
    </span>
  );
}

export default function LiveSignalMonitor({
  spotPrice,
  previousSpotPrice,
  marketSignal,
  priceHistory = [],
  websocketConnected = false,
  lastMarketTimestamp,
  backendTimestamp,
  marketClosed = false,
  className,
}: LiveSignalMonitorProps) {
  const [, setClock] = useState(Date.now());

  const previousRenderedSpot =
    useRef<number | null>(null);

  const [frontendTickCount, setFrontendTickCount] =
    useState(0);

  const [lastFrontendChange, setLastFrontendChange] =
    useState<number | null>(null);

  const previousMarketClosedRef = useRef<boolean>(marketClosed);

  /*
   * Lightweight one-second clock.
   * This does NOT create market data.
   * It only updates the freshness display.
   */
  useEffect(() => {
    const wasClosed = previousMarketClosedRef.current;
    previousMarketClosedRef.current = marketClosed;

    if (marketClosed) {
      return;
    }

    const nowMs = Date.now();
    setClock(nowMs);
    if (wasClosed) {
      setLastFrontendChange(nowMs);
    }

    const timer = window.setInterval(() => {
      setClock(Date.now());
    }, 1000);

    return () => {
      window.clearInterval(timer);
    };
  }, [marketClosed]);

  /*
   * Count actual spot changes received by React.
   */
  useEffect(() => {
    if (
      typeof spotPrice !== "number" ||
      !Number.isFinite(spotPrice)
    ) {
      return;
    }

    if (
      previousRenderedSpot.current === null ||
      previousRenderedSpot.current !== spotPrice
    ) {
      previousRenderedSpot.current = spotPrice;
      setFrontendTickCount((value) => value + 1);
      setLastFrontendChange(Date.now());
    }
  }, [spotPrice]);

  const latestHistoryTimestamp = useMemo(() => {
    if (!priceHistory.length) return null;

    const last =
      priceHistory[priceHistory.length - 1];

    const value = numberOrNull(last?.timestamp);

    if (value === null) return null;

    /*
     * Backend history normally uses seconds.
     * Support milliseconds too.
     */
    return value < 10_000_000_000
      ? value * 1000
      : value;
  }, [priceHistory]);

  const effectiveMarketTimestamp =
    lastMarketTimestamp != null
      ? lastMarketTimestamp < 10_000_000_000
        ? lastMarketTimestamp * 1000
        : lastMarketTimestamp
      : latestHistoryTimestamp;

  const freshnessMs =
    effectiveMarketTimestamp !== null
      ? Math.max(
          0,
          Date.now() - effectiveMarketTimestamp,
        )
      : lastFrontendChange !== null
        ? Math.max(
            0,
            Date.now() - lastFrontendChange,
          )
        : null;

  const freshnessSeconds =
    freshnessMs !== null
      ? freshnessMs / 1000
      : null;

  const stale =
    !marketClosed &&
    (!websocketConnected ||
      (freshnessSeconds !== null &&
        freshnessSeconds >
          DEFAULT_FRESHNESS_CONFIG.AGING_THRESHOLD_SECONDS));

  const frozen =
    !marketClosed &&
    lastFrontendChange !== null &&
    Date.now() - lastFrontendChange >
      DEFAULT_FRESHNESS_CONFIG.AGING_THRESHOLD_SECONDS * 1000 &&
    spotPrice !== null &&
    websocketConnected;

  const direction = getDirection(marketSignal);

  const score = getScore(marketSignal);

  const confidence =
    getConfidence(marketSignal);

  const reason = getReason(marketSignal);

  const fiveM =
    getTimeframeDirection(marketSignal, "5m");

  const threeM =
    getTimeframeDirection(marketSignal, "3m");

  const oneM =
    getTimeframeDirection(marketSignal, "1m");

  const oi = getOIMetric(marketSignal);

  const rvol = getRVOLMetric(marketSignal);

  const oiChangePct = firstNumber(oi, [
    "oiChangePct",
    "changePct",
    "pctChange",
    "oiPct",
  ]);

  const oiAcceleration = firstNumber(oi, [
    "oiAcceleration",
    "acceleration",
    "oiAccel",
  ]);

  const oiPersistence = firstString(oi, [
    "oiPersistence",
    "persistence",
    "persistenceLevel",
  ]);

  const oiPersistenceScore =
    firstNumber(oi, [
      "oiPersistenceScore",
      "persistenceScore",
    ]);

  const relativeVolume = firstNumber(rvol, [
    "relativeVolume",
    "rvol",
    "ratio",
    "volumeRatio",
  ]);

  const rvolLevel = firstString(rvol, [
    "level",
    "rvolLevel",
    "category",
  ]);

  const impulse3m = getTimeframeMetric(
    marketSignal,
    "3m",
  );

  const impulsePercent = firstNumber(
    impulse3m,
    [
      "changePct",
      "priceChangePct",
      "percent",
      "percentChange",
      "impulsePct",
    ],
  );

  const lifecycle = calculateLifecycle({
    connected: websocketConnected,
    stale,
    marketClosed,
    direction,
    score,
    confidence,
    fiveM,
    threeM,
    oneM,
  });

  const alignedCount = [
    fiveM,
    threeM,
    oneM,
  ].filter(
    (item) =>
      item !== "NEUTRAL" &&
      item === direction,
  ).length;

  const executionConfirmed =
    direction !== "NEUTRAL" &&
    threeM === direction &&
    oneM === direction;

  const structureConfirmed =
    direction !== "NEUTRAL" &&
    fiveM === direction;

  const oiSupportsDirection =
    direction === "BULLISH"
      ? (oiChangePct ?? 0) > 0
      : direction === "BEARISH"
        ? (oiChangePct ?? 0) < 0
        : false;

  const volumeStrong =
    relativeVolume !== null &&
    relativeVolume >= 1.2;

  const scoreStatus =
    score === null
      ? "neutral"
      : score >= 75
        ? "good"
        : score >= 55
          ? "warning"
          : "bad";

  const confidenceStatus =
    confidence === null
      ? "neutral"
      : confidence >= 70
        ? "good"
        : confidence >= 50
          ? "warning"
          : "bad";

  const freshnessStatus =
    marketClosed
      ? "neutral"
      : stale || frozen
        ? "bad"
        : freshnessSeconds !== null &&
            freshnessSeconds >
              DEFAULT_FRESHNESS_CONFIG.FRESH_THRESHOLD_SECONDS
          ? "warning"
          : "good";

  const spotChange =
    spotPrice != null &&
    previousSpotPrice != null
        ? spotPrice - previousSpotPrice
        : null;

  const statusMessage =
    marketClosed
      ? "MARKET CLOSED — LIVE FEED PAUSED"
      : stale
        ? "LIVE DATA STALE — DO NOT TRUST ENTRY"
      : frozen
        ? "PRICE FEED APPEARS FROZEN"
        : lifecycle === "TRIGGERED"
          ? "HIGH QUALITY EXECUTION WINDOW"
          : lifecycle === "CONFIRMED"
            ? "MOVE CONFIRMED — WATCH EXECUTION"
            : lifecycle === "FORMING"
              ? "MOVE FORMING — WAIT FOR CONFIRMATION"
              : lifecycle === "WEAKENING"
                ? "SIGNAL LOSING ALIGNMENT"
                : lifecycle === "INVALIDATED"
                  ? "SIGNAL INVALIDATED"
                  : "WAITING FOR MARKET ALIGNMENT";

  return (
    <section
      className={className}
      style={{
        width: "100%",
        border: `1px solid ${COLORS.border}`,
        background: COLORS.panel,
        borderRadius: 14,
        padding: 14,
        color: COLORS.text,
        boxSizing: "border-box",
        fontFamily:
          "Inter, ui-sans-serif, system-ui, sans-serif",
      }}
    >
      {/* HEADER */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
          marginBottom: 12,
        }}
      >
        <div>
          <div
            style={{
              fontSize: 12,
              color: COLORS.muted,
              textTransform: "uppercase",
              letterSpacing: "0.08em",
            }}
          >
            Live Signal Intelligence
          </div>

          <div
            style={{
              marginTop: 4,
              fontSize: 22,
              fontWeight: 800,
              color: directionColor(direction),
            }}
          >
            {directionSymbol(direction)}{" "}
            {direction}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          <LifecycleBadge lifecycle={lifecycle} />

          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              fontSize: 11,
              color: marketClosed
                ? COLORS.muted
                : freshnessStatus === "good"
                  ? COLORS.green
                  : COLORS.red,
            }}
          >
            <span>
              {marketClosed ? "●" : websocketConnected ? "●" : "○"}
            </span>

            {marketClosed
              ? "PAUSED"
              : websocketConnected
                ? stale
                  ? "STALE"
                  : "LIVE"
                : "DISCONNECTED"}
          </span>
        </div>
      </div>

      {/* STATUS */}
      <div
        style={{
          borderRadius: 9,
          padding: "8px 10px",
          marginBottom: 12,
          background:
            lifecycle === "TRIGGERED"
              ? "rgba(34,197,94,0.10)"
              : lifecycle === "STALE" ||
                  lifecycle === "INVALIDATED"
                ? "rgba(239,68,68,0.10)"
                : "rgba(148,163,184,0.07)",
          color:
            lifecycle === "TRIGGERED"
              ? COLORS.green
              : lifecycle === "STALE" ||
                  lifecycle === "INVALIDATED"
                ? COLORS.red
                : COLORS.muted,
          fontSize: 11,
          fontWeight: 700,
        }}
      >
        {statusMessage}
      </div>

      {/* TOP METRICS */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns:
            "repeat(auto-fit,minmax(130px,1fr))",
          gap: 8,
          marginBottom: 12,
        }}
      >
        <Metric
          label="NIFTY Spot"
          value={formatNumber(spotPrice ?? null, 2)}
          status={marketClosed ? "neutral" : "good"}
          sub={
            marketClosed
              ? "market closed"
              : spotChange !== null
                ? `${spotChange >= 0 ? "+" : ""}${spotChange.toFixed(2)} vs previous`
                : "live market price"
          }
        />

        <Metric
          label="Signal Score"
          value={
            score !== null
              ? `${score.toFixed(0)}/100`
              : "—"
          }
          status={scoreStatus}
        />

        <Metric
          label="Confidence"
          value={
            confidence !== null
              ? `${confidence.toFixed(0)}%`
              : "—"
          }
          status={confidenceStatus}
        />

        <Metric
          label="Feed Age"
          value={
            marketClosed
              ? "PAUSED"
              : freshnessSeconds !== null
                ? `${freshnessSeconds.toFixed(1)}s`
                : "—"
          }
          status={freshnessStatus}
          sub={
            marketClosed
              ? "market closed"
              : frontendTickCount > 0
                ? `${frontendTickCount} price changes received`
                : "waiting for ticks"
          }
        />
      </div>

      {/* TIMEFRAME ALIGNMENT */}
      <div
        style={{
          fontSize: 11,
          fontWeight: 800,
          color: COLORS.muted,
          textTransform: "uppercase",
          letterSpacing: "0.06em",
          marginBottom: 7,
        }}
      >
        5M Structure → 3M Impulse → 1M Execution
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns:
            "repeat(3,minmax(0,1fr))",
          gap: 8,
          marginBottom: 12,
        }}
      >
        {(
          [
            ["5M", fiveM],
            ["3M", threeM],
            ["1M", oneM],
          ] as const
        ).map(([label, value]) => {
          const aligned =
            direction !== "NEUTRAL" &&
            value === direction;

          return (
            <div
              key={label}
              style={{
                border: `1px solid ${
                  aligned
                    ? "rgba(34,197,94,0.35)"
                    : COLORS.border
                }`,
                background: aligned
                  ? "rgba(34,197,94,0.08)"
                  : COLORS.panel2,
                borderRadius: 10,
                padding: 10,
                textAlign: "center",
              }}
            >
              <div
                style={{
                  fontSize: 10,
                  color: COLORS.muted,
                  marginBottom: 4,
                }}
              >
                {label}
              </div>

              <div
                style={{
                  fontSize: 18,
                  fontWeight: 800,
                  color:
                    directionColor(value),
                }}
              >
                {directionSymbol(value)}
              </div>

              <div
                style={{
                  fontSize: 10,
                  marginTop: 3,
                  color:
                    directionColor(value),
                }}
              >
                {value}
              </div>
            </div>
          );
        })}
      </div>

      {/* CONFIRMATION MATRIX */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns:
            "repeat(auto-fit,minmax(170px,1fr))",
          gap: 8,
          marginBottom: 12,
        }}
      >
        <Metric
          label="MTF Alignment"
          value={`${alignedCount}/3`}
          status={
            alignedCount === 3
              ? "good"
              : alignedCount === 2
                ? "warning"
                : "bad"
          }
          sub="5M / 3M / 1M"
        />

        <Metric
          label="3M → 1M Execution"
          value={
            executionConfirmed
              ? "CONFIRMED"
              : "WAITING"
          }
          status={
            executionConfirmed
              ? "good"
              : "warning"
          }
        />

        <Metric
          label="5M Structure"
          value={
            structureConfirmed
              ? "ALIGNED"
              : "NOT ALIGNED"
          }
          status={
            structureConfirmed
              ? "good"
              : "warning"
          }
        />

        <Metric
          label="3M Impulse"
          value={
            impulsePercent !== null
              ? formatPercent(impulsePercent)
              : "—"
          }
          status={
            impulsePercent !== null &&
            Math.abs(impulsePercent) >= 0.15
              ? "good"
              : "neutral"
          }
        />
      </div>

      {/* OI + RVOL */}
      <div
        style={{
          fontSize: 11,
          fontWeight: 800,
          color: COLORS.muted,
          textTransform: "uppercase",
          letterSpacing: "0.06em",
          marginBottom: 7,
        }}
      >
        Participation Quality
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns:
            "repeat(auto-fit,minmax(140px,1fr))",
          gap: 8,
          marginBottom: 12,
        }}
      >
        <Metric
          label="OI Change"
          value={formatPercent(oiChangePct)}
          status={
            oiChangePct !== null &&
            Math.abs(oiChangePct) >= 0.5
              ? "good"
              : "neutral"
          }
          sub={
            oiSupportsDirection
              ? "supports direction"
              : "needs confirmation"
          }
        />

        <Metric
          label="OI Acceleration"
          value={
            oiAcceleration !== null
              ? formatNumber(oiAcceleration, 2)
              : "—"
          }
          status={
            oiAcceleration !== null &&
            Math.abs(oiAcceleration) > 0
              ? "good"
              : "neutral"
          }
        />

        <Metric
          label="OI Persistence"
          value={
            oiPersistence ??
            "—"
          }
          status={
            marketClosed
              ? "neutral"
              : oiPersistence === "HIGH"
                ? "good"
                : oiPersistence === "MODERATE"
                  ? "warning"
                  : "neutral"
          }
          sub={
            oiPersistenceScore !== null
              ? `score ${oiPersistenceScore.toFixed(2)}`
              : undefined
          }
        />

        <Metric
          label="Relative Volume"
          value={
            relativeVolume !== null
              ? `${relativeVolume.toFixed(2)}x`
              : "—"
          }
          status={
            relativeVolume !== null &&
            relativeVolume >= 1.5
              ? "good"
              : relativeVolume !== null &&
                  relativeVolume >= 1.2
                ? "warning"
                : "neutral"
          }
          sub={
            rvolLevel ??
            "participation"
          }
        />
      </div>

      {/* EXECUTION GATE */}
      <div
        style={{
          border: `1px solid ${
            lifecycle === "TRIGGERED"
              ? "rgba(34,197,94,0.40)"
              : COLORS.border
          }`,
          borderRadius: 11,
          padding: 11,
          marginBottom: 10,
          background:
            lifecycle === "TRIGGERED"
              ? "rgba(34,197,94,0.06)"
              : COLORS.panel2,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 10,
            marginBottom: 8,
          }}
        >
          <div
            style={{
              fontSize: 11,
              fontWeight: 800,
              letterSpacing: "0.06em",
            }}
          >
            EXECUTION GATE
          </div>

          <div
            style={{
              fontSize: 13,
              fontWeight: 900,
              color:
                lifecycle === "TRIGGERED"
                  ? COLORS.green
                  : lifecycle === "CONFIRMED"
                    ? COLORS.blue
                    : COLORS.yellow,
            }}
          >
            {lifecycle === "TRIGGERED"
              ? "READY"
              : lifecycle === "CONFIRMED"
                ? "WATCH"
                : "WAIT"}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 6,
          }}
        >
          <Gate
            label="LIVE FEED"
            pass={!marketClosed && !stale && websocketConnected}
          />

          <Gate
            label="3M IMPULSE"
            pass={!marketClosed && threeM === direction}
          />

          <Gate
            label="1M EXECUTION"
            pass={!marketClosed && oneM === direction}
          />

          <Gate
            label="OI FLOW"
            pass={!marketClosed && oiSupportsDirection}
          />

          <Gate
            label="RVOL"
            pass={!marketClosed && volumeStrong}
          />

          <Gate
            label="5M STRUCTURE"
            pass={!marketClosed && structureConfirmed}
          />
        </div>
      </div>

      {/* REASON */}
      <div
        style={{
          borderTop: `1px solid ${COLORS.border}`,
          paddingTop: 9,
          fontSize: 11,
          lineHeight: 1.55,
          color: COLORS.muted,
        }}
      >
        <strong
          style={{
            color: COLORS.text,
          }}
        >
          Engine:
        </strong>{" "}
        {reason}
      </div>

      {backendTimestamp != null && (
        <div
          style={{
            marginTop: 5,
            fontSize: 9,
            color: COLORS.muted,
            opacity: 0.7,
          }}
        >
          Backend timestamp available •
          authoritative feed retained
        </div>
      )}
    </section>
  );
}

function Gate({
  label,
  pass,
}: {
  label: string;
  pass: boolean;
}) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        padding: "4px 7px",
        borderRadius: 999,
        background: pass
          ? "rgba(34,197,94,0.10)"
          : "rgba(148,163,184,0.08)",
        border: `1px solid ${
          pass
            ? "rgba(34,197,94,0.25)"
            : "rgba(148,163,184,0.14)"
        }`,
        color: pass
          ? COLORS.green
          : COLORS.muted,
        fontSize: 9,
        fontWeight: 800,
      }}
    >
      <span>{pass ? "✓" : "○"}</span>
      {label}
    </span>
  );
}