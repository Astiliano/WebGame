// Real selector bodies against the contracts.realistic fixture
// (task-T4.1-brief.md). TDD: written red (bodies still trivial stubs at
// checkout), then contracts.ts's bodies were implemented to turn these
// green.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import { stubOnlyState } from '@core/fixtures/gameState.stubOnly';
import { contractId, offerId, placementId, rackId, siteId } from '@core/ids';
import type { ActiveContract, Placement } from '@core/domains/contracts';
import type { GameState } from '@core/types';
import {
  CONTRACTS_FIXTURE_NOW_TICK,
  CONTRACTS_FIXTURE_RACK_AC1_1,
  CONTRACTS_FIXTURE_RACK_AC1_2,
  CONTRACTS_FIXTURE_RACK_G1_1,
  CONTRACTS_FIXTURE_SITE_ID,
  CONTRACT_ID_CPU_INFERENCE_1,
  CONTRACT_ID_CPU_INFERENCE_2,
  CONTRACT_ID_GPU_INFERENCE_1,
  PLACEMENT_ID_1,
  PLACEMENT_ID_2,
  PLACEMENT_ID_3,
  contractsRealisticState,
} from '@core/domains/__fixtures__/contracts.realistic';
import {
  selectActiveContracts,
  selectActivePlacements,
  selectAnchorRackIds,
  selectBoardOffers,
  selectIsSLAHealthy,
  selectPlacementDrawMW,
  selectPlacementsForRack,
  selectRepStars,
  selectRevenueMultiplier,
} from './contracts';

function deepFreeze<T>(value: T): T {
  if (value !== null && (typeof value === 'object' || typeof value === 'function')) {
    for (const key of Object.getOwnPropertyNames(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

const fixtureState: GameState = {
  ...stubOnlyState,
  meta: { ...stubOnlyState.meta, tick: CONTRACTS_FIXTURE_NOW_TICK },
  contracts: contractsRealisticState,
};

function withActiveContract(base: GameState, contract: ActiveContract): GameState {
  return {
    ...base,
    contracts: {
      ...base.contracts,
      active: { ...base.contracts.active, [contract.id]: contract },
    },
  };
}

function withActiveContractAndPlacement(base: GameState, contract: ActiveContract, placement: Placement): GameState {
  return {
    ...base,
    contracts: {
      ...base.contracts,
      active: { ...base.contracts.active, [contract.id]: contract },
      placements: { ...base.contracts.placements, [placement.id]: placement },
    },
  };
}

const baseGpuContract = contractsRealisticState.active[CONTRACT_ID_GPU_INFERENCE_1];
if (!baseGpuContract) throw new Error('fixture missing contract-gpu-inf-1');

describe('selectIsSLAHealthy (§3.7 trailing-window uptime)', () => {
  test('a contract with no outages is healthy', () => {
    expect(selectIsSLAHealthy(fixtureState, CONTRACT_ID_CPU_INFERENCE_1)).toBe(true);
    expect(selectIsSLAHealthy(fixtureState, CONTRACT_ID_GPU_INFERENCE_1)).toBe(true);
  });

  test('the fixture\'s 300-tick closed non-exempt outage drags contract-cpu-inf-2 under its 99% SLA target', () => {
    // window = [0, 500), downtime = 300 ⇒ uptime 40% < 99%.
    expect(selectIsSLAHealthy(fixtureState, CONTRACT_ID_CPU_INFERENCE_2)).toBe(false);
  });

  test('an unknown contractId is unhealthy', () => {
    expect(selectIsSLAHealthy(fixtureState, contractId('does-not-exist'))).toBe(false);
  });

  test('a cancelled contract is unhealthy regardless of outage history', () => {
    const cancelled: ActiveContract = { ...baseGpuContract, id: contractId('contract-cancelled-test'), cancelled: true };
    expect(selectIsSLAHealthy(withActiveContract(fixtureState, cancelled), cancelled.id)).toBe(false);
  });

  test('a slaExempt outage never counts against uptime', () => {
    const exempt: ActiveContract = {
      ...baseGpuContract,
      id: contractId('contract-exempt-outage-test'),
      outages: [{ placementId: PLACEMENT_ID_3, startTick: 0, endTick: 499, slaExempt: true }],
    };
    expect(selectIsSLAHealthy(withActiveContract(fixtureState, exempt), exempt.id)).toBe(true);
  });
});

describe('selectRepStars (§3.7 star thresholds)', () => {
  test('fixture repPoints 23 at PDX-1 scales to 1 star (below the real 3★ threshold)', () => {
    expect(selectRepStars(fixtureState, CONTRACTS_FIXTURE_SITE_ID)).toBe(1);
  });

  test('a site with no repPoints entry is 0 stars', () => {
    expect(selectRepStars(fixtureState, siteId('unknown-site'))).toBe(0);
  });

  // Real 3★/4★/5★ thresholds (balance.ts): 55/130/190.
  test.each([
    [54, 2],
    [55, 3],
    [129, 3],
    [130, 4],
    [189, 4],
    [190, 5],
  ])('rep-star boundary: %i points → %i stars', (points, expectedStars) => {
    const state = { ...fixtureState, contracts: { ...fixtureState.contracts, repPoints: { [CONTRACTS_FIXTURE_SITE_ID]: points } } };
    expect(selectRepStars(state, CONTRACTS_FIXTURE_SITE_ID)).toBe(expectedStars);
  });

  // Display-only 0/1/2-star sub-scale (task-T4.1-brief.md decision): 0/18/36.
  test.each([
    [0, 0],
    [17, 0],
    [18, 1],
    [35, 1],
    [36, 2],
  ])('rep-star sub-scale boundary: %i points → %i stars', (points, expectedStars) => {
    const state = { ...fixtureState, contracts: { ...fixtureState.contracts, repPoints: { [CONTRACTS_FIXTURE_SITE_ID]: points } } };
    expect(selectRepStars(state, CONTRACTS_FIXTURE_SITE_ID)).toBe(expectedStars);
  });
});

describe('selectActivePlacements', () => {
  test('returns all 3 fixture placements, sorted by id', () => {
    const result = selectActivePlacements(fixtureState);
    expect(result.map((p) => p.id)).toEqual([PLACEMENT_ID_1, PLACEMENT_ID_2, PLACEMENT_ID_3]);
  });
});

// Coordinator mid-task addition alongside task-T4.2-brief.md — additive
// selector, progression (T6.3) uses it for "any accepted contract exists"
// tutorial-step detection.
describe('selectActiveContracts', () => {
  test('returns all 3 fixture contracts (none cancelled), sorted by id', () => {
    const result = selectActiveContracts(fixtureState);
    expect(result.map((c) => c.id)).toEqual([CONTRACT_ID_CPU_INFERENCE_1, CONTRACT_ID_CPU_INFERENCE_2, CONTRACT_ID_GPU_INFERENCE_1]);
  });

  test('excludes cancelled contracts', () => {
    const cancelledId = CONTRACT_ID_CPU_INFERENCE_1;
    const base = fixtureState.contracts.active[cancelledId];
    if (!base) throw new Error('fixture missing contract-cpu-inf-1');
    const state = {
      ...fixtureState,
      contracts: { ...fixtureState.contracts, active: { ...fixtureState.contracts.active, [cancelledId]: { ...base, cancelled: true } } },
    };
    expect(selectActiveContracts(state).map((c) => c.id)).toEqual([CONTRACT_ID_CPU_INFERENCE_2, CONTRACT_ID_GPU_INFERENCE_1]);
  });

  test('empty when there are no active contracts', () => {
    const state = { ...fixtureState, contracts: { ...fixtureState.contracts, active: {} } };
    expect(selectActiveContracts(state)).toEqual([]);
  });
});

describe('selectPlacementsForRack', () => {
  test('returns the one placement on each fixture rack', () => {
    expect(selectPlacementsForRack(fixtureState, CONTRACTS_FIXTURE_RACK_AC1_1).map((p) => p.id)).toEqual([PLACEMENT_ID_1]);
    expect(selectPlacementsForRack(fixtureState, CONTRACTS_FIXTURE_RACK_AC1_2).map((p) => p.id)).toEqual([PLACEMENT_ID_2]);
    expect(selectPlacementsForRack(fixtureState, CONTRACTS_FIXTURE_RACK_G1_1).map((p) => p.id)).toEqual([PLACEMENT_ID_3]);
  });

  test('returns empty for a rack with no placements', () => {
    expect(selectPlacementsForRack(fixtureState, rackId('rack-with-nothing-on-it'))).toEqual([]);
  });
});

describe('selectAnchorRackIds', () => {
  test('the fixture has no anchor contracts yet (repPoints 23 is below anchor eligibility)', () => {
    expect(selectAnchorRackIds(fixtureState)).toEqual([]);
  });

  test('an anchor contract\'s placements surface their rack ids', () => {
    const anchor: ActiveContract = {
      ...baseGpuContract,
      id: contractId('contract-anchor-rack-test'),
      anchorVariant: 'standard',
      anchorBonusStars: 3,
      anchorSignedTier: 'G1',
    };
    expect(selectAnchorRackIds(withActiveContract(fixtureState, anchor))).toEqual([CONTRACTS_FIXTURE_RACK_G1_1]);
  });
});

describe('selectRevenueMultiplier (§5.1 revenue formula)', () => {
  test('cpu-class @ AC1 uses the cpuClassAtAC1 multiplier (healthy contract, no assigned-rack override)', () => {
    expect(selectRevenueMultiplier(fixtureState, CONTRACT_ID_CPU_INFERENCE_1)).toBe(BALANCE.marginMultiplier.cpuClassAtAC1);
  });

  // T4.2: selectRevenueMultiplier now applies the §3.7 SLA-breach revenue
  // penalty live (task-T4.2-brief.md) — contract-cpu-inf-2 is this
  // fixture's deliberately SLA-unhealthy contract (selectIsSLAHealthy is
  // false for it, tested above), so it earns the base rate reduced by
  // BALANCE.sla.breachRevenuePenaltyPct, not the bare base rate.
  test('an SLA-breaching contract earns the base multiplier reduced by the breach revenue penalty', () => {
    const expected = BALANCE.marginMultiplier.cpuClassAtAC1 * (1 - BALANCE.sla.breachRevenuePenaltyPct / 100);
    expect(selectRevenueMultiplier(fixtureState, CONTRACT_ID_CPU_INFERENCE_2)).toBeCloseTo(expected);
  });

  // T4.1 follow-up (contract-deltas.md): base multiplier keys off the
  // ASSIGNED RACK's tier, not the offer's own requiredTier — a cpu-inference
  // offer (requiredTier AC1) placed on a rack that's actually G1 earns the
  // G1 rate, not the AC1 rate. contract-cpu-inf-1's own offer.requiredTier
  // stays AC1 (unchanged) — only the placed-on rack's live tier changes.
  test('placed on a higher tier than the offer requires: the assigned rack tier wins, not offer.requiredTier', () => {
    const placedOnG1: GameState['assets'] = {
      racks: {
        [CONTRACTS_FIXTURE_RACK_AC1_1]: {
          id: CONTRACTS_FIXTURE_RACK_AC1_1,
          tier: 'G1',
          condition: 100,
          ageTicks: 0,
          purchaseCents: BALANCE.tiers.G1.costCents,
          purchasedAtTick: 0,
          location: { kind: 'storage', siteId: CONTRACTS_FIXTURE_SITE_ID },
          online: true,
          scheduledFailure: null,
          history: [],
        },
      },
      coolingUnits: {},
      tools: {},
      preventedFailureCount: 0,
      unlockedTiers: ['AC1', 'G1'],
      lifetimeAggregates: { failures: 0, repairs: 0, maintenances: 0 },
      overTempRooms: {},
      nextAssetSeq: 0,
      generationLaunches: { fired: [] },
    };
    const state: GameState = { ...fixtureState, assets: placedOnG1 };

    expect(selectRevenueMultiplier(state, CONTRACT_ID_CPU_INFERENCE_1)).toBe(BALANCE.marginMultiplier.G1);
  });

  test('gpu-class @ G1 uses the G1 multiplier', () => {
    expect(selectRevenueMultiplier(fixtureState, CONTRACT_ID_GPU_INFERENCE_1)).toBe(BALANCE.marginMultiplier.G1);
  });

  test('an unknown contractId is 0', () => {
    expect(selectRevenueMultiplier(fixtureState, contractId('does-not-exist'))).toBe(0);
  });

  test('training archetype adds the training premium over inference at the same tier', () => {
    const training: ActiveContract = {
      ...baseGpuContract,
      id: contractId('contract-training-test'),
      offer: { ...baseGpuContract.offer, archetype: 'training' },
    };
    const expected = BALANCE.marginMultiplier.G1 * (1 + BALANCE.trainingPremium);
    expect(selectRevenueMultiplier(withActiveContract(fixtureState, training), training.id)).toBeCloseTo(expected);
  });

  test('anchor bonus reads the STORED anchorBonusStars, standard variant applies the −0.2× delta', () => {
    const anchorStandard: ActiveContract = {
      ...baseGpuContract,
      id: contractId('contract-anchor-standard-test'),
      anchorVariant: 'standard',
      anchorBonusStars: 3,
      anchorSignedTier: 'G1',
    };
    const expected = BALANCE.marginMultiplier.G1 + BALANCE.anchorBonus[3] + BALANCE.anchorStandardVariantDelta;
    expect(selectRevenueMultiplier(withActiveContract(fixtureState, anchorStandard), anchorStandard.id)).toBeCloseTo(expected);
  });

  test('anchor bonus never scales with live reputation — varying repPoints does not change the multiplier', () => {
    const anchorStandard: ActiveContract = {
      ...baseGpuContract,
      id: contractId('contract-anchor-live-rep-test'),
      anchorVariant: 'standard',
      anchorBonusStars: 3,
      anchorSignedTier: 'G1',
    };
    const state = withActiveContract(fixtureState, anchorStandard);
    const lowRepState = { ...state, contracts: { ...state.contracts, repPoints: { [CONTRACTS_FIXTURE_SITE_ID]: 23 } } };
    const highRepState = { ...state, contracts: { ...state.contracts, repPoints: { [CONTRACTS_FIXTURE_SITE_ID]: 190 } } };

    const lowRepMultiplier = selectRevenueMultiplier(lowRepState, anchorStandard.id);
    const highRepMultiplier = selectRevenueMultiplier(highRepState, anchorStandard.id);

    expect(highRepMultiplier).toBe(lowRepMultiplier);
    expect(lowRepMultiplier).toBeCloseTo(BALANCE.marginMultiplier.G1 + BALANCE.anchorBonus[3] + BALANCE.anchorStandardVariantDelta);
  });

  test('anchor premium bonus at a higher tier does not apply the standard delta', () => {
    const anchorPremium: ActiveContract = {
      ...baseGpuContract,
      id: contractId('contract-anchor-premium-test'),
      offer: { ...baseGpuContract.offer, requiredTier: 'G2' },
      anchorVariant: 'premium',
      anchorBonusStars: 4,
      anchorSignedTier: 'G2',
    };
    const expected = BALANCE.marginMultiplier.G2 + BALANCE.anchorBonus[4];
    expect(selectRevenueMultiplier(withActiveContract(fixtureState, anchorPremium), anchorPremium.id)).toBeCloseTo(expected);
  });

  test('an anchor renewal that steps bonus stars to 5★ requires L1 grandfathering, reflected purely via stored fields', () => {
    const anchorFive: ActiveContract = {
      ...baseGpuContract,
      id: contractId('contract-anchor-five-test'),
      offer: { ...baseGpuContract.offer, requiredTier: 'L1' },
      anchorVariant: 'premium',
      anchorBonusStars: 5,
      anchorSignedTier: 'L1',
    };
    const expected = BALANCE.marginMultiplier.L1 + BALANCE.anchorBonus[5];
    expect(selectRevenueMultiplier(withActiveContract(fixtureState, anchorFive), anchorFive.id)).toBeCloseTo(expected);
  });
});

describe('selectBoardOffers', () => {
  test('returns the 4 fixture board offers sorted by expiry', () => {
    const offers = selectBoardOffers(fixtureState);
    expect(offers).toHaveLength(4);
    expect(offers.map((o) => o.expiresAtTick)).toEqual([...offers.map((o) => o.expiresAtTick)].sort((a, b) => a - b));
    expect(offers.map((o) => o.archetype)).toEqual(['inference', 'inference', 'batch', 'inference']);
    expect(offers.map((o) => o.workloadClass)).toEqual(['cpu', 'cpu', 'gpu', 'gpu']);
  });
});

describe('selectPlacementDrawMW (pattern step × offer.maxDrawMW, no jitter)', () => {
  test('inference pattern at tick 0 (index 0 = 0.55)', () => {
    expect(selectPlacementDrawMW(fixtureState, PLACEMENT_ID_1, 0)).toBeCloseTo(0.55 * 0.8);
  });

  test('inference pattern at tick 15 (index 15 = 0.9, the curve peak)', () => {
    expect(selectPlacementDrawMW(fixtureState, PLACEMENT_ID_1, 15)).toBeCloseTo(0.9 * 0.8);
  });

  test('inference pattern at tick 45 (index 45 = 0.2, the curve trough)', () => {
    expect(selectPlacementDrawMW(fixtureState, PLACEMENT_ID_3, 45)).toBeCloseTo(0.2 * 2.0);
  });

  test('wraps by pattern length (tick 60 === tick 0)', () => {
    expect(selectPlacementDrawMW(fixtureState, PLACEMENT_ID_1, 60)).toBeCloseTo(selectPlacementDrawMW(fixtureState, PLACEMENT_ID_1, 0));
  });

  test('an unknown placementId is 0', () => {
    expect(selectPlacementDrawMW(fixtureState, placementId('does-not-exist'), 0)).toBe(0);
  });

  test('a placement pointing at a contractId with no active contract is 0', () => {
    const orphan: Placement = {
      id: placementId('placement-orphan-test'),
      contractId: contractId('no-such-contract'),
      rackId: rackId('rack-g1-2'),
      suspended: false,
      suspendedReason: null,
    };
    const state = { ...fixtureState, contracts: { ...fixtureState.contracts, placements: { ...fixtureState.contracts.placements, [orphan.id]: orphan } } };
    expect(selectPlacementDrawMW(state, orphan.id, 0)).toBe(0);
  });

  test('batch pattern (15x1.0 / 15x0.25 repeating) is used for batch-archetype contracts', () => {
    const batchContract: ActiveContract = {
      id: contractId('contract-batch-test'),
      offer: {
        id: offerId('offer-batch-test'),
        archetype: 'batch',
        workloadClass: 'gpu',
        requiredTier: 'G1',
        computeSlots: 2,
        maxDrawMW: 2.0,
        ratePerHourCents: 32_000,
        durationTicks: 4_320,
        slaUptimePct: 95.0,
        expiresAtTick: 50_000,
        anchor: false,
      },
      acceptedAtTick: 10,
      placements: [placementId('placement-batch-test')],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const batchPlacement: Placement = {
      id: placementId('placement-batch-test'),
      contractId: batchContract.id,
      rackId: rackId('rack-g1-2'),
      suspended: false,
      suspendedReason: null,
    };
    const state = withActiveContractAndPlacement(fixtureState, batchContract, batchPlacement);

    expect(selectPlacementDrawMW(state, batchPlacement.id, 0)).toBeCloseTo(1.0 * 2.0);
    expect(selectPlacementDrawMW(state, batchPlacement.id, 15)).toBeCloseTo(0.25 * 2.0);
  });
});

describe('selectors never mutate state (frozen-state property test)', () => {
  const frozenState = deepFreeze({
    ...stubOnlyState,
    meta: { ...stubOnlyState.meta, tick: CONTRACTS_FIXTURE_NOW_TICK },
    contracts: contractsRealisticState,
  });

  test('every contracts selector runs against a frozen GameState without throwing', () => {
    expect(() => {
      selectIsSLAHealthy(frozenState, CONTRACT_ID_CPU_INFERENCE_1);
      selectRepStars(frozenState, CONTRACTS_FIXTURE_SITE_ID);
      selectActivePlacements(frozenState);
      selectPlacementsForRack(frozenState, CONTRACTS_FIXTURE_RACK_AC1_1);
      selectAnchorRackIds(frozenState);
      selectRevenueMultiplier(frozenState, CONTRACT_ID_CPU_INFERENCE_1);
      selectBoardOffers(frozenState);
      selectPlacementDrawMW(frozenState, PLACEMENT_ID_1, 0);
    }).not.toThrow();
  });

  test('the frozen contracts slice is unchanged after every selector runs', () => {
    expect(Object.isFrozen(frozenState.contracts)).toBe(true);
    expect(frozenState.contracts.repPoints[CONTRACTS_FIXTURE_SITE_ID]).toBe(23);
    expect(Object.keys(frozenState.contracts.active)).toHaveLength(3);
    expect(Object.keys(frozenState.contracts.placements)).toHaveLength(3);
  });
});
