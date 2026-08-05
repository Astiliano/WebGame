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

// Beta B0.2 §3.4: 60-step sawtooth, i => 0.25 + 0.75 * ((i % 20) / 19), 3dp —
// three repeated 20-step ramps, each bursting to 1.0 on its final step.
const patternsTraining: readonly number[] = [
  0.25, 0.289, 0.329, 0.368, 0.408, 0.447, 0.487, 0.526, 0.566, 0.605,
  0.645, 0.684, 0.724, 0.763, 0.803, 0.842, 0.882, 0.921, 0.961, 1.0,
  0.25, 0.289, 0.329, 0.368, 0.408, 0.447, 0.487, 0.526, 0.566, 0.605,
  0.645, 0.684, 0.724, 0.763, 0.803, 0.842, 0.882, 0.921, 0.961, 1.0,
  0.25, 0.289, 0.329, 0.368, 0.408, 0.447, 0.487, 0.526, 0.566, 0.605,
  0.645, 0.684, 0.724, 0.763, 0.803, 0.842, 0.882, 0.921, 0.961, 1.0,
];

// Beta B0.2 §3.4: 60-step near-flat, i => 0.7 + 0.05 * sin(2π·i/60), 3dp —
// steady CPU research load, oscillating within [0.65, 0.75].
const patternsResearchCpu: readonly number[] = [
  0.7, 0.705, 0.71, 0.715, 0.72, 0.725, 0.729, 0.733, 0.737, 0.74,
  0.743, 0.746, 0.748, 0.749, 0.75, 0.75, 0.75, 0.749, 0.748, 0.746,
  0.743, 0.74, 0.737, 0.733, 0.729, 0.725, 0.72, 0.715, 0.71, 0.705,
  0.7, 0.695, 0.69, 0.685, 0.68, 0.675, 0.671, 0.667, 0.663, 0.66,
  0.657, 0.654, 0.652, 0.651, 0.65, 0.65, 0.65, 0.651, 0.652, 0.654,
  0.657, 0.66, 0.663, 0.667, 0.671, 0.675, 0.68, 0.685, 0.69, 0.695,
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
    // Beta B0.2 §3.5.1: sized so 5×G2 = 20MW / 5×L1 = 30MW fit exactly.
    g2RowBreakerMW: 20,
    l1RowBreakerMW: 30,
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
  // Beta B0.2 §4.5: duration = baseline ÷ min(crew^exponent × toolMult × pmBonus, 1/crewScalingFloor).
  crewScalingExponent: 0.6,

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
    training: patternsTraining,
    researchCpu: patternsResearchCpu,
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
    // Beta final-review item 6 (beta-final-review.md §C, "teal wall"): with
    // no cap, TTL-only removal (7200-43200 hashed / 10800 guaranteed) plus an
    // unconditional refresh every refreshTicks converges to a genuine
    // ~28-34 live non-anchor offers/site steady state by hour 15 (Little's
    // Law) — visual clutter/decision paralysis, no functional break. 8 is
    // roughly 2.5 refresh-cycles' worth: comfortably above the 3-per-refresh
    // floor (2 hashed + 1 guaranteed) so early game and existing board-refresh
    // assertions are unaffected, comfortably below the ~30-offer passive
    // steady state. Gates ONLY refreshBoardForSite's hashed-offer generation
    // (guaranteedFillableOffer stays unconditional, the legality backstop) —
    // see that function's own comment for the exact mechanism.
    maxLiveNonAnchorOffersPerSite: 8,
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

  // --- Beta B0.2 additions (task-B0.2-brief.md's balance-constants table) ---

  // §3.4 time-of-day power-rate multiplier; baseline 1.0 outside both windows.
  tod: {
    peakMultiplier: 1.35,
    peakStartHour: 14,
    peakEndHour: 20,
    offPeakMultiplier: 0.8,
    offPeakStartHour: 0,
    offPeakEndHour: 6,
  },

  // §3.4 demand-response events: ~2/week/site, hashed-scheduled.
  dr: {
    meanIntervalTicks: 302_400,
    minLeadTicks: 3600,
    durationTicks: { min: 1800, max: 7200 },
    curtailFraction: 0.5,
    paymentCentsPerMWhAvoided: 12_000,
  },

  // §4.4: 1 part per repair; freight leg = 10% of order value; freight time
  // = 4h reusing the §3.3 freight model.
  parts: {
    unitCostCents: 40_000,
    freightTicks: 14_400,
    orderBatch: 5,
    defaultRestockThreshold: 2,
    freightFeeFraction: 0.1,
  },

  // §4.1: "expensive, slower, always available".
  contractor: {
    costMultiplier: 2.0,
    speedMultiplier: 0.6,
  },

  // task-B3.3-brief.md: deterministic auto-escalation threshold — a job
  // sitting unclaimed this long (game ticks, not wall time) with its own
  // envelope category's auto-escalate toggle enabled converts to a
  // contractor automatically (workforce.tick, depth-1). Not part of B0.2's
  // balance table (that table predates this task's threshold requirement),
  // added here per this task's own carve-out (global-constraints.md).
  contractorAutoEscalateAfterTicks: 7200,

  // §4.1 tool catalog.
  tools: {
    serverLift: { costCents: 350_000, multiplier: 1.25, appliesTo: ['install', 'move'] },
    palletJack: { costCents: 150_000, multiplier: 1.15, appliesTo: ['move'] },
    diagnosticKit: { costCents: 250_000, multiplier: 1.25, appliesTo: ['repair', 'maintenance'] },
    electricalToolset: { costCents: 300_000, multiplier: 1.3, appliesTo: ['electricalFitOut'] },
  },

  // §4.1: rateByLevel relocates today's SKILL_RATE module constant from
  // workforce.ts (B3.2).
  skills: {
    jobsPerLevel: 12,
    rateByLevel: { 1: 1.0, 2: 1.25, 3: 1.5 },
  },

  // §4.1 project manager.
  pm: {
    extraConcurrentJobs: 1,
    siteSpeedBonus: 1.1,
    salaryPerDayCents: 70_000,
    hireCents: 350_000,
  },

  // §4.1: electricalFitOut/breaker jobs need an electrician OR the founder.
  electrician: {
    salaryPerDayCents: 55_000,
    hireCents: 280_000,
  },

  // §3.6 hardware-generation launch cadence — G2 launch day 12, L1 day 25;
  // purchasability is NOT gated on launch (B1.1's recorded decision).
  generations: {
    launches: [
      { tier: 'G2', atTick: 1_036_800 },
      { tier: 'L1', atTick: 2_160_000 },
    ],
  },

  // §3.3 cross-site rack moves.
  move: {
    crossSiteDurationMultiplier: 3,
    crossSiteFreightCentsPerRack: 120_000,
  },

  // §3.10.
  autoMaintenance: {
    conditionThreshold: 70,
  },

  // §2/§8.4 round-7 anchor board offer cadence.
  anchorBoard: {
    offerLagTicks: 259_200,
    offerTtlTicks: 172_800,
  },

  // §3.7: relocates T4.2's module constants from contracts.ts into balance
  // (wired by B4.1).
  buyout: {
    costMultipleOfDailyRevenue: 3,
    repPointsLost: 3,
  },

  // --- 1.0 C0.2 additions (task-C0.2-brief.md's balance-constants table) ---

  // §3.3/§4.5/§5.1: up to 3 sites (v2.0 cap); $150k capex and 24h baseline
  // build per §5.1's back-half note (SPEC-GIVEN, not tunable); fictional
  // location names per §3.3 (coords are abstract map-space units, tunable).
  sites: {
    max: 3,
    buildCents: 15_000_000,
    buildBaselineTicks: 86_400,
    locations: [
      { id: 'PDX-1', x: 12, y: 28 },
      { id: 'DFW-2', x: 55, y: 62 },
      { id: 'RIC-1', x: 88, y: 34 },
    ],
  },

  // §4.2: travel time = manhattan distance x ticksPerUnit before work
  // starts.
  geography: {
    travelTicksPerUnit: 60,
    defaultCoverageRange: 40,
    homeRelocateCents: 100_000,
  },

  // §4.1: network technician role, unfolds from the alpha/Beta technician
  // in 1.0.
  networkTech: {
    salaryPerDayCents: 60_000,
    hireCents: 300_000,
  },

  // §3.9/§5.1: $25k link cost per §5.1's back-half note (SPEC-GIVEN); 8h
  // build baseline; cuts hazard-rolled at roughly 1/link/3wk.
  fiber: {
    linkCostCents: 2_500_000,
    buildBaselineTicks: 28_800,
    bandwidthGbps: 100,
    cutMeanIntervalTicks: 1_814_400,
    cutRepairLaborHours: 4,
  },

  // §3.9: bandwidth requirements validated against link capacity.
  distributed: {
    trainingBandwidthGbps: 60,
    geoInferenceBandwidthGbps: 25,
    geoInferencePremium: 0.2,
  },

  // §3.11: ~1 event/site/week; 6-24h heat wave; 30-50% resale-price drop
  // during a GPU glut; 24h contract-flood board bonus.
  events: {
    meanIntervalTicksPerSite: 604_800,
    heatWave: { minTicks: 21_600, maxTicks: 86_400, ambientDeltaC: 8 },
    gpuGlut: { priceFactorMin: 0.5, priceFactorMax: 0.7, durationTicks: 259_200 },
    contractFlood: { durationTicks: 86_400, bonusOffers: 6 },
  },

  // §7.2: the auto-router only ever places offers below this hourly-rate
  // threshold and within envelope caps; anchors are categorically excluded
  // regardless of size/value.
  fleetRouter: {
    sizeValueThresholdCentsPerHour: 15_000,
  },

  // §4.6.
  blueprints: {
    maxSaved: 5,
  },

  // §6.3: placement.remap downtime = placement's slot share x base x scope
  // multiplier — same-room 1x (implicit, no multiplier needed), cross-room
  // 1.5x here, cross-site reuses the existing move.crossSiteDurationMultiplier
  // above (NOT duplicated on this object — task-C0.2-brief.md).
  remap: {
    baseDowntimeTicksPerSlot: 450,
    crossRoomMultiplier: 1.5,
  },
} as const;

export const BALANCE = deepFreeze(BALANCE_UNFROZEN);
export type Balance = typeof BALANCE;
