import {
    calculateSniperQuality,
    type SniperQualityInput,
    type SniperQualityResult,
} from "./sniperQualityEngine";

import type {
  AgreementDirection,
} from "./sniperAgreementEngine";


export type TriggerState =
    | "ENTRY_READY"
    | "WAIT"
    | "AVOID"
    | "DATA_NOT_READY";

export type TriggerType =
    | "BREAKOUT_RETEST"
    | "MOMENTUM_BREAKOUT"
    | "VWAP_RECLAIM"
    | "VWAP_REJECTION"
    | "NONE";

export interface SniperTriggerInput {
    direction: AgreementDirection;

    quality: SniperQualityInput;

    /**
     * Current market price.
     */
    currentPrice: number | null;

    /**
     * Breakout / trigger level.
     * For LONG this is normally resistance.
     * For SHORT this is normally support.
     */
    triggerPrice: number | null;

    /**
     * Optional preferred retest zone.
     */
    retestLow?: number | null;
    retestHigh?: number | null;

    /**
     * Recent candle extension relative to ATR.
     * Example:
     * 0.5 = normal
     * 1.0 = extended
     * 1.5+ = potentially exhausted
     */
    extensionATR?: number | null;

    /**
     * ATR used to construct a practical stop.
     */
    atr?: number | null;

    /**
     * Optional explicit invalidation level.
     * If supplied, this takes priority over ATR-derived SL.
     */
    invalidationPrice?: number | null;

    /**
     * Whether price has actually confirmed the trigger.
     */
    triggerConfirmed?: boolean;

    /**
     * Whether price has retested the breakout level.
     */
    retestConfirmed?: boolean;

    /**
     * Current price is too far away from the trigger.
     */
    chaseRisk?: boolean;
}

export interface SniperTriggerResult {
    state: TriggerState;
    direction: AgreementDirection;

    triggerType: TriggerType;

    entryPrice: number | null;
    entryLow: number | null;
    entryHigh: number | null;

    stopLoss: number | null;

    target1: number | null;
    target2: number | null;

    risk: number;
    reward1: number;
    reward2: number;

    riskReward1: number;
    riskReward2: number;

    triggerReady: boolean;

    reason: string;
    factors: string[];
}

export const MIN_RR = 1.5;
const MAX_EXTENSION_ATR = 1.75;

function isFinitePositive(value: number | null | undefined): value is number {
    return (
        typeof value === "number" &&
        Number.isFinite(value) &&
        value > 0
    );
}

function roundPrice(value: number): number {
    if (!Number.isFinite(value)) {
        return value;
    }

    return Number(value.toFixed(2));
}

function directionMatches(
    direction: AgreementDirection,
    bias: string | undefined
): boolean {
    if (direction === "LONG") {
        return bias === "BULLISH";
    }

    return bias === "BEARISH";
}

function getDefaultStop(
    direction: AgreementDirection,
    entry: number,
    atr: number
): number {
    const distance = Math.max(atr * 1.2, entry * 0.0025);

    return direction === "LONG"
        ? entry - distance
        : entry + distance;
}

function getTargets(
    direction: AgreementDirection,
    entry: number,
    stop: number
): { target1: number; target2: number } {
    const risk = Math.abs(entry - stop);

    if (direction === "LONG") {
        return {
            target1: entry + risk * 1.5,
            target2: entry + risk * 2.5,
        };
    }

    return {
        target1: entry - risk * 1.5,
        target2: entry - risk * 2.5,
    };
}

function getTriggerType(
    input: SniperTriggerInput
): TriggerType {
    if (
        input.quality.breakoutRetestConfirmed &&
        directionMatches(
            input.direction,
            input.quality.breakoutRetest
        )
    ) {
        return "BREAKOUT_RETEST";
    }

    if (
        input.triggerConfirmed &&
        directionMatches(
            input.direction,
            input.quality.momentum5m
        )
    ) {
        return "MOMENTUM_BREAKOUT";
    }

    if (
        input.triggerConfirmed &&
        directionMatches(
            input.direction,
            input.quality.atmVwapBias
        )
    ) {
        return input.direction === "LONG"
            ? "VWAP_RECLAIM"
            : "VWAP_REJECTION";
    }

    return "NONE";
}

function getEntryZone(
    input: SniperTriggerInput,
    triggerPrice: number
): {
    low: number;
    high: number;
    entry: number;
} {
    if (
        isFinitePositive(input.retestLow) &&
        isFinitePositive(input.retestHigh)
    ) {
        const low = Math.min(
            input.retestLow,
            input.retestHigh
        );

        const high = Math.max(
            input.retestLow,
            input.retestHigh
        );

        return {
            low,
            high,
            entry: Math.min(
                Math.max(input.currentPrice ?? triggerPrice, low),
                high
            ),
        };
    }

    const buffer = Math.max(
        triggerPrice * 0.001,
        (input.atr ?? triggerPrice * 0.005) * 0.15
    );

    return {
        low: triggerPrice - buffer,
        high: triggerPrice + buffer,
        entry: triggerPrice,
    };
}

export function calculateSniperTrigger(
    input: SniperTriggerInput
): SniperTriggerResult {
    const baseResult = {
        direction: input.direction,
        triggerType: "NONE" as TriggerType,
        entryPrice: null,
        entryLow: null,
        entryHigh: null,
        stopLoss: null,
        target1: null,
        target2: null,
        risk: 0,
        reward1: 0,
        reward2: 0,
        riskReward1: 0,
        riskReward2: 0,
        triggerReady: false,
        factors: [] as string[],
    };

    if (!input.quality.dataReady) {
        return {
            ...baseResult,
            state: "DATA_NOT_READY",
            reason: "Live market data is not ready.",
        };
    }

    if (
        input.quality.agreementState === "AVOID" ||
        input.quality.dangerousMarket ||
        input.quality.reversalCooldown
    ) {
        return {
            ...baseResult,
            state: "AVOID",
            reason: "Upstream quality engine has vetoed the setup.",
        };
    }

    if (input.quality.agreementState !== "SNIPER_ARMED") {
        return {
            ...baseResult,
            state: "WAIT",
            reason: "Sniper agreement is not armed.",
        };
    }

    const qualityResult: SniperQualityResult =
        calculateSniperQuality(input.quality);

    if (qualityResult.state !== "QUALIFIED") {
        return {
            ...baseResult,
            state:
                qualityResult.state === "AVOID"
                    ? "AVOID"
                    : qualityResult.state === "DATA_NOT_READY"
                        ? "DATA_NOT_READY"
                        : "WAIT",
            reason: `Sniper quality is ${qualityResult.state}.`,
        };
    }

    if (!isFinitePositive(input.currentPrice)) {
        return {
            ...baseResult,
            state: "DATA_NOT_READY",
            reason: "Current price is unavailable.",
        };
    }

    if (!isFinitePositive(input.triggerPrice)) {
        return {
            ...baseResult,
            state: "WAIT",
            reason: "No valid trigger price is available.",
        };
    }

    if (
        input.extensionATR !== null &&
        input.extensionATR !== undefined &&
        input.extensionATR > MAX_EXTENSION_ATR
    ) {
        return {
            ...baseResult,
            state: "WAIT",
            reason:
                "Price is extended from the trigger; avoid chasing the move.",
        };
    }

    if (input.chaseRisk === true) {
        return {
            ...baseResult,
            state: "WAIT",
            reason:
                "Entry is too far from the trigger; wait for a better retest.",
        };
    }

    if (
        !directionMatches(
            input.direction,
            input.quality.structure15m
        )
    ) {
        return {
            ...baseResult,
            state: "WAIT",
            reason: "15M structure does not confirm direction.",
        };
    }

    if (
        !directionMatches(
            input.direction,
            input.quality.momentum5m
        )
    ) {
        return {
            ...baseResult,
            state: "WAIT",
            reason: "5M momentum does not confirm direction.",
        };
    }

    if (!input.quality.oiPriceConfirmed) {
        return {
            ...baseResult,
            state: "WAIT",
            reason: "Directional OI/price confirmation is missing.",
        };
    }

    if (
        !input.quality.atmVwapConfirmed ||
        !directionMatches(
            input.direction,
            input.quality.atmVwapBias
        )
    ) {
        return {
            ...baseResult,
            state: "WAIT",
            reason: "ATM VWAP does not confirm the trade direction.",
        };
    }

    const triggerType = getTriggerType(input);

    if (triggerType === "NONE") {
        return {
            ...baseResult,
            state: "WAIT",
            reason:
                "No confirmed breakout, retest, momentum or VWAP trigger.",
        };
    }

    const zone = getEntryZone(
        input,
        input.triggerPrice
    );

    let stopLoss: number;

    if (isFinitePositive(input.invalidationPrice)) {
        stopLoss = input.invalidationPrice;
    } else if (isFinitePositive(input.atr)) {
        stopLoss = getDefaultStop(
            input.direction,
            zone.entry,
            input.atr
        );
    } else {
        return {
            ...baseResult,
            state: "WAIT",
            triggerType,
            entryPrice: roundPrice(zone.entry),
            entryLow: roundPrice(zone.low),
            entryHigh: roundPrice(zone.high),
            reason:
                "ATR or explicit invalidation is required to calculate a safe stop.",
        };
    }

    if (
        input.direction === "LONG" &&
        stopLoss >= zone.entry
    ) {
        return {
            ...baseResult,
            state: "WAIT",
            triggerType,
            entryPrice: roundPrice(zone.entry),
            entryLow: roundPrice(zone.low),
            entryHigh: roundPrice(zone.high),
            reason: "LONG invalidation must remain below entry.",
        };
    }

    if (
        input.direction === "SHORT" &&
        stopLoss <= zone.entry
    ) {
        return {
            ...baseResult,
            state: "WAIT",
            triggerType,
            entryPrice: roundPrice(zone.entry),
            entryLow: roundPrice(zone.low),
            entryHigh: roundPrice(zone.high),
            reason: "SHORT invalidation must remain above entry.",
        };
    }

    const { target1, target2 } = getTargets(
        input.direction,
        zone.entry,
        stopLoss
    );

    const risk = Math.abs(
        zone.entry - stopLoss
    );

    const reward1 = Math.abs(
        target1 - zone.entry
    );

    const reward2 = Math.abs(
        target2 - zone.entry
    );

    const riskReward1 =
        risk > 0 ? reward1 / risk : 0;

    const riskReward2 =
        risk > 0 ? reward2 / risk : 0;

    baseResult.factors.push(
        "Sniper agreement is armed."
    );

    baseResult.factors.push(
        `Sniper quality qualified with score ${qualityResult.score}.`
    );

    baseResult.factors.push(
        "15M structure and 5M momentum confirm direction."
    );

    baseResult.factors.push(
        "Directional OI/price confirmation is present."
    );

    baseResult.factors.push(
        "ATM VWAP confirms direction."
    );

    if (triggerType === "BREAKOUT_RETEST") {
        baseResult.factors.push(
            "Breakout-retest confirmation is preferred."
        );
    }

    if (riskReward1 + 1e-9 < MIN_RR) {
        return {
            ...baseResult,
            state: "WAIT",
            triggerType,
            entryPrice: roundPrice(zone.entry),
            entryLow: roundPrice(zone.low),
            entryHigh: roundPrice(zone.high),
            stopLoss: roundPrice(stopLoss),
            target1: roundPrice(target1),
            target2: roundPrice(target2),
            risk: roundPrice(risk),
            reward1: roundPrice(reward1),
            reward2: roundPrice(reward2),
            riskReward1: Number(riskReward1.toFixed(2)),
            riskReward2: Number(riskReward2.toFixed(2)),
            reason:
                "Risk/reward is below the minimum acceptable threshold.",
        };
    }

    if (
        triggerType === "BREAKOUT_RETEST"
            ? input.retestConfirmed !== true
            : input.triggerConfirmed !== true &&
              input.retestConfirmed !== true
    ) {
        return {
            ...baseResult,
            state: "WAIT",
            triggerType,
            entryPrice: roundPrice(zone.entry),
            entryLow: roundPrice(zone.low),
            entryHigh: roundPrice(zone.high),
            stopLoss: roundPrice(stopLoss),
            target1: roundPrice(target1),
            target2: roundPrice(target2),
            risk: roundPrice(risk),
            reward1: roundPrice(reward1),
            reward2: roundPrice(reward2),
            riskReward1: Number(riskReward1.toFixed(2)),
            riskReward2: Number(riskReward2.toFixed(2)),
            reason:
                "Setup is qualified, but price has not confirmed the entry trigger.",
        };
    }

    return {
        ...baseResult,
        state: "ENTRY_READY",
        triggerType,
        entryPrice: roundPrice(zone.entry),
        entryLow: roundPrice(zone.low),
        entryHigh: roundPrice(zone.high),
        stopLoss: roundPrice(stopLoss),
        target1: roundPrice(target1),
        target2: roundPrice(target2),
        risk: roundPrice(risk),
        reward1: roundPrice(reward1),
        reward2: roundPrice(reward2),
        riskReward1: Number(riskReward1.toFixed(2)),
        riskReward2: Number(riskReward2.toFixed(2)),
        triggerReady: true,
        reason:
            "High-quality setup has a confirmed trigger, defined invalidation and acceptable risk/reward.",
    };
}