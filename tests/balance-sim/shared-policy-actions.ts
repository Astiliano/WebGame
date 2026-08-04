// Shared "keep the lights on" decisions both bot-sim policies need
// regardless of their purchase strategy: repair failed assets, accept and
// assign fill-able board offers, and install any rack sitting in storage.
// Factored out so greedy-roi-policy.ts and fixed-queue-policy.ts differ
// only in their actual PURCHASE strategy, not in this bookkeeping.
import { BALANCE } from '@core/balance';
import type { Rack } from '@core/domains/assets';
import type { HardwareTier } from '@core/domain-types';
import { contractId } from '@core/ids';
import type { RackId, RoomId, SiteId, SlotId } from '@core/ids';
import { selectBoardOffers, selectPlacementsForRack } from '@core/selectors/contracts';
import { selectRoomsForSite, selectRowsInRoom, selectSlotsForRow } from '@core/selectors/topology';
import type { Action, GameState } from '@core/types';

const TIER_ORDER: Record<HardwareTier, number> = { AC1: 0, G1: 1, G2: 2, L1: 3 };

export function usedComputeSlots(state: Readonly<GameState>, rackId: RackId): number {
  let used = 0;
  for (const placement of selectPlacementsForRack(state, rackId)) {
    const contract = state.contracts.active[placement.contractId];
    if (contract && !contract.cancelled) used += contract.offer.computeSlots;
  }
  return used;
}

export function findAssignableRack(state: Readonly<GameState>, requiredTier: HardwareTier, computeSlotsNeeded: number): Rack | null {
  for (const rack of Object.values(state.assets.racks)) {
    if (!rack.online) continue;
    if (TIER_ORDER[rack.tier] < TIER_ORDER[requiredTier]) continue;
    const used = usedComputeSlots(state, rack.id);
    if (used + computeSlotsNeeded <= BALANCE.tiers[rack.tier].computeSlots) return rack;
  }
  return null;
}

export function findOpenSlot(state: Readonly<GameState>, siteId: SiteId): { slotId: SlotId; roomId: RoomId } | null {
  for (const room of selectRoomsForSite(state, siteId)) {
    for (const row of selectRowsInRoom(state, room.id)) {
      for (const slot of selectSlotsForRow(state, row.id)) {
        if (slot.rackId === null) return { slotId: slot.id, roomId: room.id };
      }
    }
  }
  return null;
}

export function repairActions(state: Readonly<GameState>, siteId: SiteId): Action[] {
  const actions: Action[] = [];
  for (const rack of Object.values(state.assets.racks)) {
    if (rack.online || rack.location.kind !== 'slot') continue;
    const alreadyQueued = state.workforce.queue.some((order) => order.payload.kind === 'repair' && order.payload.targetAssetId === rack.id);
    if (alreadyQueued) continue;
    actions.push({ kind: 'job.enqueue', siteId, payload: { kind: 'repair', targetAssetId: rack.id, costCents: BALANCE.tiers[rack.tier].repairCostCents } });
  }
  for (const unit of Object.values(state.assets.coolingUnits)) {
    if (unit.online) continue;
    const alreadyQueued = state.workforce.queue.some((order) => order.payload.kind === 'repair' && order.payload.targetAssetId === unit.id);
    if (alreadyQueued) continue;
    actions.push({ kind: 'job.enqueue', siteId, payload: { kind: 'repair', targetAssetId: unit.id, costCents: BALANCE.tiers.AC1.repairCostCents } });
  }
  return actions;
}

export function acceptAndAssignActions(state: Readonly<GameState>): Action[] {
  const actions: Action[] = [];
  // A local running tally of each rack's compute-slot usage, seeded from
  // CURRENT state and incremented as this loop hypothetically assigns more
  // offers to it — without this, every offer in the same batch would be
  // checked against the same static pre-batch snapshot and "find" the same
  // not-yet-full rack, generating many contract.assign actions doomed to
  // be rejected at apply() time (capacity is validated live, one action at
  // a time) once the earlier ones in the batch actually land.
  const projectedUsage = new Map<RackId, number>();
  const usage = (rackId: RackId): number => projectedUsage.get(rackId) ?? usedComputeSlots(state, rackId);

  for (const offer of selectBoardOffers(state)) {
    let assigned: Rack | null = null;
    for (const rack of Object.values(state.assets.racks)) {
      if (!rack.online) continue;
      if (TIER_ORDER[rack.tier] < TIER_ORDER[offer.requiredTier]) continue;
      if (usage(rack.id) + offer.computeSlots <= BALANCE.tiers[rack.tier].computeSlots) {
        assigned = rack;
        break;
      }
    }
    if (!assigned) continue;

    actions.push({ kind: 'contract.accept', offerId: offer.id });
    // contract.accept's resulting contract id is deterministic
    // (contracts.ts: `contract-${offer.id}`) — safe to precompute and
    // assign in the same decision batch, since apply() runs these
    // sequentially.
    actions.push({ kind: 'contract.assign', contractId: contractId(`contract-${offer.id}`), rackId: assigned.id });
    projectedUsage.set(assigned.id, usage(assigned.id) + offer.computeSlots);
  }
  return actions;
}

export function installFromStorageActions(state: Readonly<GameState>, siteId: SiteId): Action[] {
  const actions: Action[] = [];
  for (const rack of Object.values(state.assets.racks)) {
    if (rack.location.kind !== 'storage') continue;
    const alreadyQueued = state.workforce.queue.some((order) => order.payload.kind === 'install' && order.payload.rackId === rack.id);
    if (alreadyQueued) continue;
    const slot = findOpenSlot(state, siteId);
    if (!slot) continue;
    actions.push({ kind: 'job.enqueue', siteId, payload: { kind: 'install', rackId: rack.id, slotId: slot.slotId } });
  }
  return actions;
}
