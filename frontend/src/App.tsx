import {
  useEffect,
  useState,
} from "react";

import { useOiSocket } from "./hooks/useOiSocket";
import { OiTable } from "./components/OiTable";
import { HistoryPanel } from "./components/HistoryPanel";

import {
  OverallNiftyBias,
  calculateOverallNiftyBias,
} from "./components/OverallNiftyBias";

import { TradeReadiness } from "./components/TradeReadiness";

import DataReadiness from "./components/DataReadiness";

import {
  calculatePriceActionConfirmation,
} from "./components/priceActionEngine";


// ============================================================
// MARKET SESSION TYPE
// ============================================================

type MarketSessionInfo = {
  session:
    | "CLOSED"
    | "PRE_OPEN"
    | "LIVE"
    | "POST_MARKET";

  label: string;
  description: string;

  isLive: boolean;
  isClosed: boolean;
};


// ============================================================
// WEBSOCKET STATUS COLORS
// ============================================================

const STATUS_COLORS: Record<
  string,
  string
> = {
  connecting: "#f0ad4e",
  open: "#2ecc71",
  closed: "#e74c3c",
  error: "#e74c3c",
};


// ============================================================
// MARKET SESSION COLORS
// ============================================================

const MARKET_SESSION_COLORS: Record<
  string,
  string
> = {
  CLOSED: "#ea868f",
  PRE_OPEN: "#f0ad4e",
  LIVE: "#75b798",
  POST_MARKET: "#74c0fc",
};


// ============================================================
// APPLICATION
// ============================================================

export default function App() {

  // ==========================================================
  // OI WEBSOCKET DATA
  // ==========================================================

  const {
    rows,
    atmStrike,
    spotPrice,
    previousSpotPrice,
    priceHistory,
    lastUpdate,
    status,
  } = useOiSocket();


  // ==========================================================
  // MARKET SESSION STATE
  // ==========================================================

  const [
    marketSession,
    setMarketSession,
  ] = useState<MarketSessionInfo | null>(
    null
  );


  // ==========================================================
  // MARKET SESSION API
  //
  // IMPORTANT:
  //
  // WebSocket "open" means:
  //     Feed connection is open.
  //
  // Market session "LIVE" means:
  //     NSE market is actually live.
  //
  // These are intentionally kept separate.
  // ==========================================================

  useEffect(() => {

    let cancelled = false;

    const fetchMarketSession =
      async () => {

        try {

          const response =
            await fetch(
              "http://127.0.0.1:8000/api/session"
            );

          if (!response.ok) {
            throw new Error(
              `Session request failed: ${response.status}`
            );
          }

          const data =
            (await response.json()) as MarketSessionInfo;

          if (!cancelled) {
            setMarketSession(data);
          }

        } catch (error) {

          console.error(
            "Failed to fetch market session:",
            error
          );

        }
      };


    // Initial session check
    fetchMarketSession();


    // Refresh every 30 seconds
    const timer =
      window.setInterval(
        fetchMarketSession,
        30_000
      );


    return () => {

      cancelled = true;

      window.clearInterval(
        timer
      );

    };

  }, []);


  // ==========================================================
  // NIFTY SPOT PRICE DIRECTION
  // ==========================================================

  const spotChange =
    spotPrice !== null &&
    previousSpotPrice !== null
      ? spotPrice -
        previousSpotPrice
      : null;


  const spotDirection =
    spotChange === null
      ? "FLAT"
      : spotChange > 0
      ? "UP"
      : spotChange < 0
      ? "DOWN"
      : "FLAT";


  // ==========================================================
  // OVERALL NIFTY CALCULATION
  // ==========================================================

  const overall =
    calculateOverallNiftyBias(
      rows,
      atmStrike
    );


  // ==========================================================
  // PRICE ACTION CONFIRMATION
  // ==========================================================

  const priceAction =
    calculatePriceActionConfirmation({
      overallBias:
        overall.bias,

      currentPrice:
        spotPrice,

      history:
        priceHistory,
    });


  // ==========================================================
  // SPOT DISPLAY CONFIGURATION
  // ==========================================================

  const spotDirectionColor =
    spotDirection === "UP"
      ? "#75b798"
      : spotDirection === "DOWN"
      ? "#ea868f"
      : "#adb5bd";


  const spotDirectionSymbol =
    spotDirection === "UP"
      ? "▲"
      : spotDirection === "DOWN"
      ? "▼"
      : "●";


  // ==========================================================
  // PRICE ACTION DISPLAY CONFIGURATION
  // ==========================================================

  const priceActionColor =
    priceAction.status ===
    "CONFIRMED"
      ? priceAction.bias ===
        "BULLISH"
        ? "#75b798"
        : "#ea868f"
      : "#f0ad4e";


  const priceActionSymbol =
    priceAction.status ===
    "CONFIRMED"
      ? priceAction.bias ===
        "BULLISH"
        ? "▲"
        : "▼"
      : "●";


  // ==========================================================
  // MARKET SESSION DISPLAY CONFIGURATION
  // ==========================================================

  const marketSessionColor =
    marketSession
      ? MARKET_SESSION_COLORS[
          marketSession.session
        ] ?? "#adb5bd"
      : "#f0ad4e";


  const marketSessionSymbol =
    marketSession?.session ===
    "LIVE"
      ? "🟢"
      : marketSession?.session ===
        "CLOSED"
      ? "🔴"
      : marketSession?.session ===
        "PRE_OPEN"
      ? "🟡"
      : marketSession?.session ===
        "POST_MARKET"
      ? "🔵"
      : "●";


  // ==========================================================
  // RENDER
  // ==========================================================

  return (

    <div
      style={{
        minHeight: "100vh",
        backgroundColor:
          "#121417",
        fontFamily:
          "system-ui, sans-serif",
        padding: 24,
        boxSizing:
          "border-box",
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


        {/* ==================================================
            MARKET SESSION
        ================================================== */}

        <span
          title={
            marketSession?.description ??
            "Checking market session..."
          }
          style={{
            display:
              "inline-flex",
            alignItems:
              "center",
            gap: 6,
            fontSize: 13,
            fontWeight: 600,
            color:
              marketSessionColor,
          }}
        >

          <span>
            {marketSessionSymbol}
          </span>

          {marketSession?.label ??
            "CHECKING MARKET"}

        </span>


        {/* ==================================================
            FEED / WEBSOCKET STATUS

            This is NOT the market status.
        ================================================== */}

        <span
          title="WebSocket feed connection status"
          style={{
            display:
              "inline-flex",
            alignItems:
              "center",
            gap: 6,
            fontSize: 12,
            color: "#adb5bd",
          }}
        >

          <span
            style={{
              width: 8,
              height: 8,
              borderRadius:
                "50%",
              backgroundColor:
                STATUS_COLORS[
                  status
                ] ??
                "#868e96",
              display:
                "inline-block",
            }}
          />

          Feed: {status}

        </span>


        {/* ==================================================
            ATM
        ================================================== */}

        {atmStrike !== null && (

          <span
            style={{
              fontSize: 13,
              color:
                "#adb5bd",
            }}
          >
            ATM: {atmStrike}
          </span>

        )}


        {/* ==================================================
            NIFTY SPOT
        ================================================== */}

        {spotPrice !== null && (

          <span
            style={{
              display:
                "inline-flex",
              alignItems:
                "center",
              gap: 8,
              fontSize: 14,
              fontWeight: 700,
              color:
                "#e9ecef",
            }}
          >

            NIFTY:{" "}

            <strong>
              {spotPrice.toFixed(
                2
              )}
            </strong>


            {spotChange !==
              null && (

              <span
                style={{
                  color:
                    spotDirectionColor,
                  fontWeight: 700,
                }}
              >

                {spotChange > 0
                  ? "+"
                  : ""}

                {spotChange.toFixed(
                  2
                )}

              </span>

            )}


            <span
              style={{
                color:
                  spotDirectionColor,
                fontWeight: 700,
              }}
            >

              {spotDirectionSymbol}{" "}
              {spotDirection}

            </span>

          </span>

        )}


        {/* ==================================================
            LAST UPDATE
        ================================================== */}

        {lastUpdate !==
          null && (

          <span
            style={{
              fontSize: 13,
              color:
                "#868e96",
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
          MARKET SESSION DESCRIPTION
      ===================================================== */}

      {marketSession && (

        <div
          style={{
            marginBottom: 16,
            padding:
              "10px 14px",
            borderRadius: 8,
            border:
              "1px solid #343a40",
            backgroundColor:
              "#17191c",
            color:
              "#adb5bd",
            fontSize: 12,
          }}
        >

          <strong
            style={{
              color:
                marketSessionColor,
            }}
          >
            {marketSession.label}
          </strong>

          {" — "}

          {marketSession.description}

        </div>

      )}


      {/* =====================================================
          PRICE ACTION CONFIRMATION
      ===================================================== */}

      <div
        style={{
          marginBottom: 16,
          padding: 16,
          borderRadius: 10,
          border:
            "1px solid #343a40",
          backgroundColor:
            "#17191c",
        }}
      >

        <div
          style={{
            display:
              "flex",
            justifyContent:
              "space-between",
            alignItems:
              "center",
            gap: 20,
            flexWrap:
              "wrap",
          }}
        >

          <div>

            <div
              style={{
                fontSize: 12,
                color:
                  "#868e96",
                marginBottom: 5,
              }}
            >
              PRICE ACTION
            </div>


            <div
              style={{
                color:
                  priceActionColor,
                fontSize: 18,
                fontWeight: 700,
              }}
            >

              {priceActionSymbol}{" "}
              {priceAction.status}

            </div>

          </div>


          <div
            style={{
              fontSize: 13,
              color:
                "#adb5bd",
              maxWidth: 700,
            }}
          >
            {priceAction.reason}
          </div>

        </div>


        <div
          style={{
            marginTop: 14,
            paddingTop: 12,
            borderTop:
              "1px solid #343a40",
            display:
              "flex",
            gap: 24,
            flexWrap:
              "wrap",
            fontSize: 13,
          }}
        >

          {/* 1M */}

          <span
            style={{
              color:
                "#adb5bd",
            }}
          >

            1M Δ:{" "}

            <strong
              style={{
                color:
                  priceAction.oneMinChange !==
                  null
                    ? priceAction.oneMinChange >
                      0
                      ? "#75b798"
                      : priceAction.oneMinChange <
                        0
                      ? "#ea868f"
                      : "#e9ecef"
                    : "#868e96",
              }}
            >

              {priceAction.oneMinChange !==
              null
                ? `${
                    priceAction.oneMinChange >
                    0
                      ? "+"
                      : ""
                  }${priceAction.oneMinChange.toFixed(
                    2
                  )}`
                : "--"}

            </strong>

          </span>


          {/* 5M */}

          <span
            style={{
              color:
                "#adb5bd",
            }}
          >

            5M Δ:{" "}

            <strong
              style={{
                color:
                  priceAction.fiveMinChange !==
                  null
                    ? priceAction.fiveMinChange >
                      0
                      ? "#75b798"
                      : priceAction.fiveMinChange <
                        0
                      ? "#ea868f"
                      : "#e9ecef"
                    : "#868e96",
              }}
            >

              {priceAction.fiveMinChange !==
              null
                ? `${
                    priceAction.fiveMinChange >
                    0
                      ? "+"
                      : ""
                  }${priceAction.fiveMinChange.toFixed(
                    2
                  )}`
                : "--"}

            </strong>

          </span>


          {/* Recent High */}

          <span
            style={{
              color:
                "#adb5bd",
            }}
          >

            Recent High:{" "}

            <strong
              style={{
                color:
                  "#e9ecef",
              }}
            >

              {priceAction.recentHigh !==
              null
                ? priceAction.recentHigh.toFixed(
                    2
                  )
                : "--"}

            </strong>

          </span>


          {/* Recent Low */}

          <span
            style={{
              color:
                "#adb5bd",
            }}
          >

            Recent Low:{" "}

            <strong
              style={{
                color:
                  "#e9ecef",
              }}
            >

              {priceAction.recentLow !==
              null
                ? priceAction.recentLow.toFixed(
                    2
                  )
                : "--"}

            </strong>

          </span>


          {/* Breakout */}

          <span
            style={{
              color:
                priceAction.breakout
                  ? "#75b798"
                  : "#868e96",
              fontWeight: 600,
            }}
          >

            Breakout:{" "}

            {priceAction.breakout
              ? "YES"
              : "NO"}

          </span>


          {/* Breakdown */}

          <span
            style={{
              color:
                priceAction.breakdown
                  ? "#ea868f"
                  : "#868e96",
              fontWeight: 600,
            }}
          >

            Breakdown:{" "}

            {priceAction.breakdown
              ? "YES"
              : "NO"}

          </span>


          {/* Samples */}

          <span
            style={{
              color:
                "#adb5bd",
            }}
          >

            Samples:{" "}

            <strong
              style={{
                color:
                  "#e9ecef",
              }}
            >
              {priceHistory.length}
            </strong>

          </span>

        </div>

      </div>


      {/* =====================================================
          OVERALL NIFTY BIAS
      ===================================================== */}

      <OverallNiftyBias
        rows={rows}
        atmStrike={atmStrike}
      />


      {/* =====================================================
          DATA READINESS
      ===================================================== */}

      <DataReadiness />


      {/* =====================================================
          TRADE READINESS
      ===================================================== */}

      <TradeReadiness
        rows={rows}
        overallBias={
          overall.bias
        }
        marketState={
          overall.marketState
        }
        confidence={
          overall.confidence
        }
        atmStrike={
          atmStrike
        }
        priceAction={
          priceAction
        }
      />


      {/* =====================================================
          LIVE OPTION CHAIN
      ===================================================== */}

      <div
        style={{
          backgroundColor:
            "#1a1d21",
          borderRadius: 8,
          border:
            "1px solid #2b2f33",
          overflow:
            "hidden",
        }}
      >

        <OiTable
          rows={rows}
        />

      </div>


      {/* =====================================================
          HISTORY
      ===================================================== */}

      <HistoryPanel />

    </div>
  );
}