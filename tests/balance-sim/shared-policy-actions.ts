// Shared "keep the lights on" decisions both bot-sim policies need
// regardless of their purchase strategy: repair failed assets, accept and
// assign fill-able board offers, and install any rack sitting in storage.
// Factored out so greedy-roi-policy.ts and fixed-queue-policy.ts differ
// only in their actual PURCHASE strategy, not in this bookkeeping.
import { BALANCE } from '@core/balance';
import type { Rack } from '@core/domains/assets';
import type { HardwareTier } from '@core/domain-types';
import { contractId } from '@core/ids';
import type { RackId, RoomId, RowId, SiteId, SlotId } from '@core/ids';
import { selectBoardOffers, selectPlacementsForRack } from '@core/selectors/contracts';
import { selectBreakerTripped } from '@core/selectors/power';
import { selectOpenFloorPositions, selectRoomsForSite, selectRowsInRoom, selectSlotsForRow } from '@core/selectors/topology';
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

// Nameplate (max-draw, always-worst-case) megawattage of every ONLINE rack
// currently installed at a site — the same "worst-case, always-at-peak"
// convention packing-band.test.ts's own packNaive uses (nominal MW, not the
// live pattern-modulated instantaneous draw selectSiteDraw reads), which is
// the right measure for a capacity-PLANNING decision: design §3.5.1's own
// saturation math is nameplate-based too ("IT draw = 23 MW" is a sum of
// tiers[tier].maxDrawMW, not a live utilization reading). A rack pending
// install (still in storage, online: false) draws nothing yet.
export function nameplateSiteDrawMW(state: Readonly<GameState>, siteId: SiteId): number {
  let totalMW = 0;
  for (const room of selectRoomsForSite(state, siteId)) {
    for (const row of selectRowsInRoom(state, room.id)) {
      for (const slot of selectSlotsForRow(state, row.id)) {
        if (!slot.rackId) continue;
        const rack = state.assets.racks[slot.rackId];
        if (rack?.online) totalMW += BALANCE.tiers[rack.tier].maxDrawMW;
      }
    }
  }
  return totalMW;
}

// Same nameplate convention as nameplateSiteDrawMW, scoped to one row — the
// figure a row-breaker capacity check (BALANCE.site1.rowBreakerMW /
// g2RowBreakerMW / l1RowBreakerMW) needs.
export function nameplateRowDrawMW(state: Readonly<GameState>, rowId: RowId): number {
  let totalMW = 0;
  for (const slot of selectSlotsForRow(state, rowId)) {
    if (!slot.rackId) continue;
    const rack = state.assets.racks[slot.rackId];
    if (rack?.online) totalMW += BALANCE.tiers[rack.tier].maxDrawMW;
  }
  return totalMW;
}

// Design §3.5.1's real capacity ceiling, both halves: an open slot whose
// ROW has enough breaker headroom left for `tier`'s own nameplate draw (a
// full G1 row fits under the stock 13MW breaker; a G2/L1 rack needs that
// row's breaker upgraded first, BALANCE.site1.g2RowBreakerMW/l1RowBreakerMW)
// — replaces the plain findOpenSlot for any tier-aware placement decision
// (a purchase, or moving a rack in from storage) so a rack is never slotted
// into a row that can't actually carry its nameplate draw.
export function findOpenSlotForTier(
  state: Readonly<GameState>,
  siteId: SiteId,
  tier: HardwareTier,
): { slotId: SlotId; roomId: RoomId; rowId: RowId } | null {
  const tierMW = BALANCE.tiers[tier].maxDrawMW;
  for (const room of selectRoomsForSite(state, siteId)) {
    for (const row of selectRowsInRoom(state, room.id)) {
      if (nameplateRowDrawMW(state, row.id) + tierMW > row.breakerLimitMW) continue;
      for (const slot of selectSlotsForRow(state, row.id)) {
        if (slot.rackId === null) return { slotId: slot.id, roomId: room.id, rowId: row.id };
      }
    }
  }
  return null;
}

// Whether `siteId` has any room with floor-position headroom for a new row
// (design §3.5.1: each row consumes 2 floor positions, paired cooling
// included) — shared by both policies' row-opening decision.
export function findRoomWithFloorHeadroom(state: Readonly<GameState>, siteId: SiteId): RoomId | null {
  const room = selectRoomsForSite(state, siteId).find((candidate) => selectOpenFloorPositions(state, candidate.id) >= 2);
  return room ? room.id : null;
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

// Keep-the-lights-on recovery for a tripped row breaker — same "mandatory,
// never reserve-gated" convention as repairActions above (a tripped row
// earns literally nothing until it's cleared, so this isn't optional
// upkeep). Escalates the row's breaker one legal step (none->g2->l1,
// topology.ts's own strict progression) before attempting the reset, since
// a reset whose projected draw still exceeds the CURRENT breaker rating is
// rejected outright (power.ts's own "conservative unscaled draw" admission
// check) — a row that keeps re-tripping needs more headroom, not more
// reset attempts. NOTE (flagged, not fixed here — out of this task's
// balance.ts/policy-only file scope): a real production bug in
// contracts.ts's anchor.sign was found while building this policy — an
// anchor's 2 dedicated placements each read the FULL 2-rack
// `contract.offer.maxDrawMW`/`computeSlots` (`usedComputeSlotsOnRack`
// reads 8 on a 4-slot G1 rack, confirmed via a scratch trace), rather than
// each placement's own single-rack share — so signing an anchor can
// overload and trip its hosting row's breaker immediately, permanently,
// with no natural recovery. This function is what keeps that recoverable
// at all (escalating to a bigger breaker) rather than a dead end, but the
// underlying draw accounting stays wrong until Track 4 fixes it.
export function breakerRecoveryActions(state: Readonly<GameState>, siteId: SiteId): Action[] {
  const actions: Action[] = [];
  for (const room of selectRoomsForSite(state, siteId)) {
    for (const row of selectRowsInRoom(state, room.id)) {
      if (!selectBreakerTripped(state, row.id)) continue;
      if (row.breakerUpgrade === 'none') {
        actions.push({ kind: 'row.upgradeBreaker', rowId: row.id, level: 'g2' });
      } else if (row.breakerUpgrade === 'g2') {
        actions.push({ kind: 'row.upgradeBreaker', rowId: row.id, level: 'l1' });
      }
      actions.push({ kind: 'breaker.reset', rowId: row.id });
    }
  }
  return actions;
}

// `excludeRackIds` (default none): racks this call must never assign an
// offer to, even if they're online and would otherwise fit — greedy-roi-
// policy.ts's anchor-reservation logic uses this to keep a small number of
// top-tier racks genuinely "dedicated" (0 assigned compute slots) ahead of
// signing the site's anchor contract (design §5.1's own "2 dedicated racks"
// size floor) — without this, the fleet's own greedy fill-every-offer
// behavior would never leave 2 racks idle for anchor.sign to ever find.
export function acceptAndAssignActions(state: Readonly<GameState>, excludeRackIds: ReadonlySet<RackId> = new Set()): Action[] {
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
      if (excludeRackIds.has(rack.id)) continue;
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
    // Tier-aware (not the plain findOpenSlot): a G2/L1 rack purchased for a
    // densification swap must never land in a row whose breaker can't
    // actually carry its nameplate draw (design §3.5.1) — the row-breaker
    // upgrade, if the swap logic decided one was needed, is enqueued
    // separately (greedy-roi-policy.ts's densification swap) and lands
    // before this install job is dispatchable in practice.
    const slot = findOpenSlotForTier(state, siteId, rack.tier);
    if (!slot) continue;
    actions.push({ kind: 'job.enqueue', siteId, payload: { kind: 'install', rackId: rack.id, slotId: slot.slotId } });
  }
  return actions;
}
