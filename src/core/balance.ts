/**
 * Every tuning constant for the simulation, transcribed verbatim from the
 * design spec (see task-F5-brief.md for the source table). Data only — no
 * logic, no derived values, no Math calls at module scope other than the
 * one-time deep-freeze below.
 */

function deepFreeze<T>(value: T): T {
  if (value !== null && (typeof value === 'object' || typeof value === 'function')) {
    for (const key of Object.getOwnPropertyNames(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

const patternsInference: readonly number[] = [
  0.55, 0.587, 0.623, 0.658, 0.692, 0.725, 0.756, 0.784, 0.81, 0.833,
  0.853, 0.87, 0.883, 0.892, 0.898, 0.9, 0.898, 0.892, 0.883, 0.87,
  0.853, 0.833, 0.81, 0.784, 0.756, 0.725, 0.692, 0.658, 0.623, 0.587,
  0.55, 0.513, 0.477, 0.442, 0.408, 0.375, 0.344, 0.316, 0.29, 0.267,
  0.247, 0.23, 0.217, 0.208, 0.202, 0.2, 0.202, 0.208, 0.217, 0.23,
  0.247, 0.267, 0.29, 0.316, 0.344, 0.375, 0.408, 0.442, 0.477, 0.513,
];

const patternsBatch: readonly number[] = [
  1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0,
  0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25,
  1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0,
  0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.25,
];

const BALANCE_UNFROZEN = {
  startingCashCents: 4_500_000,
  powerRateCentsPerMWh: 8_000,

  tiers: {
    AC1: {
      costCents: 800_000,
      computeSlots: 4,
      idleDrawMW: 0.2,
      maxDrawMW: 1.0,
      heatRatio: 1.0,
      repairCostCents: 80_000,
      cpuClass: true,
    },
    G1: {
      costCents: 2_100_000,
      computeSlots: 4,
      idleDrawMW: 0.4,
      maxDrawMW: 2.5,
      heatRatio: 1.0,
      repairCostCents: 210_000,
      cpuClass: false,
    },
    G2: {
      costCents: 9_000_000,
      computeSlots: 6,
      idleDrawMW: 0.5,
      maxDrawMW: 4.0,
      heatRatio: 1.0,
      repairCostCents: 900_000,
      cpuClass: false,
    },
    L1: {
      costCents: 22_000_000,
      computeSlots: 8,
      idleDrawMW: 0.6,
      maxDrawMW: 6.0,
      heatRatio: 0.6,
      repairCostCents: 2_200_000,
      cpuClass: false,
    },
  },

  marginMultiplier: {
    cpuClassAtAC1: 1.8,
    G1: 2.0,
    G2: 2.2,
    L1: 2.4,
  },

  trainingPremium: 0.125,

  anchorBonus: {
    3: 0.6,
    4: 1.0,
    5: 1.4,
  },
  anchorStandardVariantDelta: -0.2,

  reputation: {
    pointsPerActiveRackCleanDay: 1,
    starThresholds: {
      3: 55,
      4: 130,
      5: 190,
    },
  },

  site1: {
    floorPositions: 10,
    rowBreakerMW: 13,
    rowBreakerUpgradeCents: 1_000_000,
    l1RowBreakerUpgradeCents: 1_500_000,
    coolingUnitCents: 1_200_000,
    stockFeedMW: 30,
    feedUpgrade1: { addMW: 10, costCents: 2_500_000 },
    feedUpgrade2: { addMW: 10, costCents: 3_500_000 },
    // Design §3.3/§3.4(b): each room has its own facility (cooling
    // equipment) power pool, separate from IT row breakers — review round
    // 1 fix. Tunable; flagged for I6 balance pass.
    roomFacilityFeedMW: 6,
  },

  rowSlots: 5,
  rowFitOutCents: 400_000,
  roomLeasePerDayCents: 15_000,
  roomPurchaseCents: 2_700_000,
  roomBuildCents: 1_600_000,

  verdigrisTierCents: {
    ev2: 600_000,
    signals: 1_800_000,
    orchestration: 4_500_000,
  },

  trialEv2DurationTicks: 1800,

  hireCents: 200_000,
  technicianSalaryPerDayCents: 40_000,

  siteBuildCents: 15_000_000,
  fiberLinkCents: 2_500_000,

  surge: {
    multiplier: 1.15,
    durationTicks: 5,
  },

  brownoutDurationTicks: 60,

  warnLeadTicks: {
    min: 300,
    max: 900,
  },

  founderOfflineEffectiveness: 0.5,

  bookValue: {
    currentGen: 0.5,
    superseded: 0.25,
  },

  retention: {
    workOrdersPerSite: 200,
    eventsPerAsset: 50,
    incidents: 500,
    contracts: 100,
  },

  envelopes: {
    floorCents: 100_000,
    repairsFloorCents: 300_000,
  },

  abandonment: {
    negativeCashSeconds: 86_400,
    starterRoomExemptDays: 21,
  },

  crewScalingFloor: 0.25,
  roomBuildBaselineTicks: 14_400,
  siteBuildBaselineTicks: 86_400,

  // Base labor-hours per work-order kind; duration = hours / crew rate / tool multipliers (§4).
  laborHours: {
    repair: 2,
    maintenance: 1,
    install: 1.5,
    move: 1,
    electricalFitOut: 3,
    coolingInstall: 2,
    fiberPull: 4,
    construction: 0,
  },

  hazard: {
    base: 1.2e-6,
    loadExponent: 1.5,
    conditionKnee: 60,
    conditionMaxMult: 8,
    overTempMult: 3,
  },

  patterns: {
    inference: patternsInference,
    batch: patternsBatch,
  },

  contractJitter: 0.05,

  board: {
    refreshTicks: 1800,
    offerTtlTicks: {
      min: 7200,
      max: 43_200,
    },
    guaranteedFillableOfferTicks: 10_800,
    anchorOfferLagDays: 3,
  },

  sla: {
    standardUptimePct: 99.0,
    anchorPremiumUptimePct: 99.9,
    trailingWindowTicks: 604_800,
    breachRevenuePenaltyPct: 25,
    repLossCapPerEvent: 10,
  },

  autosaveIntervalSeconds: 30,

  catchup: {
    fineResolutionSeconds: 3600,
    perfBudgetMsFor72h: 2000,
  },
} as const;

export const BALANCE = deepFreeze(BALANCE_UNFROZEN);
export type Balance = typeof BALANCE;
