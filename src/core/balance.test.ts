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

describe('frozen', () => {
  test('BALANCE is deep-frozen', () => {
    expect(Object.isFrozen(BALANCE)).toBe(true);
    expect(Object.isFrozen(BALANCE.tiers)).toBe(true);
    expect(Object.isFrozen(BALANCE.tiers.AC1)).toBe(true);
    expect(Object.isFrozen(BALANCE.patterns.inference)).toBe(true);
  });
});
