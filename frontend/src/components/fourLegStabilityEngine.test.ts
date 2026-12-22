import { describe, it } from "vitest";
import { calculateFourLegStability } from "./fourLegStabilityEngine";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

describe("fourLegStabilityEngine", () => {
  it("tracks distinct aligned snapshots and resets on mixed structure", () => {
    let state = null;
    const first = calculateFourLegStability({ previousState: state, direction: "BULLISH", timestamp: 100 });
    assert(!first.isStable && first.consecutiveSnapshots === 1, "first aligned snapshot must not be stable");
    state = first.nextState;

    const duplicate = calculateFourLegStability({ previousState: state, direction: "BULLISH", timestamp: 100 });
    assert(duplicate.consecutiveSnapshots === 1, "duplicate timestamp must not increase stability");

    const second = calculateFourLegStability({ previousState: state, direction: "BULLISH", timestamp: 101 });
    assert(second.isStable && second.consecutiveSnapshots === 2, "second distinct aligned snapshot must be stable");
    state = second.nextState;

    const mixed = calculateFourLegStability({ previousState: state, direction: "MIXED", timestamp: 102 });
    assert(!mixed.isStable && mixed.consecutiveSnapshots === 0, "mixed structure must reset stability");
  });
});
