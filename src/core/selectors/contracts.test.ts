// Real selector bodies against the contracts.realistic fixture
// (task-T4.1-brief.md). TDD: written red (bodies still trivial stubs at
// checkout), then contracts.ts's bodies were implemented to turn these
// green.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import { stubOnlyState } from '@core/fixtures/gameState.stubOnly';
import { contractId, offerId, placementId, rackId, roomId, rowId, siteId, slotId } from '@core/ids';
import type { ActiveContract, Placement } from '@core/domains/contracts';
import { generateAnchorOffer } from '@core/domains/contracts';
import type { Rack } from '@core/domains/assets';
import type { HardwareTier } from '@core/domain-types';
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
  selectAnchorRenewalEligible,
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

  // task-B4.1 step-1 spec, verbatim example: training@G2 = 2.2 × 1.125.
  test('training@G2 multiplier is exactly the G2 base rate composed with the training premium (2.2 × 1.125)', () => {
    const assetsG2: GameState['assets'] = {
      racks: {
        [CONTRACTS_FIXTURE_RACK_G1_1]: {
          id: CONTRACTS_FIXTURE_RACK_G1_1,
          tier: 'G2',
          condition: 100,
          ageTicks: 0,
          purchaseCents: BALANCE.tiers.G2.costCents,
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
      unlockedTiers: ['AC1', 'G1', 'G2'],
      lifetimeAggregates: { failures: 0, repairs: 0, maintenances: 0 },
      overTempRooms: {},
      nextAssetSeq: 0,
      generationLaunches: { fired: [] },
    };
    const training: ActiveContract = {
      ...baseGpuContract,
      id: contractId('contract-training-g2-test'),
      offer: { ...baseGpuContract.offer, archetype: 'training', requiredTier: 'G2' },
    };
    const state: GameState = { ...fixtureState, assets: assetsG2 };
    const expected = BALANCE.marginMultiplier.G2 * (1 + BALANCE.trainingPremium);
    expect(selectRevenueMultiplier(withActiveContract(state, training), training.id)).toBeCloseTo(expected);
    expect(expected).toBeCloseTo(2.2 * 1.125);
  });

  // §3.7 (task-B4.1): researchCpu always prices at the cpu-class AC1 rate
  // regardless of hosting tier legality — the fixture's assigned rack
  // (CONTRACTS_FIXTURE_RACK_G1_1) is G1, so this proves the override wins
  // over the assigned-rack-tier rule that governs every other archetype.
  test('researchCpu archetype always prices at the cpuClassAtAC1 rate, even when hosted on a G1 rack', () => {
    const researchCpu: ActiveContract = {
      ...baseGpuContract,
      id: contractId('contract-research-cpu-test'),
      offer: { ...baseGpuContract.offer, archetype: 'researchCpu', workloadClass: 'cpu', requiredTier: 'AC1' },
    };
    expect(selectRevenueMultiplier(withActiveContract(fixtureState, researchCpu), researchCpu.id)).toBe(BALANCE.marginMultiplier.cpuClassAtAC1);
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

describe('selectAnchorRenewalEligible (Beta B6.4: anchor.renew\'s own gate, exposed read-only)', () => {
  const SITE = siteId('site-anchor-renewal-test');
  const RACK_A = rackId('rack-anchor-renewal-a');
  const RACK_B = rackId('rack-anchor-renewal-b');
  const SLOT_A = slotId('slot-anchor-renewal-a');
  const SLOT_B = slotId('slot-anchor-renewal-b');
  const ROW = rowId('row-anchor-renewal-test');
  const ROOM = roomId('room-anchor-renewal-test');
  const CONTRACT = contractId('contract-anchor-renewal-test');
  const PLACEMENT_A = placementId('placement-anchor-renewal-a');
  const PLACEMENT_B = placementId('placement-anchor-renewal-b');

  function rackAtTier(id: typeof RACK_A, tier: HardwareTier, slot: typeof SLOT_A): Rack {
    return {
      id,
      tier,
      condition: 100,
      ageTicks: 0,
      purchaseCents: 0,
      purchasedAtTick: 0,
      location: { kind: 'slot', slotId: slot },
      online: true,
      scheduledFailure: null,
      history: [],
    };
  }

  function stateFor(opts: { anchorBonusStars: 3 | 4 | 5; pairTier: HardwareTier; repPoints: number }): GameState {
    const offer = generateAnchorOffer(SITE, opts.pairTier, 0);
    const contract: ActiveContract = {
      id: CONTRACT,
      offer: { ...offer, id: offerId('offer-anchor-renewal-signed') },
      acceptedAtTick: 0,
      placements: [PLACEMENT_A, PLACEMENT_B],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: 'premium',
      anchorBonusStars: opts.anchorBonusStars,
      anchorSignedTier: opts.pairTier,
    };

    return {
      ...stubOnlyState,
      topology: {
        ...stubOnlyState.topology,
        sites: { [SITE]: { id: SITE, name: 'Anchor Renewal Test Site', feedCapacityMW: 30, feedUpgradesPurchased: 0 } },
        rooms: {
          [ROOM]: {
            id: ROOM,
            siteId: SITE,
            acquisition: 'leased',
            leasePerDayCents: 0,
            floorPositions: 10,
            status: 'active',
            openedAtTick: 0,
            isStarterRoom: true,
            facilityFeedCapacityMW: 6,
          },
        },
        rows: { [ROW]: { id: ROW, roomId: ROOM, floorPosition: 1, breakerLimitMW: 13, breakerUpgrade: 'none', energized: true } },
        slots: {
          [SLOT_A]: { id: SLOT_A, rowId: ROW, rackId: RACK_A },
          [SLOT_B]: { id: SLOT_B, rowId: ROW, rackId: RACK_B },
        },
      },
      assets: {
        ...stubOnlyState.assets,
        racks: {
          [RACK_A]: rackAtTier(RACK_A, opts.pairTier, SLOT_A),
          [RACK_B]: rackAtTier(RACK_B, opts.pairTier, SLOT_B),
        },
      },
      contracts: {
        ...stubOnlyState.contracts,
        active: { [contract.id]: contract },
        placements: {
          [PLACEMENT_A]: { id: PLACEMENT_A, contractId: contract.id, rackId: RACK_A, suspended: false, suspendedReason: null },
          [PLACEMENT_B]: { id: PLACEMENT_B, contractId: contract.id, rackId: RACK_B, suspended: false, suspendedReason: null },
        },
        repPoints: { [SITE]: opts.repPoints },
        anchorSlot: { [SITE]: contract.id },
      },
    };
  }

  test('true when live rep exceeds the stored bonus stars AND the pair tier qualifies for a higher step (3★ -> 4★, G2 pair)', () => {
    expect(selectAnchorRenewalEligible(stateFor({ anchorBonusStars: 3, pairTier: 'G2', repPoints: 130 }), CONTRACT)).toBe(true);
  });

  test('false when live rep has not exceeded the stored bonus stars, even though the pair tier would qualify', () => {
    expect(selectAnchorRenewalEligible(stateFor({ anchorBonusStars: 3, pairTier: 'G2', repPoints: 55 }), CONTRACT)).toBe(false);
  });

  test('false when the pair tier does not qualify for a higher step, even though live rep is high enough', () => {
    expect(selectAnchorRenewalEligible(stateFor({ anchorBonusStars: 3, pairTier: 'G1', repPoints: 130 }), CONTRACT)).toBe(false);
  });

  test('false for a non-anchor contract', () => {
    expect(selectAnchorRenewalEligible(fixtureState, CONTRACT_ID_CPU_INFERENCE_1)).toBe(false);
  });

  test('false for an unknown contractId', () => {
    expect(selectAnchorRenewalEligible(fixtureState, contractId('does-not-exist'))).toBe(false);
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

  // task-B4.1: patternFor routes training/researchCpu to their own B0.2 curves.
  test('training pattern (60-step sawtooth) is used for training-archetype contracts', () => {
    const trainingContract: ActiveContract = {
      id: contractId('contract-training-pattern-test'),
      offer: {
        id: offerId('offer-training-pattern-test'),
        archetype: 'training',
        workloadClass: 'gpu',
        requiredTier: 'G1',
        computeSlots: 2,
        maxDrawMW: 2.0,
        ratePerHourCents: 40_000,
        durationTicks: 4_320,
        slaUptimePct: 99.0,
        expiresAtTick: 50_000,
        anchor: false,
      },
      acceptedAtTick: 10,
      placements: [placementId('placement-training-pattern-test')],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const trainingPlacement: Placement = {
      id: placementId('placement-training-pattern-test'),
      contractId: trainingContract.id,
      rackId: rackId('rack-g1-2'),
      suspended: false,
      suspendedReason: null,
    };
    const state = withActiveContractAndPlacement(fixtureState, trainingContract, trainingPlacement);

    expect(selectPlacementDrawMW(state, trainingPlacement.id, 0)).toBeCloseTo(0.25 * 2.0); // patterns.training[0]
    expect(selectPlacementDrawMW(state, trainingPlacement.id, 19)).toBeCloseTo(1.0 * 2.0); // patterns.training[19], ramp peak
  });

  test('researchCpu pattern (60-step near-flat) is used for researchCpu-archetype contracts', () => {
    const researchContract: ActiveContract = {
      id: contractId('contract-research-pattern-test'),
      offer: {
        id: offerId('offer-research-pattern-test'),
        archetype: 'researchCpu',
        workloadClass: 'cpu',
        requiredTier: 'AC1',
        computeSlots: 1,
        maxDrawMW: 0.5,
        ratePerHourCents: 7_200,
        durationTicks: 4_320,
        slaUptimePct: 99.0,
        expiresAtTick: 50_000,
        anchor: false,
      },
      acceptedAtTick: 10,
      placements: [placementId('placement-research-pattern-test')],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const researchPlacement: Placement = {
      id: placementId('placement-research-pattern-test'),
      contractId: researchContract.id,
      rackId: rackId('rack-ac1-3'),
      suspended: false,
      suspendedReason: null,
    };
    const state = withActiveContractAndPlacement(fixtureState, researchContract, researchPlacement);

    expect(selectPlacementDrawMW(state, researchPlacement.id, 0)).toBeCloseTo(0.7 * 0.5); // patterns.researchCpu[0]
    expect(selectPlacementDrawMW(state, researchPlacement.id, 15)).toBeCloseTo(0.75 * 0.5); // patterns.researchCpu[15], its peak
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
