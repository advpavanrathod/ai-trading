import { useEffect, useState } from "react";
import { API_BASE_URL } from "../config";

type TimeframeReadiness = {
  state: string;
  ready: boolean;
  availableSeconds: number;
  requiredSeconds: number;
  remainingSeconds: number;
  progressPercent: number;
};

type DataReadinessResponse = {
  overallState: string;
  fullyReady: boolean;
  message: string;
  oneMinute: TimeframeReadiness;
  fiveMinute: TimeframeReadiness;
};

function stateColor(state: string) {
  if (state === "PAUSED") {
    return {
      background: "rgba(148, 163, 184, 0.14)",
      color: "#94a3b8",
    };
  }

  if (state === "READY") {
    return {
      background: "#0f5132",
      color: "#d1e7dd",
    };
  }

  if (
    state === "WARMING_UP" ||
    state === "COLLECTING"
  ) {
    return {
      background: "#664d03",
      color: "#fff3cd",
    };
  }

  if (state === "FULL") {
    return {
      background: "#0f5132",
      color: "#d1e7dd",
    };
  }

  return {
    background: "#842029",
    color: "#f8d7da",
  };
}

function TimeframeCard({
  label,
  data,
}: {
  label: string;
  data: TimeframeReadiness;
}) {
  const colors = stateColor(data.state);

  const progress = Math.min(
    100,
    Math.max(0, data.progressPercent)
  );

  return (
    <div
      style={{
        flex: "1 1 260px",
        minWidth: 240,
        padding: 14,
        borderRadius: 8,
        border: "1px solid #343a40",
        backgroundColor: "#17191c",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 10,
        }}
      >
        <strong>{label}</strong>

        <span
          style={{
            padding: "4px 9px",
            borderRadius: 5,
            fontSize: 12,
            fontWeight: 700,
            backgroundColor: colors.background,
            color: colors.color,
          }}
        >
          {data.state}
        </span>
      </div>

      <div
        style={{
          fontSize: 13,
          color: "#adb5bd",
          marginBottom: 8,
        }}
      >
        {data.progressPercent.toFixed(0)}% ready
      </div>

      <div
        style={{
          height: 7,
          borderRadius: 5,
          backgroundColor: "#343a40",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: `${progress}%`,
            height: "100%",
            backgroundColor:
              data.ready ? "#198754" : "#ffc107",
            transition: "width 0.4s ease",
          }}
        />
      </div>

      <div
        style={{
          marginTop: 9,
          fontSize: 12,
          color: "#868e96",
        }}
      >
        Available:{" "}
        {data.availableSeconds.toFixed(0)}s /{" "}
        {data.requiredSeconds.toFixed(0)}s
      </div>
    </div>
  );
}

export default function DataReadiness({
  marketClosed = false,
}: {
  marketClosed?: boolean;
}) {
  const [data, setData] =
    useState<DataReadinessResponse | null>(null);

  const [error, setError] =
    useState<string | null>(null);

  useEffect(() => {
    if (marketClosed) {
      return;
    }

    let active = true;
    let inFlight = false;
    let controller: AbortController | null = null;

    async function loadReadiness() {
      if (inFlight) return;
      inFlight = true;
      controller = new AbortController();

      try {
        const response = await fetch(
          `${API_BASE_URL}/api/readiness`,
          { signal: controller.signal }
        );

        if (!response.ok) {
          throw new Error(
            `HTTP ${response.status}`
          );
        }

        const json =
          (await response.json()) as DataReadinessResponse;

        if (!active) return;
        setData(json);
        setError(null);
      } catch (err) {
        if (
          !active ||
          (err instanceof Error && err.name === "AbortError")
        ) {
          return;
        }
        setError(
          err instanceof Error
            ? err.message
            : "Unable to read readiness"
        );
      } finally {
        inFlight = false;
        controller = null;
      }
    }

    loadReadiness();

    const timer = window.setInterval(
      loadReadiness,
      2000
    );

    return () => {
      active = false;
      window.clearInterval(timer);
      controller?.abort();
    };
  }, [marketClosed]);

  if (marketClosed) {
    const pausedColors = stateColor("PAUSED");
    const pausedCard: TimeframeReadiness = {
      state: "PAUSED",
      ready: false,
      availableSeconds: data?.oneMinute.availableSeconds ?? 0,
      requiredSeconds: data?.oneMinute.requiredSeconds ?? 60,
      remainingSeconds: 0,
      progressPercent: data?.oneMinute.progressPercent ?? 0,
    };
    const pausedFiveCard: TimeframeReadiness = {
      state: "PAUSED",
      ready: false,
      availableSeconds: data?.fiveMinute.availableSeconds ?? 0,
      requiredSeconds: data?.fiveMinute.requiredSeconds ?? 300,
      remainingSeconds: 0,
      progressPercent: data?.fiveMinute.progressPercent ?? 0,
    };

    return (
      <div
        style={{
          marginBottom: 16,
          padding: 18,
          borderRadius: 10,
          border: "1px solid #343a40",
          backgroundColor: "#111315",
          color: "#e9ecef",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 16,
            flexWrap: "wrap",
            marginBottom: 14,
          }}
        >
          <div>
            <div
              style={{
                fontSize: 12,
                color: "#868e96",
                marginBottom: 5,
              }}
            >
              HISTORICAL DATA READINESS
            </div>

            <div
              style={{
                fontSize: 20,
                fontWeight: 700,
                color: "#94a3b8",
              }}
            >
              Market closed — resumes 09:15 IST.
            </div>
          </div>

          <span
            style={{
              padding: "7px 14px",
              borderRadius: 6,
              fontSize: 14,
              fontWeight: 700,
              backgroundColor: pausedColors.background,
              color: pausedColors.color,
            }}
          >
            PAUSED
          </span>
        </div>

        <div
          style={{
            display: "flex",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <TimeframeCard
            label="1-Minute Engine"
            data={pausedCard}
          />

          <TimeframeCard
            label="5-Minute Engine"
            data={pausedFiveCard}
          />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div
        style={{
          marginBottom: 16,
          padding: 16,
          borderRadius: 10,
          border: "1px solid #842029",
          backgroundColor: "#17191c",
          color: "#f8d7da",
        }}
      >
        Data readiness unavailable: {error}
      </div>
    );
  }

  if (!data) {
    return (
      <div
        style={{
          marginBottom: 16,
          padding: 16,
          borderRadius: 10,
          backgroundColor: "#17191c",
          color: "#adb5bd",
        }}
      >
        Loading data readiness...
      </div>
    );
  }

  const overallColors =
    stateColor(data.overallState);

  return (
    <div
      style={{
        marginBottom: 16,
        padding: 18,
        borderRadius: 10,
        border: "1px solid #343a40",
        backgroundColor: "#111315",
        color: "#e9ecef",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 16,
          flexWrap: "wrap",
          marginBottom: 14,
        }}
      >
        <div>
          <div
            style={{
              fontSize: 12,
              color: "#868e96",
              marginBottom: 5,
            }}
          >
            HISTORICAL DATA READINESS
          </div>

          <div
            style={{
              fontSize: 20,
              fontWeight: 700,
            }}
          >
            {data.message}
          </div>
        </div>

        <span
          style={{
            padding: "7px 14px",
            borderRadius: 6,
            fontSize: 14,
            fontWeight: 700,
            backgroundColor:
              overallColors.background,
            color: overallColors.color,
          }}
        >
          {data.overallState}
        </span>
      </div>

      <div
        style={{
          display: "flex",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <TimeframeCard
          label="1-Minute Engine"
          data={data.oneMinute}
        />

        <TimeframeCard
          label="5-Minute Engine"
          data={data.fiveMinute}
        />
      </div>
    </div>
  );
}