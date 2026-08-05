// I1 pairwise (arch §4: workforce<->contracts) — an anchor-dedicated rack's
// failure enqueues its repair at priority band 0 (workforce.applyEvent
// consulting contracts' real selectAnchorRackIds), and a completed move job
// resumes an SLA-suspended placement on that rack via
// contracts.placementResumed (the one live-poll-exempt suspension reason,
// contracts.ts's own `suspendedReason !== 'move'` guard — proving the EVENT
// path, not the poll, is what resumes it).
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import type { Rack } from '@core/domains/assets';
import type { ActiveContract, ContractsState, Offer, OutageInterval, Placement } from '@core/domains/contracts';
import type { WorkOrder, WorkforceState } from '@core/domains/workforce';
import {
  MINIMAL_CONTRACT_ID,
  MINIMAL_FOUNDER_ID,
  MINIMAL_OCCUPIED_SLOT_ID,
  MINIMAL_PLACEMENT_ID,
  MINIMAL_RACK_ID,
  MINIMAL_ROW_ID,
  MINIMAL_SITE_ID,
  gameStateMinimal,
} from '@core/fixtures/gameState.minimal';
import { contractId, jobId, offerId, placementId, rackId, slotId } from '@core/ids';
import { tick } from '@core/reducer';
import type { GameState } from '@core/types';
import { must } from './testUtil';

const ANCHOR_CONTRACT_ID = contractId('contract-anchor-test');
const ANCHOR_RACK_A = rackId('rack-anchor-a');
const ANCHOR_RACK_B = rackId('rack-anchor-b');
const ANCHOR_SLOT_A = slotId(`${MINIMAL_ROW_ID}-slot-2`);
const ANCHOR_SLOT_B = slotId(`${MINIMAL_ROW_ID}-slot-3`);

function anchorRack(id: ReturnType<typeof rackId>, slot: ReturnType<typeof slotId>, scheduledFailure: Rack['scheduledFailure']): Rack {
  return {
    id,
    tier: 'G1',
    condition: 90,
    ageTicks: 0,
    purchaseCents: BALANCE.tiers.G1.costCents,
    purchasedAtTick: 0,
    location: { kind: 'slot', slotId: slot },
    online: true,
    scheduledFailure,
    history: [{ atTick: 0, kind: 'installed' }],
  };
}

function anchorOffer(): Offer {
  return {
    id: offerId('offer-anchor-test'),
    archetype: 'inference',
    workloadClass: 'gpu',
    requiredTier: 'G1',
    computeSlots: 8,
    maxDrawMW: 5,
    ratePerHourCents: 100_000,
    durationTicks: null,
    slaUptimePct: BALANCE.sla.anchorPremiumUptimePct,
    expiresAtTick: 0,
    anchor: true,
  };
}

describe('workforce <-> contracts: anchor priority + move-completion resumption (arch §4 pairwise)', () => {
  test('a failure on an anchor-dedicated rack enqueues its repair at priority band 0, not the ordinary band 1', () => {
    const placementA: Placement = { id: placementId('placement-anchor-a'), contractId: ANCHOR_CONTRACT_ID, rackId: ANCHOR_RACK_A, suspended: false, suspendedReason: null };
    const placementB: Placement = { id: placementId('placement-anchor-b'), contractId: ANCHOR_CONTRACT_ID, rackId: ANCHOR_RACK_B, suspended: false, suspendedReason: null };
    const anchorContract: ActiveContract = {
      id: ANCHOR_CONTRACT_ID,
      offer: anchorOffer(),
      acceptedAtTick: 0,
      placements: [placementA.id, placementB.id],
      outages: [],
      breaches: 0,
      cancelled: false,
      anchorVariant: 'standard',
      anchorBonusStars: 3,
      anchorSignedTier: 'G1',
    };

    const contracts: ContractsState = {
      ...gameStateMinimal.contracts,
      active: { ...gameStateMinimal.contracts.active, [ANCHOR_CONTRACT_ID]: anchorContract },
      placements: { ...gameStateMinimal.contracts.placements, [placementA.id]: placementA, [placementB.id]: placementB },
      anchorSlot: { [MINIMAL_SITE_ID]: ANCHOR_CONTRACT_ID },
    };

    const state: GameState = {
      ...gameStateMinimal,
      contracts,
      topology: {
        ...gameStateMinimal.topology,
        slots: {
          ...gameStateMinimal.topology.slots,
          [ANCHOR_SLOT_A]: { id: ANCHOR_SLOT_A, rowId: MINIMAL_ROW_ID, rackId: ANCHOR_RACK_A },
          [ANCHOR_SLOT_B]: { id: ANCHOR_SLOT_B, rowId: MINIMAL_ROW_ID, rackId: ANCHOR_RACK_B },
        },
      },
      assets: {
        ...gameStateMinimal.assets,
        racks: {
          ...gameStateMinimal.assets.racks,
          [ANCHOR_RACK_A]: anchorRack(ANCHOR_RACK_A, ANCHOR_SLOT_A, { dueTick: 0, warnAtTick: -300 }), // fails THIS tick
          [ANCHOR_RACK_B]: anchorRack(ANCHOR_RACK_B, ANCHOR_SLOT_B, null),
        },
      },
    };

    const next = tick(state);

    const repairJob = next.workforce.queue.find((o) => o.payload.kind === 'repair' && o.payload.targetAssetId === ANCHOR_RACK_A);
    expect(repairJob?.priorityBand).toBe(0);
  });

  test('an ordinary (non-anchor) rack failure still enqueues at band 1, for contrast', () => {
    // The minimal fixture's own MINIMAL_RACK_ID is not part of any anchor contract.
    const state: GameState = {
      ...gameStateMinimal,
      assets: { ...gameStateMinimal.assets, racks: { ...gameStateMinimal.assets.racks, [MINIMAL_RACK_ID]: { ...must(gameStateMinimal.assets.racks[MINIMAL_RACK_ID], 'MINIMAL_RACK_ID'), scheduledFailure: { dueTick: 0, warnAtTick: -300 } } } },
    };
    const next = tick(state);
    const repairJob = next.workforce.queue.find((o) => o.payload.kind === 'repair' && o.payload.targetAssetId === MINIMAL_RACK_ID);
    expect(repairJob?.priorityBand).toBe(1);
  });

  test('a completed move job resumes an SLA-suspended (reason: move) placement via contracts.placementResumed', () => {
    const openOutage: OutageInterval = { placementId: MINIMAL_PLACEMENT_ID, startTick: 0, endTick: null, slaExempt: false };
    const contract = must(gameStateMinimal.contracts.active[MINIMAL_CONTRACT_ID], 'MINIMAL_CONTRACT_ID');
    const contracts: ContractsState = {
      ...gameStateMinimal.contracts,
      active: { ...gameStateMinimal.contracts.active, [MINIMAL_CONTRACT_ID]: { ...contract, outages: [openOutage] } },
      placements: {
        ...gameStateMinimal.contracts.placements,
        [MINIMAL_PLACEMENT_ID]: { ...must(gameStateMinimal.contracts.placements[MINIMAL_PLACEMENT_ID], 'MINIMAL_PLACEMENT_ID'), suspended: true, suspendedReason: 'move' },
      },
    };

    const toSlot = slotId(`${MINIMAL_ROW_ID}-slot-2`);
    const order: WorkOrder = {
      id: jobId('job-move-anchor-test'),
      siteId: MINIMAL_SITE_ID,
      payload: { kind: 'move', rackId: MINIMAL_RACK_ID, fromSlotId: MINIMAL_OCCUPIED_SLOT_ID, toSlotId: toSlot, scope: 'inRoom' },
      priorityBand: 1,
      claimedBy: MINIMAL_FOUNDER_ID,
      progressTicks: 3_599,
      requiredTicks: 3_600,
      spendAuth: 'notRequired',
      dueAtTick: null,
      spendRequestedAtTick: null,
      contractor: false,
      partsBlocked: false,
    };
    const workforce: WorkforceState = { ...gameStateMinimal.workforce, queue: [order] };
    const state: GameState = { ...gameStateMinimal, contracts, workforce };

    const next = tick(state);

    const placement = next.contracts.placements[MINIMAL_PLACEMENT_ID];
    expect(placement?.suspended).toBe(false);
    expect(placement?.suspendedReason).toBeNull();
    const outage = next.contracts.active[MINIMAL_CONTRACT_ID]?.outages.at(-1);
    expect(outage?.endTick).not.toBeNull();
  });

  test('a poll-driven live-tick pass alone (no move completion) never auto-resumes a move-suspended placement — proves the event path is load-bearing, not redundant with the poll', () => {
    const contract = must(gameStateMinimal.contracts.active[MINIMAL_CONTRACT_ID], 'MINIMAL_CONTRACT_ID');
    const contracts: ContractsState = {
      ...gameStateMinimal.contracts,
      active: { ...gameStateMinimal.contracts.active, [MINIMAL_CONTRACT_ID]: { ...contract, outages: [{ placementId: MINIMAL_PLACEMENT_ID, startTick: 0, endTick: null, slaExempt: false }] } },
      placements: {
        ...gameStateMinimal.contracts.placements,
        [MINIMAL_PLACEMENT_ID]: { ...must(gameStateMinimal.contracts.placements[MINIMAL_PLACEMENT_ID], 'MINIMAL_PLACEMENT_ID'), suspended: true, suspendedReason: 'move' },
      },
    };
    // Rack itself is online (not failed, no breaker trip) — the ONLY reason
    // it's suspended is the in-flight move, which the live-poll deliberately
    // never touches (contracts.ts's own `suspendedReason !== 'move'` guard).
    const state: GameState = { ...gameStateMinimal, contracts };

    const next = tick(state);
    expect(next.contracts.placements[MINIMAL_PLACEMENT_ID]?.suspended).toBe(true);
  });
});
