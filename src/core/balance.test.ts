import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';

describe('§5.1 economy', () => {
  test('startingCashCents', () => {
    expect(BALANCE.startingCashCents).toBe(4_500_000);
  });

  test('marginMultiplier', () => {
    expect(BALANCE.marginMultiplier.cpuClassAtAC1).toBe(1.8);
    expect(BALANCE.marginMultiplier.G1).toBe(2.0);
    expect(BALANCE.marginMultiplier.G2).toBe(2.2);
    expect(BALANCE.marginMultiplier.L1).toBe(2.4);
  });

  test('trainingPremium', () => {
    expect(BALANCE.trainingPremium).toBe(0.125);
  });

  test('anchorBonus', () => {
    expect(BALANCE.anchorBonus[3]).toBe(0.6);
    expect(BALANCE.anchorBonus[4]).toBe(1.0);
    expect(BALANCE.anchorBonus[5]).toBe(1.4);
    expect(BALANCE.anchorStandardVariantDelta).toBe(-0.2);
  });

  test('rowFitOutCents', () => {
    expect(BALANCE.rowFitOutCents).toBe(400_000);
  });

  test('roomLeasePerDayCents', () => {
    expect(BALANCE.roomLeasePerDayCents).toBe(15_000);
  });

  test('roomPurchaseCents / roomBuildCents', () => {
    expect(BALANCE.roomPurchaseCents).toBe(2_700_000);
    expect(BALANCE.roomBuildCents).toBe(1_600_000);
  });

  test('verdigrisTierCents (per site)', () => {
    expect(BALANCE.verdigrisTierCents.ev2).toBe(600_000);
    expect(BALANCE.verdigrisTierCents.signals).toBe(1_800_000);
    expect(BALANCE.verdigrisTierCents.orchestration).toBe(4_500_000);
  });

  test('hireCents / technicianSalaryPerDayCents', () => {
    expect(BALANCE.hireCents).toBe(200_000);
    expect(BALANCE.technicianSalaryPerDayCents).toBe(40_000);
  });

  test('siteBuildCents / fiberLinkCents', () => {
    expect(BALANCE.siteBuildCents).toBe(15_000_000);
    expect(BALANCE.fiberLinkCents).toBe(2_500_000);
  });
});

describe('§3.4 power / demand', () => {
  test('powerRateCentsPerMWh', () => {
    expect(BALANCE.powerRateCentsPerMWh).toBe(8_000);
  });

  test('surge', () => {
    expect(BALANCE.surge.multiplier).toBe(1.15);
    expect(BALANCE.surge.durationTicks).toBe(5);
  });

  test('contractJitter', () => {
    expect(BALANCE.contractJitter).toBe(0.05);
  });

  test('patterns.inference: length 60, formula to 3dp', () => {
    expect(BALANCE.patterns.inference).toHaveLength(60);
    for (let i = 0; i < 60; i++) {
      const expected = Math.round((0.55 + 0.35 * Math.sin((2 * Math.PI * i) / 60)) * 1000) / 1000;
      expect(BALANCE.patterns.inference[i]).toBe(expected);
    }
  });

  test('patterns.batch: length 60, 15x1.0/15x0.25 repeated twice', () => {
    expect(BALANCE.patterns.batch).toHaveLength(60);
    const expected = [
      ...Array<number>(15).fill(1.0),
      ...Array<number>(15).fill(0.25),
      ...Array<number>(15).fill(1.0),
      ...Array<number>(15).fill(0.25),
    ];
    expect(BALANCE.patterns.batch).toEqual(expected);
  });
});

describe('§3.6/§3.8 hardware tiers', () => {
  test('tiers.AC1', () => {
    expect(BALANCE.tiers.AC1).toEqual({
      costCents: 800_000,
      computeSlots: 4,
      idleDrawMW: 0.2,
      maxDrawMW: 1.0,
      heatRatio: 1.0,
      repairCostCents: 80_000,
      cpuClass: true,
    });
  });

  test('tiers.G1', () => {
    expect(BALANCE.tiers.G1).toEqual({
      costCents: 2_100_000,
      computeSlots: 4,
      idleDrawMW: 0.4,
      maxDrawMW: 2.5,
      heatRatio: 1.0,
      repairCostCents: 210_000,
      cpuClass: false,
    });
  });

  test('tiers.G2', () => {
    expect(BALANCE.tiers.G2).toEqual({
      costCents: 9_000_000,
      computeSlots: 6,
      idleDrawMW: 0.5,
      maxDrawMW: 4.0,
      heatRatio: 1.0,
      repairCostCents: 900_000,
      cpuClass: false,
    });
  });

  test('tiers.L1', () => {
    expect(BALANCE.tiers.L1).toEqual({
      costCents: 22_000_000,
      computeSlots: 8,
      idleDrawMW: 0.6,
      maxDrawMW: 6.0,
      heatRatio: 0.6,
      repairCostCents: 2_200_000,
      cpuClass: false,
    });
  });
});

describe('§3.8 hazard / warning', () => {
  test('warnLeadTicks', () => {
    expect(BALANCE.warnLeadTicks.min).toBe(300);
    expect(BALANCE.warnLeadTicks.max).toBe(900);
  });

  test('hazard', () => {
    expect(BALANCE.hazard.base).toBe(1.2e-6);
    expect(BALANCE.hazard.loadExponent).toBe(1.5);
    expect(BALANCE.hazard.conditionKnee).toBe(60);
    expect(BALANCE.hazard.conditionMaxMult).toBe(8);
    expect(BALANCE.hazard.overTempMult).toBe(3);
  });
});

describe('§3.7 board / reputation / SLA', () => {
  test('reputation', () => {
    expect(BALANCE.reputation.pointsPerActiveRackCleanDay).toBe(1);
    expect(BALANCE.reputation.starThresholds[3]).toBe(55);
    expect(BALANCE.reputation.starThresholds[4]).toBe(130);
    expect(BALANCE.reputation.starThresholds[5]).toBe(190);
  });

  test('board', () => {
    expect(BALANCE.board.refreshTicks).toBe(1800);
    expect(BALANCE.board.offerTtlTicks.min).toBe(7200);
    expect(BALANCE.board.offerTtlTicks.max).toBe(43_200);
    expect(BALANCE.board.guaranteedFillableOfferTicks).toBe(10_800);
    expect(BALANCE.board.anchorOfferLagDays).toBe(3);
    expect(BALANCE.board.maxLiveNonAnchorOffersPerSite).toBe(8);
  });

  test('sla', () => {
    expect(BALANCE.sla.standardUptimePct).toBe(99.0);
    expect(BALANCE.sla.anchorPremiumUptimePct).toBe(99.9);
    expect(BALANCE.sla.trailingWindowTicks).toBe(604_800);
    expect(BALANCE.sla.breachRevenuePenaltyPct).toBe(25);
    expect(BALANCE.sla.repLossCapPerEvent).toBe(10);
  });
});

describe('§3.5.1 site1', () => {
  test('site1', () => {
    expect(BALANCE.site1.floorPositions).toBe(10);
    expect(BALANCE.site1.rowBreakerMW).toBe(13);
    expect(BALANCE.site1.rowBreakerUpgradeCents).toBe(1_000_000);
    expect(BALANCE.site1.l1RowBreakerUpgradeCents).toBe(1_500_000);
    expect(BALANCE.site1.coolingUnitCents).toBe(1_200_000);
    expect(BALANCE.site1.stockFeedMW).toBe(30);
    expect(BALANCE.site1.feedUpgrade1).toEqual({ addMW: 10, costCents: 2_500_000 });
    expect(BALANCE.site1.feedUpgrade2).toEqual({ addMW: 10, costCents: 3_500_000 });
    // §3.3/§3.4(b) per-room facility power pool, separate from IT row
    // breakers (review round 1 fix) — tunable, flagged for I6.
    expect(BALANCE.site1.roomFacilityFeedMW).toBe(6);
  });
});

describe('§3.3 row / crew scaling', () => {
  test('rowSlots', () => {
    expect(BALANCE.rowSlots).toBe(5);
  });

  test('roomBuildBaselineTicks / siteBuildBaselineTicks', () => {
    expect(BALANCE.roomBuildBaselineTicks).toBe(14_400);
    expect(BALANCE.siteBuildBaselineTicks).toBe(86_400);
  });
});

describe('§4.5 crew scaling', () => {
  test('crewScalingFloor', () => {
    expect(BALANCE.crewScalingFloor).toBe(0.25);
  });
});

describe('§3.10 EV2 trial', () => {
  test('trialEv2DurationTicks', () => {
    expect(BALANCE.trialEv2DurationTicks).toBe(1800);
  });
});

describe('§4.1 founder labor', () => {
  test('founderOfflineEffectiveness', () => {
    expect(BALANCE.founderOfflineEffectiveness).toBe(0.5);
  });
});

describe('§4 labor hours', () => {
  test('laborHours', () => {
    expect(BALANCE.laborHours.repair).toBe(2);
    expect(BALANCE.laborHours.maintenance).toBe(1);
    expect(BALANCE.laborHours.install).toBe(1.5);
    expect(BALANCE.laborHours.move).toBe(1);
    expect(BALANCE.laborHours.electricalFitOut).toBe(3);
    expect(BALANCE.laborHours.coolingInstall).toBe(2);
    expect(BALANCE.laborHours.fiberPull).toBe(4);
    expect(BALANCE.laborHours.construction).toBe(0);
  });
});

describe('§5.5 book value / retention', () => {
  test('bookValue', () => {
    expect(BALANCE.bookValue.currentGen).toBe(0.5);
    expect(BALANCE.bookValue.superseded).toBe(0.25);
  });

  test('retention', () => {
    expect(BALANCE.retention.workOrdersPerSite).toBe(200);
    expect(BALANCE.retention.eventsPerAsset).toBe(50);
    expect(BALANCE.retention.incidents).toBe(500);
    expect(BALANCE.retention.contracts).toBe(100);
  });
});

describe('§5.4 envelopes', () => {
  test('envelopes', () => {
    expect(BALANCE.envelopes.floorCents).toBe(100_000);
    expect(BALANCE.envelopes.repairsFloorCents).toBe(300_000);
  });
});

describe('§5.3 abandonment', () => {
  test('abandonment', () => {
    expect(BALANCE.abandonment.negativeCashSeconds).toBe(86_400);
    expect(BALANCE.abandonment.starterRoomExemptDays).toBe(21);
  });
});

describe('§8.3 autosave', () => {
  test('autosaveIntervalSeconds', () => {
    expect(BALANCE.autosaveIntervalSeconds).toBe(30);
  });
});

describe('§3.2 catch-up', () => {
  test('catchup', () => {
    expect(BALANCE.catchup.fineResolutionSeconds).toBe(3600);
    expect(BALANCE.catchup.perfBudgetMsFor72h).toBe(2000);
  });
});

describe('Beta B0.2 balance constants', () => {
  test('tod', () => {
    expect(BALANCE.tod).toEqual({
      peakMultiplier: 1.35,
      peakStartHour: 14,
      peakEndHour: 20,
      offPeakMultiplier: 0.8,
      offPeakStartHour: 0,
      offPeakEndHour: 6,
    });
  });

  test('dr', () => {
    expect(BALANCE.dr).toEqual({
      meanIntervalTicks: 302_400,
      minLeadTicks: 3600,
      durationTicks: { min: 1800, max: 7200 },
      curtailFraction: 0.5,
      paymentCentsPerMWhAvoided: 12_000,
    });
  });

  test('parts', () => {
    expect(BALANCE.parts).toEqual({
      unitCostCents: 40_000,
      freightTicks: 14_400,
      orderBatch: 5,
      defaultRestockThreshold: 2,
      freightFeeFraction: 0.1,
    });
  });

  test('contractor', () => {
    expect(BALANCE.contractor).toEqual({
      costMultiplier: 2.0,
      speedMultiplier: 0.6,
    });
  });

  test('contractorAutoEscalateAfterTicks (task-B3.3-brief.md deterministic threshold)', () => {
    expect(BALANCE.contractorAutoEscalateAfterTicks).toBe(7200);
  });

  test('tools catalog', () => {
    expect(BALANCE.tools).toEqual({
      serverLift: { costCents: 350_000, multiplier: 1.25, appliesTo: ['install', 'move'] },
      palletJack: { costCents: 150_000, multiplier: 1.15, appliesTo: ['move'] },
      diagnosticKit: { costCents: 250_000, multiplier: 1.25, appliesTo: ['repair', 'maintenance'] },
      electricalToolset: { costCents: 300_000, multiplier: 1.3, appliesTo: ['electricalFitOut'] },
    });
  });

  test('skills', () => {
    expect(BALANCE.skills).toEqual({
      jobsPerLevel: 12,
      rateByLevel: { 1: 1.0, 2: 1.25, 3: 1.5 },
    });
  });

  test('pm', () => {
    expect(BALANCE.pm).toEqual({
      extraConcurrentJobs: 1,
      siteSpeedBonus: 1.1,
      salaryPerDayCents: 70_000,
      hireCents: 350_000,
    });
  });

  test('electrician', () => {
    expect(BALANCE.electrician).toEqual({
      salaryPerDayCents: 55_000,
      hireCents: 280_000,
    });
  });

  test('generations', () => {
    expect(BALANCE.generations).toEqual({
      launches: [
        { tier: 'G2', atTick: 1_036_800 },
        { tier: 'L1', atTick: 2_160_000 },
      ],
    });
  });

  test('crewScalingExponent (flat, joins crewScalingFloor/roomBuildBaselineTicks)', () => {
    expect(BALANCE.crewScalingExponent).toBe(0.6);
  });

  test('site1.g2RowBreakerMW / site1.l1RowBreakerMW (join existing site1 keys)', () => {
    expect(BALANCE.site1.g2RowBreakerMW).toBe(20);
    expect(BALANCE.site1.l1RowBreakerMW).toBe(30);
  });

  test('move', () => {
    expect(BALANCE.move).toEqual({
      crossSiteDurationMultiplier: 3,
      crossSiteFreightCentsPerRack: 120_000,
    });
  });

  test('autoMaintenance', () => {
    expect(BALANCE.autoMaintenance).toEqual({ conditionThreshold: 70 });
  });

  test('anchorBoard', () => {
    expect(BALANCE.anchorBoard).toEqual({
      offerLagTicks: 259_200,
      offerTtlTicks: 172_800,
    });
  });

  test('buyout', () => {
    expect(BALANCE.buyout).toEqual({
      costMultipleOfDailyRevenue: 3,
      repPointsLost: 3,
    });
  });

  test('patterns.training: length 60, sawtooth formula to 3dp, peaks at 1.0 within each 20-step ramp', () => {
    expect(BALANCE.patterns.training).toHaveLength(60);
    for (let i = 0; i < 60; i++) {
      const expected = Math.round((0.25 + 0.75 * ((i % 20) / 19)) * 1000) / 1000;
      expect(BALANCE.patterns.training[i]).toBe(expected);
    }
    expect(BALANCE.patterns.training[19]).toBe(1.0);
    expect(BALANCE.patterns.training[39]).toBe(1.0);
    expect(BALANCE.patterns.training[59]).toBe(1.0);
  });

  test('patterns.researchCpu: length 60, near-flat formula to 3dp, stays within [0.65, 0.75]', () => {
    expect(BALANCE.patterns.researchCpu).toHaveLength(60);
    for (let i = 0; i < 60; i++) {
      const expected = Math.round((0.7 + 0.05 * Math.sin((2 * Math.PI * i) / 60)) * 1000) / 1000;
      expect(BALANCE.patterns.researchCpu[i]).toBe(expected);
      expect(BALANCE.patterns.researchCpu[i]).toBeGreaterThanOrEqual(0.65);
      expect(BALANCE.patterns.researchCpu[i]).toBeLessThanOrEqual(0.75);
    }
  });
});

describe('1.0 C0.2 balance constants', () => {
  test('sites', () => {
    expect(BALANCE.sites).toEqual({
      max: 3,
      buildCents: 15_000_000,
      buildBaselineTicks: 86_400,
      locations: [
        { id: 'PDX-1', x: 12, y: 28 },
        { id: 'DFW-2', x: 55, y: 62 },
        { id: 'RIC-1', x: 88, y: 34 },
      ],
    });
  });

  test('geography', () => {
    expect(BALANCE.geography).toEqual({
      travelTicksPerUnit: 60,
      defaultCoverageRange: 40,
      homeRelocateCents: 100_000,
    });
  });

  test('networkTech', () => {
    expect(BALANCE.networkTech).toEqual({
      salaryPerDayCents: 60_000,
      hireCents: 300_000,
    });
  });

  test('fiber', () => {
    expect(BALANCE.fiber).toEqual({
      linkCostCents: 2_500_000,
      buildBaselineTicks: 28_800,
      bandwidthGbps: 100,
      cutMeanIntervalTicks: 1_814_400,
      cutRepairLaborHours: 4,
    });
  });

  test('distributed', () => {
    expect(BALANCE.distributed).toEqual({
      trainingBandwidthGbps: 60,
      geoInferenceBandwidthGbps: 25,
      geoInferencePremium: 0.2,
    });
  });

  test('events', () => {
    expect(BALANCE.events).toEqual({
      meanIntervalTicksPerSite: 604_800,
      heatWave: { minTicks: 21_600, maxTicks: 86_400, ambientDeltaC: 8 },
      gpuGlut: { priceFactorMin: 0.5, priceFactorMax: 0.7, durationTicks: 259_200 },
      contractFlood: { durationTicks: 86_400, bonusOffers: 6 },
    });
  });

  test('fleetRouter', () => {
    expect(BALANCE.fleetRouter).toEqual({ sizeValueThresholdCentsPerHour: 15_000 });
  });

  test('blueprints', () => {
    expect(BALANCE.blueprints).toEqual({ maxSaved: 5 });
  });

  // §6.3: cross-site scope reuses BALANCE.move.crossSiteDurationMultiplier —
  // deliberately NOT duplicated on this object (task-C0.2-brief.md).
  test('remap', () => {
    expect(BALANCE.remap).toEqual({
      baseDowntimeTicksPerSlot: 450,
      crossRoomMultiplier: 1.5,
    });
  });
});

describe('frozen', () => {
  test('BALANCE is deep-frozen', () => {
    expect(Object.isFrozen(BALANCE)).toBe(true);
    expect(Object.isFrozen(BALANCE.tiers)).toBe(true);
    expect(Object.isFrozen(BALANCE.tiers.AC1)).toBe(true);
    expect(Object.isFrozen(BALANCE.patterns.inference)).toBe(true);
  });
});
