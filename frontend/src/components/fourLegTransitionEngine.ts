import type {
  OiRow,
  OiSignal,
} from "../types";

export type TransitionDirection =
  | "BULLISH"
  | "BEARISH"
  | "NEUTRAL";

export type TransitionState =
  | "BULLISH"
  | "BEARISH"
  | "BULLISH_ACTIVATION"
  | "BEARISH_ACTIVATION"
  | "CONFLICTING"
  | "NO_CHANGE"
  | "INSUFFICIENT";

export type TransitionStrength =
  | "NONE"
  | "EARLY"
  | "DEVELOPING"
  | "STRONG"
  | "FOUR_LEG_SYNCHRONIZED";

export type FourLegTransition = {
  strike: number;
  optionType: "CE" | "PE";

  oneMinPrevious: OiSignal | null;
  oneMinCurrent: OiSignal;

  fiveMinPrevious: OiSignal | null;
  fiveMinCurrent: OiSignal;

  oneMinSignalChanged: boolean;
  fiveMinSignalChanged: boolean;

  oneMinDirectionPrevious: TransitionDirection;
  oneMinDirectionCurrent: TransitionDirection;

  fiveMinDirectionPrevious: TransitionDirection;
  fiveMinDirectionCurrent: TransitionDirection;

  oneMinDirectionChanged: boolean;
  fiveMinDirectionChanged: boolean;

  oneMinTransition: TransitionDirection;
  fiveMinTransition: TransitionDirection;
};

export type FourLegTransitionResult = {
  atmStrike: number;
  lowerStrike: number;

  requiredLegs: 4;
  availableLegs: number;

  oneMinTransitions: number;
  fiveMinTransitions: number;

  bullishTransitions: number;
  bearishTransitions: number;

  oneMinBullishTransitions: number;
  oneMinBearishTransitions: number;

  fiveMinBullishTransitions: number;
  fiveMinBearishTransitions: number;

  oneMinBullishActivations: number;
  oneMinBearishActivations: number;

  fiveMinBullishActivations: number;
  fiveMinBearishActivations: number;

  transitionState: TransitionState;
  strength: TransitionStrength;

  baselineReady: boolean;

  legs: FourLegTransition[];

  reason: string;
};

/*
============================================================
SIGNAL → NIFTY DIRECTION
============================================================

CE:
LONG_BUILDUP      = Bullish
SHORT_COVERING    = Bullish
SHORT_BUILDUP     = Bearish
LONG_UNWINDING    = Bearish

PE:
LONG_BUILDUP      = Bearish
SHORT_COVERING    = Bearish
SHORT_BUILDUP     = Bullish
LONG_UNWINDING    = Bullish
============================================================
*/

function signalToDirection(
  optionType: "CE" | "PE",
  signal: OiSignal | null
): TransitionDirection {
  if (
    signal === null ||
    signal === "NEUTRAL" ||
    signal === "PENDING" ||
    signal === "NONE"
  ) {
    return "NEUTRAL";
  }

  const bullishOptionSignal =
    signal === "LONG_BUILDUP" ||
    signal === "SHORT_COVERING";

  const bearishOptionSignal =
    signal === "SHORT_BUILDUP" ||
    signal === "LONG_UNWINDING";

  if (optionType === "CE") {
    if (bullishOptionSignal) {
      return "BULLISH";
    }

    if (bearishOptionSignal) {
      return "BEARISH";
    }
  }

  if (optionType === "PE") {
    if (bearishOptionSignal) {
      return "BULLISH";
    }

    if (bullishOptionSignal) {
      return "BEARISH";
    }
  }

  return "NEUTRAL";
}

/*
============================================================
DIRECTIONAL TRANSITION
============================================================
*/

function getTransitionDirection(
  previous: TransitionDirection,
  current: TransitionDirection
): TransitionDirection {
  if (
  previous === current ||
  current === "NEUTRAL"
) {
  return "NEUTRAL";
}

  if (
    previous === "BEARISH" &&
    current === "BULLISH"
  ) {
    return "BULLISH";
  }

  if (
    previous === "BULLISH" &&
    current === "BEARISH"
  ) {
    return "BEARISH";
  }

  return "NEUTRAL";
}

/*
============================================================
CORE FOUR LEGS
============================================================

ATM - 100:
CE
PE

ATM:
CE
PE
============================================================
*/

function getCompanionStrike(
  atmStrike: number,
  targetBias: "BULLISH" | "BEARISH" | "NEUTRAL" = "NEUTRAL"
): number {
  return targetBias === "BEARISH" ? atmStrike + 100 : atmStrike - 100;
}

function getCoreLegs(
  rows: OiRow[],
  atmStrike: number,
  targetBias: "BULLISH" | "BEARISH" | "NEUTRAL" = "NEUTRAL"
): OiRow[] {
  const companionStrike = getCompanionStrike(atmStrike, targetBias);

  const targets = [
    {
      strike: companionStrike,
      optionType: "CE" as const,
    },
    {
      strike: companionStrike,
      optionType: "PE" as const,
    },
    {
      strike: atmStrike,
      optionType: "CE" as const,
    },
    {
      strike: atmStrike,
      optionType: "PE" as const,
    },
  ];

  return targets
    .map((target) =>
      rows.find(
        (row) =>
          row.strike === target.strike &&
          row.optionType === target.optionType
      )
    )
    .filter(
      (row): row is OiRow =>
        row !== undefined
    );
}

/*
============================================================
PREVIOUS ROW LOOKUP
============================================================
*/

function findPreviousRow(
  previousRows: OiRow[],
  currentRow: OiRow
): OiRow | undefined {
  return previousRows.find(
    (row) =>
      row.strike === currentRow.strike &&
      row.optionType === currentRow.optionType
  );
}

/*
============================================================
MAIN TRANSITION ENGINE
============================================================
*/

export function calculateFourLegTransition(
  rows: OiRow[],
  previousRows: OiRow[],
  atmStrike: number,
  targetBias: "BULLISH" | "BEARISH" | "NEUTRAL" = "NEUTRAL"
): FourLegTransitionResult {
  const lowerStrike = getCompanionStrike(atmStrike, targetBias);

  const currentLegs = getCoreLegs(
    rows,
    atmStrike,
    targetBias
  );

  /*
  ----------------------------------------------------------
  NO BASELINE
  ----------------------------------------------------------
  First snapshot cannot be classified as a transition.
  ----------------------------------------------------------
  */

  if (
    previousRows.length === 0 ||
    currentLegs.length === 0
  ) {
    return {
      atmStrike,
      lowerStrike,

      requiredLegs: 4,
      availableLegs: currentLegs.length,

      oneMinTransitions: 0,
      fiveMinTransitions: 0,

      bullishTransitions: 0,
      bearishTransitions: 0,

      oneMinBullishTransitions: 0,
      oneMinBearishTransitions: 0,

      fiveMinBullishTransitions: 0,
      fiveMinBearishTransitions: 0,

      oneMinBullishActivations: 0,
      oneMinBearishActivations: 0,

      fiveMinBullishActivations: 0,
      fiveMinBearishActivations: 0,
      
      transitionState: "INSUFFICIENT",
      strength: "NONE",

      baselineReady: false,

      legs: [],

      reason:
        "WAIT — Previous four-leg snapshot is not available yet.",
    };
  }

  const transitions: FourLegTransition[] = [];

  let oneMinTransitions = 0;
  let fiveMinTransitions = 0;

  let bullishTransitions = 0;
  let bearishTransitions = 0;

  let oneMinBullishTransitions = 0;
  let oneMinBearishTransitions = 0;

  let fiveMinBullishTransitions = 0;
  let fiveMinBearishTransitions = 0;

  let oneMinBullishActivations = 0;
  let oneMinBearishActivations = 0;

  let fiveMinBullishActivations = 0;
  let fiveMinBearishActivations = 0;

  /*
  ----------------------------------------------------------
  PROCESS EACH CORE LEG
  ----------------------------------------------------------
  */

  for (const currentRow of currentLegs) {
    const previousRow = findPreviousRow(
      previousRows,
      currentRow
    );

    if (!previousRow) {
      continue;
    }

    const previousOneMin =
      previousRow.oneMin.signal;

    const currentOneMin =
      currentRow.oneMin.signal;

    const previousFiveMin =
      previousRow.fiveMin.signal;

    const currentFiveMin =
      currentRow.fiveMin.signal;

    const previousOneMinDirection =
      signalToDirection(
        currentRow.optionType,
        previousOneMin
      );

    const currentOneMinDirection =
      signalToDirection(
        currentRow.optionType,
        currentOneMin
      );

    const previousFiveMinDirection =
      signalToDirection(
        currentRow.optionType,
        previousFiveMin
      );

    const currentFiveMinDirection =
      signalToDirection(
        currentRow.optionType,
        currentFiveMin
      );

    const oneMinSignalChanged =
      previousOneMin !== currentOneMin;

    const fiveMinSignalChanged =
      previousFiveMin !== currentFiveMin;

    const oneMinDirectionChanged =
      previousOneMinDirection !==
      currentOneMinDirection &&
      previousOneMinDirection !== "NEUTRAL" &&
      currentOneMinDirection !== "NEUTRAL";

    const fiveMinDirectionChanged =
      previousFiveMinDirection !==
      currentFiveMinDirection &&
      previousFiveMinDirection !== "NEUTRAL" &&
      currentFiveMinDirection !== "NEUTRAL";

    const oneMinTransition =
      getTransitionDirection(
        previousOneMinDirection,
        currentOneMinDirection
      );

    const fiveMinTransition =
      getTransitionDirection(
        previousFiveMinDirection,
        currentFiveMinDirection
      );

        // ----------------------------------------------------------
    // DIRECTIONAL ACTIVATION
    //
    // NEUTRAL → BULLISH / BEARISH is an ACTIVATION.
    // It is not treated as a reversal.
    // ----------------------------------------------------------

    const oneMinBullishActivation =
      previousOneMinDirection === "NEUTRAL" &&
      currentOneMinDirection === "BULLISH";

    const oneMinBearishActivation =
      previousOneMinDirection === "NEUTRAL" &&
      currentOneMinDirection === "BEARISH";

    const fiveMinBullishActivation =
      previousFiveMinDirection === "NEUTRAL" &&
      currentFiveMinDirection === "BULLISH";

    const fiveMinBearishActivation =
      previousFiveMinDirection === "NEUTRAL" &&
      currentFiveMinDirection === "BEARISH";

    if (oneMinBullishActivation) {
      oneMinBullishActivations++;
    }

    if (oneMinBearishActivation) {
      oneMinBearishActivations++;
    }

    if (fiveMinBullishActivation) {
      fiveMinBullishActivations++;
    }

    if (fiveMinBearishActivation) {
      fiveMinBearishActivations++;
    }
      if (oneMinDirectionChanged) {
      oneMinTransitions++;

      if (
        oneMinTransition === "BULLISH"
      ) {
        oneMinBullishTransitions++;
        bullishTransitions++;
      }

      if (
        oneMinTransition === "BEARISH"
      ) {
        oneMinBearishTransitions++;
        bearishTransitions++;
      }
    }

    if (fiveMinDirectionChanged) {
      fiveMinTransitions++;

      if (
        fiveMinTransition === "BULLISH"
      ) {
        fiveMinBullishTransitions++;
        bullishTransitions++;
      }

      if (
        fiveMinTransition === "BEARISH"
      ) {
        fiveMinBearishTransitions++;
        bearishTransitions++;
      }
    }

    transitions.push({
      strike: currentRow.strike,
      optionType: currentRow.optionType,

      oneMinPrevious: previousOneMin,
      oneMinCurrent: currentOneMin,

      fiveMinPrevious: previousFiveMin,
      fiveMinCurrent: currentFiveMin,

      oneMinSignalChanged,
      fiveMinSignalChanged,

      oneMinDirectionPrevious:
        previousOneMinDirection,

      oneMinDirectionCurrent:
        currentOneMinDirection,

      fiveMinDirectionPrevious:
        previousFiveMinDirection,

      fiveMinDirectionCurrent:
        currentFiveMinDirection,

      oneMinDirectionChanged,
      fiveMinDirectionChanged,

      oneMinTransition,
      fiveMinTransition,
    });
  }

  /*
  ==========================================================
  TRANSITION STATE
  ==========================================================
  */

  let transitionState: TransitionState =
  "NO_CHANGE";

const totalBullishActivations =
  oneMinBullishActivations +
  fiveMinBullishActivations;

const totalBearishActivations =
  oneMinBearishActivations +
  fiveMinBearishActivations;

if (
  bullishTransitions > 0 &&
  bearishTransitions === 0
) {
  transitionState = "BULLISH";
} else if (
  bearishTransitions > 0 &&
  bullishTransitions === 0
) {
  transitionState = "BEARISH";
} else if (
  bullishTransitions > 0 &&
  bearishTransitions > 0
) {
  transitionState = "CONFLICTING";
} else if (
  totalBullishActivations > 0 &&
  totalBearishActivations === 0
) {
  transitionState = "BULLISH_ACTIVATION";
} else if (
  totalBearishActivations > 0 &&
  totalBullishActivations === 0
) {
  transitionState = "BEARISH_ACTIVATION";
}

  /*
  ==========================================================
  TRANSITION STRENGTH
  ==========================================================
  */

  const totalDirectionalTransitions =
    oneMinTransitions +
    fiveMinTransitions;

  let activationCount = 0;

  if (
    transitionState === "BULLISH_ACTIVATION"
  ) {
    activationCount =
      Math.max(
        oneMinBullishActivations,
        fiveMinBullishActivations
      );
  }

  if (
    transitionState === "BEARISH_ACTIVATION"
  ) {
    activationCount =
      Math.max(
        oneMinBearishActivations,
        fiveMinBearishActivations
    );
  }

  let strength: TransitionStrength =
    "NONE";

  if (
    totalDirectionalTransitions === 1
  ) {
    strength = "EARLY";
  } else if (
    totalDirectionalTransitions === 2
  ) {
    strength = "DEVELOPING";
  } else if (
    totalDirectionalTransitions === 3
  ) {
    strength = "STRONG";
  } else if (
    totalDirectionalTransitions >= 4
  ) {
    strength = "FOUR_LEG_SYNCHRONIZED";
  }
  if (
  transitionState === "BULLISH_ACTIVATION" ||
  transitionState === "BEARISH_ACTIVATION"
) {
  if (activationCount === 1) {
    strength = "EARLY";
  } else if (activationCount === 2) {
    strength = "DEVELOPING";
  } else if (activationCount === 3) {
    strength = "STRONG";
  } else if (activationCount >= 4) {
    strength = "FOUR_LEG_SYNCHRONIZED";
  }
}


  /*
  ==========================================================
  FINAL REASON
  ==========================================================
  */

  let reason =
    "NO CHANGE — Core four-leg directional structure is stable.";

  if (
    transitionState === "BULLISH"
  ) {
    reason =
      `BULLISH TRANSITION — ${bullishTransitions} directional transition(s) detected.`;
  }

  if (
    transitionState === "BEARISH"
  ) {
    reason =
      `BEARISH TRANSITION — ${bearishTransitions} directional transition(s) detected.`;
  }

  if (
    transitionState === "CONFLICTING"
  ) {
    reason =
      `CONFLICTING — ${bullishTransitions} bullish vs ${bearishTransitions} bearish transition(s).`;
  }

  if (
    transitionState === "BULLISH_ACTIVATION"
  ) {
    reason =
      `BULLISH ACTIVATION — ${totalBullishActivations} neutral-to-bullish activation(s) detected.`;
  }

  if (
    transitionState === "BEARISH_ACTIVATION"
  ) {
    reason =
      `BEARISH ACTIVATION — ${totalBearishActivations} neutral-to-bearish activation(s) detected.`;
  }

  return {
    atmStrike,
    lowerStrike,

    requiredLegs: 4,
    availableLegs: currentLegs.length,

    oneMinTransitions,
    fiveMinTransitions,

    bullishTransitions,
    bearishTransitions,

    oneMinBullishTransitions,
    oneMinBearishTransitions,

    fiveMinBullishTransitions,
    fiveMinBearishTransitions,

    oneMinBullishActivations,
    oneMinBearishActivations,

    fiveMinBullishActivations,
    fiveMinBearishActivations,

    transitionState,
    strength,

    baselineReady: true,

    legs: transitions,

    reason,
  };
}