import { describe, expect, it } from "vitest";

import {
    calculateSniperDecision,
    type SniperDecisionInput,
} from "./sniperDecisionEngine";

function baseInput(
    overrides: Partial<SniperDecisionInput> = {}
): SniperDecisionInput {
    return {
        agreementState: "SNIPER_ARMED",

        quality: {
            state: "QUALIFIED",
            direction: "LONG",
            score: 92,
            triggerReady: true,
            reason: "High-quality setup",
            factors: [],
        },

        trigger: {
            state: "ENTRY_READY",
            direction: "LONG",
            triggerReady: true,

            entryPrice: 1000,
            stopLoss: 985,

            target1: 1025,
            target2: 1040,

            risk: 15,
            reward1: 25,
            reward2: 40,

            riskReward1: 1.67,
            riskReward2: 2.67,

            triggerType: "BREAKOUT_RETEST",

            reason: "Confirmed breakout retest",
            factors: [],
            entryLow: 995,
            entryHigh: 1005,
        },

        dataReady: true,

        dangerousMarket: false,
        reversalCooldown: false,

        ...overrides,
    };
}

describe("sniperDecisionEngine", () => {
    it("creates a final TRADE_READY LONG decision", () => {
        const result = calculateSniperDecision(baseInput());

        expect(result.state).toBe("TRADE_READY");
        expect(result.direction).toBe("LONG");
        expect(result.triggerReady).toBe(true);

        expect(result.entryPrice).toBe(1000);
        expect(result.entryLow).toBe(995);
        expect(result.entryHigh).toBe(1005);
        expect(result.stopLoss).toBe(985);
        expect(result.target1).toBe(1025);
        expect(result.target2).toBe(1040);
        expect(result.score).toBe(92);
        expect(result.quality).not.toBeNull();
        expect(result.trigger).not.toBeNull();
    });

    it("creates a final TRADE_READY SHORT decision", () => {
        const result = calculateSniperDecision(
            baseInput({
                quality: {
                    state: "QUALIFIED",
                    direction: "SHORT",
                    score: 91,
                    triggerReady: true,
                    reason: "High-quality SHORT",
                    factors: [],
                },

                trigger: {
                    state: "ENTRY_READY",
                    direction: "SHORT",
                    triggerReady: true,
                    entryLow: 995,
                    entryHigh: 1005,

                    entryPrice: 1000,
                    stopLoss: 1015,
                    

                    target1: 975,
                    target2: 960,

                    risk: 15,
                    reward1: 25,
                    reward2: 40,

                    riskReward1: 1.67,
                    riskReward2: 2.67,

                    triggerType: "BREAKOUT_RETEST",

                    reason: "Confirmed bearish retest",
                    factors: [],
                },
            })
        );

        expect(result.state).toBe("TRADE_READY");
        expect(result.direction).toBe("SHORT");
        expect(result.triggerReady).toBe(true);
    });

    it("returns DATA_NOT_READY when data is not ready", () => {
        const result = calculateSniperDecision(
            baseInput({
                dataReady: false,
            })
        );

        expect(result.state).toBe("DATA_NOT_READY");
        expect(result.triggerReady).toBe(false);
    });

    it("hard-vetoes dangerous market conditions", () => {
        const result = calculateSniperDecision(
            baseInput({
                dangerousMarket: true,
            })
        );

        expect(result.state).toBe("AVOID");
        expect(result.triggerReady).toBe(false);
    });

    it("hard-vetoes reversal cooldown", () => {
        const result = calculateSniperDecision(
            baseInput({
                reversalCooldown: true,
            })
        );

        expect(result.state).toBe("AVOID");
        expect(result.triggerReady).toBe(false);
    });

    it("hard-vetoes agreement AVOID", () => {
        const result = calculateSniperDecision(
            baseInput({
                agreementState: "AVOID",
            })
        );

        expect(result.state).toBe("AVOID");
        expect(result.triggerReady).toBe(false);
    });

    it("waits when agreement is WATCH", () => {
        const result = calculateSniperDecision(
            baseInput({
                agreementState: "WATCH",
            })
        );

        expect(result.state).toBe("WAIT");
        expect(result.triggerReady).toBe(false);
    });

    it("returns DATA_NOT_READY when agreement data is unavailable", () => {
        const result = calculateSniperDecision(
            baseInput({
                agreementState: "DATA_NOT_READY",
            })
        );

        expect(result.state).toBe("DATA_NOT_READY");
        expect(result.triggerReady).toBe(false);
    });

    it("waits when quality result is missing", () => {
        const result = calculateSniperDecision(
            baseInput({
                quality: null,
            })
        );

        expect(result.state).toBe("WAIT");
        expect(result.triggerReady).toBe(false);
    });

    it("hard-vetoes quality AVOID", () => {
        const result = calculateSniperDecision(
            baseInput({
                quality: {
                    state: "AVOID",
                    direction: "LONG",
                    score: 0,
                    triggerReady: false,
                    reason: "Quality veto",
                    factors: [],
                },
            })
        );

        expect(result.state).toBe("AVOID");
        expect(result.triggerReady).toBe(false);
    });

    it("returns DATA_NOT_READY when quality is not ready", () => {
        const result = calculateSniperDecision(
            baseInput({
                quality: {
                    state: "DATA_NOT_READY",
                    direction: "LONG",
                    score: 0,
                    triggerReady: false,
                    reason: "Data unavailable",
                    factors: [],
                },
            })
        );

        expect(result.state).toBe("DATA_NOT_READY");
        expect(result.triggerReady).toBe(false);
    });

    it("waits when quality is only WATCH", () => {
        const result = calculateSniperDecision(
            baseInput({
                quality: {
                    state: "WATCH",
                    direction: "LONG",
                    score: 72,
                    triggerReady: false,
                    reason: "Not qualified",
                    factors: [],
                },
            })
        );

        expect(result.state).toBe("WAIT");
        expect(result.triggerReady).toBe(false);
    });

    it("waits when trigger result is missing", () => {
        const result = calculateSniperDecision(
            baseInput({
                trigger: null,
            })
        );

        expect(result.state).toBe("WAIT");
        expect(result.triggerReady).toBe(false);
    });

    it("hard-vetoes trigger AVOID", () => {
        const result = calculateSniperDecision(
            baseInput({
                trigger: {
                    state: "AVOID",
                    direction: "LONG",
                    triggerReady: false,
entryLow: 995,
  entryHigh: 1005,
                    entryPrice: null,
                    stopLoss: null,
                    target1: null,
                    target2: null,

                    risk: 0,
                    reward1: 0,
                    reward2: 0,

                    riskReward1: 0,
                    riskReward2: 0,

                    triggerType: "NONE",

                    reason: "Trigger veto",
                    factors: [],
                },
            })
        );

        expect(result.state).toBe("AVOID");
        expect(result.triggerReady).toBe(false);
    });

    it("returns DATA_NOT_READY when trigger is not ready", () => {
        const result = calculateSniperDecision(
            baseInput({
                trigger: {
                    state: "DATA_NOT_READY",
                    direction: "LONG",
                    triggerReady: false,
entryLow: 995,
  entryHigh: 1005,
                    entryPrice: null,
                    stopLoss: null,
                    target1: null,
                    target2: null,

                    risk: 0,
                    reward1: 0,
                    reward2: 0,

                    riskReward1: 0,
                    riskReward2: 0,

                    triggerType: "NONE",

                    reason: "Trigger data unavailable",
                    factors: [],
                },
            })
        );

        expect(result.state).toBe("DATA_NOT_READY");
        expect(result.triggerReady).toBe(false);
    });

    it("waits when trigger is not ENTRY_READY", () => {
        const result = calculateSniperDecision(
            baseInput({
                trigger: {
                    ...baseInput().trigger!,
                    state: "WAIT",
                    triggerReady: false,
                },
            })
        );

        expect(result.state).toBe("WAIT");
        expect(result.triggerReady).toBe(false);
    });

    it("waits when triggerReady is false", () => {
        const result = calculateSniperDecision(
            baseInput({
                trigger: {
                    ...baseInput().trigger!,
                    triggerReady: false,
                },
            })
        );

        expect(result.state).toBe("WAIT");
        expect(result.triggerReady).toBe(false);
    });

    it("preserves the quality score", () => {
        const result = calculateSniperDecision(
            baseInput({
                quality: {
                    ...baseInput().quality!,
                    score: 87,
                },
            })
        );

        expect(result.score).toBe(87);
    });

    it("preserves breakout-retest trigger type", () => {
        const result = calculateSniperDecision(baseInput());

        expect(result.triggerType).toBe("BREAKOUT_RETEST");
    });

    it("preserves momentum breakout trigger type", () => {
        const result = calculateSniperDecision(
            baseInput({
                trigger: {
                    ...baseInput().trigger!,
                    triggerType: "MOMENTUM_BREAKOUT",
                },
            })
        );

        expect(result.triggerType).toBe("MOMENTUM_BREAKOUT");
    });

    it("preserves risk and reward values", () => {
        const result = calculateSniperDecision(baseInput());

        expect(result.risk).toBe(15);
        expect(result.reward1).toBe(25);
        expect(result.reward2).toBe(40);
    });

    it("preserves risk reward values", () => {
        const result = calculateSniperDecision(baseInput());

        expect(result.riskReward1).toBe(1.67);
        expect(result.riskReward2).toBe(2.67);
    });

    it("provides decision reasons", () => {
        const result = calculateSniperDecision(baseInput());

        expect(result.reason.length).toBeGreaterThan(0);
        expect(result.factors.length).toBeGreaterThan(0);
    });

    it("contains PASS factors for a ready trade", () => {
        const result = calculateSniperDecision(baseInput());

        expect(
            result.factors.some(
                (factor) =>
                    factor.key === "AGREEMENT" &&
                    factor.status === "PASS"
            )
        ).toBe(true);

        expect(
            result.factors.some(
                (factor) =>
                    factor.key === "QUALITY" &&
                    factor.status === "PASS"
            )
        ).toBe(true);

        expect(
            result.factors.some(
                (factor) =>
                    factor.key === "TRIGGER" &&
                    factor.status === "PASS"
            )
        ).toBe(true);
    });

    it("does not calculate a trade when agreement fails", () => {
        const result = calculateSniperDecision(
            baseInput({
                agreementState: "WATCH",
            })
        );

        expect(result.entryPrice).toBeNull();
        expect(result.stopLoss).toBeNull();
        expect(result.target1).toBeNull();
        expect(result.target2).toBeNull();
    });

    it("does not calculate a trade when quality fails", () => {
        const result = calculateSniperDecision(
            baseInput({
                quality: {
                    ...baseInput().quality!,
                    state: "WATCH",
                    triggerReady: false,
                },
            })
        );

        expect(result.entryPrice).toBeNull();
        expect(result.stopLoss).toBeNull();
    });

    it("does not calculate a trade when trigger fails", () => {
        const result = calculateSniperDecision(
            baseInput({
                trigger: {
                    ...baseInput().trigger!,
                    state: "WAIT",
                    triggerReady: false,
                },
            })
        );

        expect(result.entryPrice).toBeNull();
        expect(result.stopLoss).toBeNull();
    });

    it("final decision requires all three layers", () => {
        const clean = calculateSniperDecision(baseInput());

        expect(clean.state).toBe("TRADE_READY");

        const noAgreement = calculateSniperDecision(
            baseInput({
                agreementState: "WATCH",
            })
        );

        const noQuality = calculateSniperDecision(
            baseInput({
                quality: {
                    ...baseInput().quality!,
                    state: "WATCH",
                },
            })
        );

        const noTrigger = calculateSniperDecision(
            baseInput({
                trigger: {
                    ...baseInput().trigger!,
                    state: "WAIT",
                    triggerReady: false,
                },
            })
        );

        expect(noAgreement.state).toBe("WAIT");
        expect(noQuality.state).toBe("WAIT");
        expect(noTrigger.state).toBe("WAIT");
    });

    it("keeps score within 0-100", () => {
        const result = calculateSniperDecision(baseInput());

        expect(result.score).toBeGreaterThanOrEqual(0);
        expect(result.score).toBeLessThanOrEqual(100);
    });
});