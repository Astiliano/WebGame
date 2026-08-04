// I1 pairwise (arch §4: contracts->assets, contracts->topology) —
// contract.assign validates against REAL rack state (online, tier,
// compute-slot capacity — assets) before creating a Placement, and the
// resulting placement's site is resolved through REAL topology
// (selectSiteOfRack) for downstream bookkeeping (reputation accrual).
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import type { Rack } from '@core/domains/assets';
import type { ActiveContract, ContractsState, Offer } from '@core/domains/contracts';
import {
  MINIMAL_OCCUPIED_SLOT_ID,
  MINIMAL_RACK_ID,
  MINIMAL_ROW_ID,
  MINIMAL_SITE_ID,
  gameStateMinimal,
} from '@core/fixtures/gameState.minimal';
import { contractId, offerId, placementId, rackId, slotId } from '@core/ids';
import { apply, tick } from '@core/reducer';
import type { GameState } from '@core/types';

const NEW_CONTRACT_ID = contractId('contract-assign-test');
const NEW_SLOT_ID = slotId(`${MINIMAL_ROW_ID}-slot-2`); // 2nd slot in the minimal fixture's row — unoccupied
const AC1_RACK_ID = rackId('rack-ac1-assign-test');

function unassignedOffer(requiredTier: Offer['requiredTier'], computeSlots: number): Offer {
  return {
    id: offerId('offer-assign-test'),
    archetype: 'inference',
    workloadClass: requiredTier === 'AC1' ? 'cpu' : 'gpu',
    requiredTier,
    computeSlots,
    maxDrawMW: 0.5,
    ratePerHourCents: 10_000,
    durationTicks: null,
    slaUptimePct: 99.0,
    expiresAtTick: 1_000_000,
    anchor: false,
  };
}

function unassignedContract(requiredTier: Offer['requiredTier'], computeSlots: number): ActiveContract {
  return {
    id: NEW_CONTRACT_ID,
    offer: unassignedOffer(requiredTier, computeSlots),
    acceptedAtTick: 0,
    placements: [],
    outages: [],
    breaches: 0,
    cancelled: false,
    anchorVariant: null,
    anchorBonusStars: null,
    anchorSignedTier: null,
  };
}

function baseRack(id: ReturnType<typeof rackId>, tier: Rack['tier'], online: boolean, slot: ReturnType<typeof slotId>): Rack {
  return {
    id,
    tier,
    condition: 100,
    ageTicks: 0,
    purchaseCents: BALANCE.tiers[tier].costCents,
    purchasedAtTick: 0,
    location: { kind: 'slot', slotId: slot },
    online,
    scheduledFailure: null,
    history: [{ atTick: 0, kind: 'installed' }],
  };
}

function stateWith(contract: ActiveContract, rack: Rack): GameState {
  const contracts: ContractsState = { ...gameStateMinimal.contracts, active: { ...gameStateMinimal.contracts.active, [contract.id]: contract } };
  return {
    ...gameStateMinimal,
    contracts,
    topology: { ...gameStateMinimal.topology, slots: { ...gameStateMinimal.topology.slots, [NEW_SLOT_ID]: { id: NEW_SLOT_ID, rowId: MINIMAL_ROW_ID, rackId: rack.id } } },
    assets: { ...gameStateMinimal.assets, racks: { ...gameStateMinimal.assets.racks, [rack.id]: rack } },
  };
}

describe('contracts <-> assets/topology: contract.assign validates real rack state (arch §4 pairwise)', { timeout: 30_000 }, () => {
  test('accepted: online, tier-sufficient rack with free compute capacity creates a placement, and its site resolves via real topology', () => {
    const state = stateWith(unassignedContract('AC1', 1), baseRack(AC1_RACK_ID, 'AC1', true, NEW_SLOT_ID));
    const next = apply(state, { kind: 'contract.assign', contractId: NEW_CONTRACT_ID, rackId: AC1_RACK_ID });

    const placement = Object.values(next.contracts.placements).find((p) => p.contractId === NEW_CONTRACT_ID);
    expect(placement?.rackId).toBe(AC1_RACK_ID);
    expect(placement?.suspended).toBe(false);
    expect(next.contracts.active[NEW_CONTRACT_ID]?.placements).toContain(placement?.id);

    // Reputation accrual (contracts.tick step 5) resolves the placement's
    // site via ctx.selectors.topology.selectSiteOfRack — proves the
    // topology half of this pair actually gets exercised downstream, not
    // just that assign's validation reads assets.
    let repState = next;
    for (let i = 0; i < 90_000; i++) repState = tick(repState); // past the 1-day rep-accrual boundary
    expect(repState.contracts.repPoints[MINIMAL_SITE_ID]).toBeGreaterThan(0);
  });

  test('rejected: an offline rack is never assignable', () => {
    const state = stateWith(unassignedContract('AC1', 1), baseRack(AC1_RACK_ID, 'AC1', false, NEW_SLOT_ID));
    const next = apply(state, { kind: 'contract.assign', contractId: NEW_CONTRACT_ID, rackId: AC1_RACK_ID });
    expect(Object.values(next.contracts.placements).some((p) => p.contractId === NEW_CONTRACT_ID)).toBe(false);
  });

  test('rejected: a rack below the offer’s required tier (AC1 rack, G1-required offer)', () => {
    const state = stateWith(unassignedContract('G1', 1), baseRack(AC1_RACK_ID, 'AC1', true, NEW_SLOT_ID));
    const next = apply(state, { kind: 'contract.assign', contractId: NEW_CONTRACT_ID, rackId: AC1_RACK_ID });
    expect(Object.values(next.contracts.placements).some((p) => p.contractId === NEW_CONTRACT_ID)).toBe(false);
  });

  test('rejected: compute-slot capacity already exhausted on the target rack', () => {
    // AC1 has 4 compute slots (balance.ts) — pre-fill it with an existing
    // 4-slot placement (the minimal fixture's own starter contract, moved
    // onto this rack) so ANY further assign exceeds capacity.
    const fullRack = baseRack(AC1_RACK_ID, 'AC1', true, NEW_SLOT_ID);
    const fillerContract: ActiveContract = { ...unassignedContract('AC1', 4), id: contractId('contract-filler') };
    const fillerPlacement = { id: placementId('placement-filler'), contractId: fillerContract.id, rackId: AC1_RACK_ID, suspended: false, suspendedReason: null };
    let state = stateWith(unassignedContract('AC1', 1), fullRack);
    state = {
      ...state,
      contracts: {
        ...state.contracts,
        active: { ...state.contracts.active, [fillerContract.id]: { ...fillerContract, placements: [fillerPlacement.id] } },
        placements: { ...state.contracts.placements, [fillerPlacement.id]: fillerPlacement },
      },
    };

    const next = apply(state, { kind: 'contract.assign', contractId: NEW_CONTRACT_ID, rackId: AC1_RACK_ID });
    expect(Object.values(next.contracts.placements).some((p) => p.contractId === NEW_CONTRACT_ID)).toBe(false);
  });

  test('the minimal fixture’s own occupied slot stays consistent (guard against a fixture-shape assumption drift)', () => {
    expect(gameStateMinimal.topology.slots[MINIMAL_OCCUPIED_SLOT_ID]?.rackId).toBe(MINIMAL_RACK_ID);
  });
});
