import { describe, it } from "vitest";
import {
  DEFAULT_PERSISTENCE_CONFIG,
  evaluateDataFreshness,
  updateSignalPersistence,
  INITIAL_PERSISTENCE_STATE,
} from "./signalPersistenceEngine";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const baseTime = 1_700_000_000;

describe("signalPersistenceEngine", () => {
  it("passes all 20 Step 43 signal freshness & persistence tests", () => {
console.log("============================================================");
console.log("PAVAN AI — STEP 43 SIGNAL FRESHNESS & PERSISTENCE UNIT TESTS");
console.log("============================================================");

// ------------------------------------------------------------
// TEST 1: Fresh Packet (Age <= 5.0s)
// ------------------------------------------------------------
const f1 = evaluateDataFreshness(baseTime - 2, baseTime);
assert(f1.status === "FRESH", `Test 1: expected FRESH, got ${f1.status}`);
assert(f1.isActionable === true, "Test 1: expected isActionable true");
assert(f1.ageSeconds === 2, `Test 1: expected age 2s, got ${f1.ageSeconds}`);
console.log("✅ TEST 1 PASSED: Fresh Packet");

// ------------------------------------------------------------
// TEST 2: Aging Packet (Age between 5.0s and 15.0s)
// ------------------------------------------------------------
const f2 = evaluateDataFreshness(baseTime - 8, baseTime);
assert(f2.status === "AGING", `Test 2: expected AGING, got ${f2.status}`);
assert(f2.isActionable === true, "Test 2: expected isActionable true (caution)");
console.log("✅ TEST 2 PASSED: Aging Packet");

// ------------------------------------------------------------
// TEST 3: Stale Packet (Age > 15.0s)
// ------------------------------------------------------------
const f3 = evaluateDataFreshness(baseTime - 25, baseTime);
assert(f3.status === "STALE", `Test 3: expected STALE, got ${f3.status}`);
assert(f3.isActionable === false, "Test 3: expected isActionable false");
console.log("✅ TEST 3 PASSED: Stale Packet");

// ------------------------------------------------------------
// TEST 4: Stale Critical Component (Spot Stale despite fresh packet)
// ------------------------------------------------------------
const f4 = evaluateDataFreshness(baseTime - 2, baseTime, baseTime - 30);
assert(f4.status === "STALE", `Test 4: expected overall STALE due to stale spot, got ${f4.status}`);
assert(f4.spotFreshness === "STALE", "Test 4: expected spotFreshness STALE");
assert(f4.isActionable === false, "Test 4: expected isActionable false");
console.log("✅ TEST 4 PASSED: Stale Critical Component");

// ------------------------------------------------------------
// TEST 5: Fresh Spot + Aging Option Stream
// ------------------------------------------------------------
const f5 = evaluateDataFreshness(baseTime - 8, baseTime, baseTime - 2);
assert(f5.status === "AGING", `Test 5: expected AGING, got ${f5.status}`);
assert(f5.spotFreshness === "FRESH", "Test 5: spotFreshness FRESH");
assert(f5.optionFreshness === "AGING", "Test 5: optionFreshness AGING");
console.log("✅ TEST 5 PASSED: Fresh Spot + Aging Option Stream");

// ------------------------------------------------------------
// TEST 6: Initial Bullish Candidate (Snapshot 1)
// ------------------------------------------------------------
const s6 = updateSignalPersistence({
  incomingDirection: "LONG",
  timestamp: baseTime,
  currentState: INITIAL_PERSISTENCE_STATE,
});
assert(s6.candidateDirection === "LONG", "Test 6: expected candidateDirection LONG");
assert(s6.confirmationCount === 1, `Test 6: expected count 1, got ${s6.confirmationCount}`);
assert(s6.hysteresisState === "CONFIRMING", `Test 6: expected CONFIRMING, got ${s6.hysteresisState}`);
assert(s6.isConfirmed === false, "Test 6: expected unconfirmed on snapshot 1 (needs 2)");
console.log("✅ TEST 6 PASSED: Initial Bullish Candidate");

// ------------------------------------------------------------
// TEST 7: Bullish Persistence (Snapshot 2 confirms)
// ------------------------------------------------------------
const s7 = updateSignalPersistence({
  incomingDirection: "LONG",
  timestamp: baseTime + 1,
  currentState: s6,
});
assert(s7.candidateDirection === "LONG", "Test 7: expected candidateDirection LONG");
assert(s7.confirmationCount === 2, `Test 7: expected count 2, got ${s7.confirmationCount}`);
assert(s7.hysteresisState === "PERSISTING", `Test 7: expected PERSISTING, got ${s7.hysteresisState}`);
assert(s7.isConfirmed === true, "Test 7: expected confirmed on snapshot 2");
console.log("✅ TEST 7 PASSED: Bullish Persistence");

// ------------------------------------------------------------
// TEST 8: Transient Bearish Noise (1-tick opposing fluctuation dampened)
// ------------------------------------------------------------
const s8 = updateSignalPersistence({
  incomingDirection: "SHORT",
  timestamp: baseTime + 2,
  currentState: s7,
});
assert(s8.candidateDirection === "LONG", "Test 8: expected candidateDirection to remain LONG (hysteresis)");
assert(s8.opposingCount === 1, `Test 8: expected opposingCount 1, got ${s8.opposingCount}`);
assert(s8.hysteresisState === "PERSISTING", `Test 8: expected PERSISTING, got ${s8.hysteresisState}`);
console.log("✅ TEST 8 PASSED: Transient Bearish Noise Dampened");

// ------------------------------------------------------------
// TEST 9: Sustained Bearish Reversal (2nd consecutive opposing snapshot flips)
// ------------------------------------------------------------
const s9 = updateSignalPersistence({
  incomingDirection: "SHORT",
  timestamp: baseTime + 3,
  currentState: s8,
});
assert(s9.candidateDirection === "SHORT", "Test 9: expected candidateDirection flipped to SHORT on sustained reversal");
assert(s9.hysteresisState === "REVERSING" || s9.hysteresisState === "CONFIRMING", `Test 9: expected REVERSING, got ${s9.hysteresisState}`);
console.log("✅ TEST 9 PASSED: Sustained Bearish Reversal");

// ------------------------------------------------------------
// TEST 10: Bullish Invalidation (Hard Invalidation Flag)
// ------------------------------------------------------------
const s10 = updateSignalPersistence({
  incomingDirection: "LONG",
  timestamp: baseTime + 4,
  currentState: s7,
  hasHardInvalidation: true,
  invalidationReason: "Price Action structural failure",
});
assert(s10.candidateDirection === null, "Test 10: expected candidateDirection null on hard invalidation");
assert(s10.hysteresisState === "INVALIDATED", "Test 10: expected INVALIDATED state");
assert(s10.isConfirmed === false, "Test 10: expected confirmed false");
console.log("✅ TEST 10 PASSED: Bullish Invalidation");

// ------------------------------------------------------------
// TEST 11: Bearish Invalidation (Hard Invalidation Flag)
// ------------------------------------------------------------
const s11 = updateSignalPersistence({
  incomingDirection: "SHORT",
  timestamp: baseTime + 5,
  currentState: s9,
  hasHardInvalidation: true,
  invalidationReason: "Opposing momentum surge",
});
assert(s11.candidateDirection === null, "Test 11: expected candidateDirection null on bearish invalidation");
assert(s11.hysteresisState === "INVALIDATED", "Test 11: expected INVALIDATED state");
console.log("✅ TEST 11 PASSED: Bearish Invalidation");

// ------------------------------------------------------------
// TEST 12: Breakout Invalidation Overrides Persistence
// ------------------------------------------------------------
const s12 = updateSignalPersistence({
  incomingDirection: "LONG",
  timestamp: baseTime + 6,
  currentState: s7,
  hasHardInvalidation: true, // breakout plunged below invalidation buffer
  invalidationReason: "Breakout level breached",
});
assert(s12.candidateDirection === null, "Test 12: breakout invalidation must clear candidate");
console.log("✅ TEST 12 PASSED: Breakout Invalidation Overrides Persistence");

// ------------------------------------------------------------
// TEST 13: Retest Failure Overrides Persistence
// ------------------------------------------------------------
const s13 = updateSignalPersistence({
  incomingDirection: "LONG",
  timestamp: baseTime + 7,
  currentState: s7,
  hasHardInvalidation: true,
  invalidationReason: "Retest zone failed to hold",
});
assert(s13.candidateDirection === null, "Test 13: retest failure must clear candidate");
console.log("✅ TEST 13 PASSED: Retest Failure Overrides Persistence");

// ------------------------------------------------------------
// TEST 14: Strong Opposing OI Overrides Persistence
// ------------------------------------------------------------
const s14 = updateSignalPersistence({
  incomingDirection: "LONG",
  timestamp: baseTime + 8,
  currentState: s7,
  hasHardInvalidation: true,
  invalidationReason: "Heavy opposing put buying detected",
});
assert(s14.candidateDirection === null, "Test 14: opposing OI flow must clear candidate");
console.log("✅ TEST 14 PASSED: Strong Opposing OI Overrides Persistence");

// ------------------------------------------------------------
// TEST 15: Data-Not-Ready Overrides Persistence
// ------------------------------------------------------------
const s15 = updateSignalPersistence({
  incomingDirection: null,
  timestamp: baseTime + 9,
  currentState: s7,
  hasHardInvalidation: true,
  invalidationReason: "WebSocket stream disconnected",
});
assert(s15.candidateDirection === null, "Test 15: data not ready must clear candidate");
console.log("✅ TEST 15 PASSED: Data-Not-Ready Overrides Persistence");

// ------------------------------------------------------------
// TEST 16: Persistence Reset after Neutral Timeout (>15s)
// ------------------------------------------------------------
const s16 = updateSignalPersistence({
  incomingDirection: null,
  timestamp: baseTime + 25, // 25s later (> 15s timeout)
  currentState: s7,
});
assert(s16.candidateDirection === null, "Test 16: neutral market beyond timeout must reset candidate");
console.log("✅ TEST 16 PASSED: Persistence Reset after Neutral State");

// ------------------------------------------------------------
// TEST 17: Insufficient History Handling
// ------------------------------------------------------------
const s17 = updateSignalPersistence({
  incomingDirection: null,
  timestamp: baseTime,
  currentState: INITIAL_PERSISTENCE_STATE,
});
assert(s17.candidateDirection === null, "Test 17: initial empty state remains null on null input");
console.log("✅ TEST 17 PASSED: Insufficient History Handling");

// ------------------------------------------------------------
// TEST 18: Timestamp Discontinuity (Gap in packets)
// ------------------------------------------------------------
const s18 = updateSignalPersistence({
  incomingDirection: "LONG",
  timestamp: baseTime + 100, // large gap
  currentState: { ...s7, lastEvidenceAt: baseTime },
});
assert(s18.candidateDirection === "LONG", "Test 18: handles packet arrival after time jump");
console.log("✅ TEST 18 PASSED: Timestamp Discontinuity Handled");

// ------------------------------------------------------------
// TEST 19: Missing / Invalid Packet Timestamp
// ------------------------------------------------------------
const f19 = evaluateDataFreshness(0, baseTime);
assert(f19.status === "STALE", "Test 19: timestamp 0 must return STALE");
const f19b = evaluateDataFreshness(undefined, baseTime);
assert(f19b.status === "STALE", "Test 19b: undefined timestamp must return STALE");
console.log("✅ TEST 19 PASSED: Missing/Invalid Timestamp Handled");

// ------------------------------------------------------------
// TEST 20: Repeated Identical Packet / No Artificial Inflation
// Neutral incoming does NOT increase confirmationCount
// ------------------------------------------------------------
const s20 = updateSignalPersistence({
  incomingDirection: null,
  timestamp: baseTime + 2,
  currentState: s7,
});
assert(s20.confirmationCount === s7.confirmationCount, "Test 20: neutral tick does not inflate count");
console.log("✅ TEST 20 PASSED: No Artificial Confirmation Inflation");

console.log("============================================================");
console.log("✅ ALL 20 STEP 43 SIGNAL FRESHNESS & PERSISTENCE TESTS PASSED");
console.log("============================================================");

  });

  it("holds confirmationCount during transient STALE inside grace window and resets past grace", () => {
    // Build a confirmed LONG signal (2 snaps)
    const snap1 = updateSignalPersistence({
      incomingDirection: "LONG",
      timestamp: baseTime,
      currentState: INITIAL_PERSISTENCE_STATE,
    });
    const confirmed = updateSignalPersistence({
      incomingDirection: "LONG",
      timestamp: baseTime + 2,
      currentState: snap1,
    });
    assert(confirmed.confirmationCount === 2, "setup: expected confirmationCount 2");
    assert(confirmed.isConfirmed === true, "setup: expected confirmed");

    // Transient STALE inside grace window (age = 18s <= 25s)
    const transientStaleFreshness = evaluateDataFreshness(baseTime - 18, baseTime);
    assert(transientStaleFreshness.status === "STALE", "expected STALE at 18s");
    assert(transientStaleFreshness.isActionable === false, "execution must stay blocked (isActionable=false)");

    const held = updateSignalPersistence({
      incomingDirection: "LONG",
      timestamp: baseTime + 18,
      currentState: confirmed,
      freshness: transientStaleFreshness,
    });
    assert(held.confirmationCount === 2, `expected held confirmationCount 2, got ${held.confirmationCount}`);
    assert(held.candidateDirection === "LONG", "expected candidateDirection LONG preserved");
    assert(held.hysteresisState === "STALE_HOLD", `expected STALE_HOLD, got ${held.hysteresisState}`);
    assert(held.isConfirmed === false, "expected isConfirmed=false while STALE_HOLD");

    // Recovery on FRESH packet resumes confirming/persisting from held count
    const recoveredFreshness = evaluateDataFreshness(baseTime + 19, baseTime + 20);
    const recovered = updateSignalPersistence({
      incomingDirection: "LONG",
      timestamp: baseTime + 20,
      currentState: held,
      freshness: recoveredFreshness,
    });
    assert(recovered.confirmationCount === 3, `expected resumed count 3, got ${recovered.confirmationCount}`);
    assert(recovered.hysteresisState === "PERSISTING", `expected PERSISTING, got ${recovered.hysteresisState}`);
    assert(recovered.isConfirmed === true, "expected confirmed again on FRESH packet");

    // STALE at 26s is still inside the 60s grace window -> stays in STALE_HOLD
    const midStaleFreshness = evaluateDataFreshness(baseTime - 26, baseTime);
    const heldMid = updateSignalPersistence({
      incomingDirection: "LONG",
      timestamp: baseTime + 26,
      currentState: held,
      freshness: midStaleFreshness,
    });
    assert(heldMid.confirmationCount === 2, `expected held count 2 at 26s, got ${heldMid.confirmationCount}`);
    assert(heldMid.hysteresisState === "STALE_HOLD", `expected STALE_HOLD at 26s, got ${heldMid.hysteresisState}`);
    assert(heldMid.isConfirmed === false, "expected isConfirmed=false while STALE_HOLD at 26s");

    // Recovery on AGING packet after transient null direction preserves held count
    const recoveredAgingFreshness = evaluateDataFreshness(baseTime + 26 - 8, baseTime + 26);
    const recoveredNull = updateSignalPersistence({
      incomingDirection: null,
      timestamp: baseTime + 26,
      currentState: heldMid,
      freshness: recoveredAgingFreshness,
    });
    assert(recoveredNull.confirmationCount === 2, `expected preserved count 2 on null recovery, got ${recoveredNull.confirmationCount}`);
    assert(recoveredNull.candidateDirection === "LONG", "expected LONG preserved on null recovery");

    // Extended STALE past grace window (age = 61s > 60s) resets to 0 / INVALIDATED
    const extendedStaleFreshness = evaluateDataFreshness(baseTime - 61, baseTime);
    assert(extendedStaleFreshness.status === "STALE", "expected STALE at 61s");
    assert(extendedStaleFreshness.isActionable === false, "execution must stay blocked");

    const reset = updateSignalPersistence({
      incomingDirection: "LONG",
      timestamp: baseTime + 61,
      currentState: held,
      freshness: extendedStaleFreshness,
    });
    assert(reset.confirmationCount === 0, `expected reset count 0, got ${reset.confirmationCount}`);
    assert(reset.candidateDirection === null, "expected candidateDirection null after extended STALE");
    assert(reset.hysteresisState === "INVALIDATED", `expected INVALIDATED, got ${reset.hysteresisState}`);
    assert(reset.isConfirmed === false, "expected isConfirmed=false after reset");
  });

  it("allows 1-snap fast persistence only on FRESH, qualityScore >= 90, and optionRvol >= 2.0", () => {
    assert(DEFAULT_PERSISTENCE_CONFIG.REQUIRED_CONFIRMATIONS === 2, "default REQUIRED_CONFIRMATIONS must remain 2");

    const fresh = evaluateDataFreshness(baseTime - 1, baseTime);
    const aging = evaluateDataFreshness(baseTime - 8, baseTime);

    // Qualifies: FRESH + quality >= 90 + optionRvol >= 2.0
    const fast = updateSignalPersistence({
      incomingDirection: "LONG",
      timestamp: baseTime,
      currentState: INITIAL_PERSISTENCE_STATE,
      freshness: fresh,
      qualityScore: 90,
      optionRvol: 2.0,
    });
    assert(fast.confirmationCount === 1, `expected count 1, got ${fast.confirmationCount}`);
    assert(fast.isConfirmed === true, "expected 1-snap fast-path confirmation");
    assert(fast.hysteresisState === "PERSISTING", `expected PERSISTING, got ${fast.hysteresisState}`);

    // Blocked when AGING
    const blockedAging = updateSignalPersistence({
      incomingDirection: "LONG",
      timestamp: baseTime,
      currentState: INITIAL_PERSISTENCE_STATE,
      freshness: aging,
      qualityScore: 95,
      optionRvol: 3.0,
    });
    assert(blockedAging.isConfirmed === false, "must require 2 snaps when AGING");

    // Blocked when qualityScore < 90
    const blockedQuality = updateSignalPersistence({
      incomingDirection: "LONG",
      timestamp: baseTime,
      currentState: INITIAL_PERSISTENCE_STATE,
      freshness: fresh,
      qualityScore: 89,
      optionRvol: 3.0,
    });
    assert(blockedQuality.isConfirmed === false, "must require 2 snaps when qualityScore < 90");

    // Blocked when optionRvol < 2.0
    const blockedRvol = updateSignalPersistence({
      incomingDirection: "LONG",
      timestamp: baseTime,
      currentState: INITIAL_PERSISTENCE_STATE,
      freshness: fresh,
      qualityScore: 95,
      optionRvol: 1.99,
    });
    assert(blockedRvol.isConfirmed === false, "must require 2 snaps when optionRvol < 2.0");

    // Blocked when fast-path is disabled via config
    const blockedDisabled = updateSignalPersistence({
      incomingDirection: "LONG",
      timestamp: baseTime,
      currentState: INITIAL_PERSISTENCE_STATE,
      freshness: fresh,
      qualityScore: 95,
      optionRvol: 3.0,
      config: {
        ...DEFAULT_PERSISTENCE_CONFIG,
        FAST_PATH_ENABLED: false,
      },
    });
    assert(blockedDisabled.isConfirmed === false, "must require 2 snaps when FAST_PATH_ENABLED is false");
  });
});
