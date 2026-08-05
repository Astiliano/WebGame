// Site/Room/Row/RackSlot structure (arch §1.2, task-T1.1-brief.md/
// task-T1.2-brief.md). Real interfaces, the row.leaseOpen/room.lease/
// room.purchase/room.build/room.abandon action union, and (T1.2) the real
// room/row/slot lifecycle reducer.
import { roomId, rowId, slotId, type RoomId, type RowId, type SiteId, type SlotId, type RackId } from '../ids';
import { BALANCE } from '../balance';
import type { DomainModule } from '../domain-module';

export interface Site {
  id: SiteId;
  name: string;
  feedCapacityMW: number;
  feedUpgradesPurchased: 0 | 1 | 2;
}

export interface Room {
  id: RoomId;
  siteId: SiteId;
  acquisition: 'leased' | 'purchased' | 'built';
  leasePerDayCents: number; // 0 unless leased
  floorPositions: number; // 10 for site-1 rooms (balance.site1)
  status: 'active' | 'underConstruction' | 'abandoned';
  openedAtTick: number;
  isStarterRoom: boolean; // drives §5.3 21-day abandonment exemption
  // Design §3.3/§3.4(b): each room has its own facility (cooling equipment)
  // power pool, separate from the site's IT feed and each row's own breaker
  // — review round 1 fix. thermal's cooling-throttle keys off this, not
  // Site.feedCapacityMW (that stays power's site-level brownout signal).
  facilityFeedCapacityMW: number;
}

export interface Row {
  id: RowId;
  roomId: RoomId;
  floorPosition: number;
  breakerLimitMW: number;
  breakerUpgrade: 'none' | 'g2' | 'l1';
  energized: boolean; // false until electricalFitOut completes
}

export interface Slot {
  id: SlotId;
  rowId: RowId;
  rackId: RackId | null;
}

export interface TopologyState {
  sites: Record<SiteId, Site>;
  rooms: Record<RoomId, Room>;
  rows: Record<RowId, Row>;
  slots: Record<SlotId, Slot>;
}

export function initialTopologyState(): TopologyState {
  return { sites: {}, rooms: {}, rows: {}, slots: {} };
}

export type TopologyAction =
  | { kind: 'row.leaseOpen'; roomId: RoomId } // opens a new row (fit-out work order is enqueued by workforce; this action creates row entity un-energized)
  | { kind: 'room.lease'; siteId: SiteId }
  | { kind: 'room.purchase'; siteId: SiteId } // instant, acquisition 'purchased', no rent — REAL + unit-tested, UI never dispatches in alpha (arch §6)
  | { kind: 'room.build'; siteId: SiteId } // creates room status 'underConstruction'; comes online via construction.completed — REAL + unit-tested, UI-unreachable in alpha
  | { kind: 'room.abandon'; roomId: RoomId }
  // Beta B1.2 (design §3.5.1): raises one row's breaker to the g2/l1 ceiling.
  // Same-level re-upgrade is rejected (unchanged state, zero events) — the
  // level isn't stored anywhere else, so `row.breakerUpgrade === level` is
  // the only signal available to detect "already there."
  | { kind: 'row.upgradeBreaker'; rowId: RowId; level: 'g2' | 'l1' }
  // Beta B1.2 (design §3.5.1): +10MW per purchase, max 2 (site1.feedUpgrade1
  // then site1.feedUpgrade2's escalating cost); a 3rd request is rejected.
  | { kind: 'site.upgradeFeed'; siteId: SiteId };

// --- room/row/slot lifecycle reducer (task-T1.2-brief.md) --------------

// Mirrors src/core/selectors/topology.ts's selectOpenFloorPositions — design
// §3.5.1: each opened row pairs with one row-sized cooling unit, so it
// consumes 2 floor positions, not 1. Duplicated (not imported) because the
// selector reads a full Readonly<GameState> and this reducer only ever has
// its own TopologyState slice mid-apply; both are covered by the same
// fixture-derived test expectation so they can't silently drift.
function openFloorPositions(state: TopologyState, targetRoomId: RoomId): number {
  const room = state.rooms[targetRoomId];
  if (!room) return 0;
  const openedRows = Object.values(state.rows).filter((row) => row.roomId === targetRoomId).length;
  return room.floorPositions - 2 * openedRows;
}

// Deterministic, collision-free ids derived from existing state shape (no
// counter field needed in TopologyState, no randomness) — safe because
// actions apply one at a time and nothing in alpha deletes a room/row.
function nextRoomId(state: TopologyState, siteId: SiteId): RoomId {
  const existing = Object.values(state.rooms).filter((room) => room.siteId === siteId).length;
  return roomId(`${siteId}-room-${String(existing + 1)}`);
}

function nextRowId(state: TopologyState, targetRoomId: RoomId): RowId {
  const existing = Object.values(state.rows).filter((row) => row.roomId === targetRoomId).length;
  return rowId(`${targetRoomId}-row-${String(existing + 1)}`);
}

function slotIdsForRow(newRowId: RowId, count: number): SlotId[] {
  return Array.from({ length: count }, (_, i) => slotId(`${newRowId}-slot-${String(i + 1)}`));
}

function makeRoom(id: RoomId, siteId: SiteId, opts: {
  acquisition: Room['acquisition'];
  leasePerDayCents: number;
  status: Room['status'];
  openedAtTick: number;
}): Room {
  return {
    id,
    siteId,
    acquisition: opts.acquisition,
    leasePerDayCents: opts.leasePerDayCents,
    floorPositions: BALANCE.site1.floorPositions,
    status: opts.status,
    openedAtTick: opts.openedAtTick,
    isStarterRoom: false, // the starter room is seeded outside this reducer (save-init), never created by an action
    facilityFeedCapacityMW: BALANCE.site1.roomFacilityFeedMW, // review round 1 fix — every room-creation path uses the balance value
  };
}

// Shared by the voluntary room.abandon action and the forced
// topology.roomAbandonForced event — identical transition, leased-only
// guard (task-T1.2-brief.md: "forced-abandon: same transition as
// room.abandon, leased rooms only"). Reasons about cash/day-count
// exemptions are economy's concern (whether to fire the forced event at
// all); topology only ever applies the structural leased+active guard.
function abandonRoom(state: TopologyState, targetRoomId: RoomId): TopologyState {
  const room = state.rooms[targetRoomId];
  if (room?.acquisition !== 'leased' || room.status !== 'active') return state;
  return { ...state, rooms: { ...state.rooms, [targetRoomId]: { ...room, status: 'abandoned' } } };
}

export const topologyRealModule: DomainModule<TopologyState> = {
  initial: initialTopologyState,

  // Rooms/rows have no per-tick behavior in alpha (arch §1.2/task-T1.2-brief.md).
  tick: (state) => ({ state, events: [] }),

  applyAction(state, action, ctx) {
    switch (action.kind) {
      case 'room.lease': {
        const site = state.sites[action.siteId];
        if (!site) return { state, events: [] };
        const id = nextRoomId(state, action.siteId);
        const room = makeRoom(id, action.siteId, {
          acquisition: 'leased',
          leasePerDayCents: BALANCE.roomLeasePerDayCents,
          status: 'active',
          openedAtTick: ctx.tick,
        });
        return { state: { ...state, rooms: { ...state.rooms, [id]: room } }, events: [] };
      }

      case 'room.purchase': {
        const site = state.sites[action.siteId];
        if (!site) return { state, events: [] };
        const id = nextRoomId(state, action.siteId);
        const room = makeRoom(id, action.siteId, {
          acquisition: 'purchased',
          leasePerDayCents: 0,
          status: 'active',
          openedAtTick: ctx.tick,
        });
        // task-B6.2 fix (UI-reachability flip surfaced the gap): unlike
        // room.lease (no upfront cost, only ongoing leasePerDayCents rent,
        // already tallied by economy's daily upkeep pass), a purchase is a
        // real one-time capex spend that was never wired to actually charge
        // anything — nothing dispatched room.purchase in alpha (UI-
        // unreachable, arch §6), so the gap was inert until now. Same
        // precedent as verdigris.ts's own purchaseTier fix (task-I7-brief.md):
        // the owning domain's applyAction emits economy.spendRequested
        // itself, since GameStore.dispatch only ever applies ONE action per
        // call — there is no second dispatch surface the UI could use to
        // charge this separately.
        return {
          state: { ...state, rooms: { ...state.rooms, [id]: room } },
          events: [{ kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.roomPurchaseCents, refId: id }],
        };
      }

      case 'room.build': {
        const site = state.sites[action.siteId];
        if (!site) return { state, events: [] };
        const id = nextRoomId(state, action.siteId);
        const room = makeRoom(id, action.siteId, {
          acquisition: 'built',
          leasePerDayCents: 0,
          status: 'underConstruction',
          openedAtTick: ctx.tick,
        });
        // task-B6.2 fix — same gap/fix as room.purchase above: a build's
        // $16k (BALANCE.roomBuildCents) is a one-time capex spend charged at
        // the moment the room breaks ground, distinct from the labor cost
        // (construction crew salaries, already covered by workforce's own
        // daily salary tally — no separate capex line for labor).
        return {
          state: { ...state, rooms: { ...state.rooms, [id]: room } },
          events: [{ kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.roomBuildCents, refId: id }],
        };
      }

      case 'room.abandon':
        return { state: abandonRoom(state, action.roomId), events: [] };

      case 'row.leaseOpen': {
        const room = state.rooms[action.roomId];
        if (room?.status !== 'active') return { state, events: [] };
        if (openFloorPositions(state, action.roomId) < 2) return { state, events: [] };

        const existingRows = Object.values(state.rows).filter((row) => row.roomId === action.roomId).length;
        const id = nextRowId(state, action.roomId);
        const row: Row = {
          id,
          roomId: action.roomId,
          floorPosition: existingRows + 1,
          breakerLimitMW: BALANCE.site1.rowBreakerMW,
          breakerUpgrade: 'none',
          energized: false,
        };
        const slots: Slot[] = slotIdsForRow(id, BALANCE.rowSlots).map((newSlotId) => ({
          id: newSlotId,
          rowId: id,
          rackId: null,
        }));

        // Fix-now follow-on (whole-branch review adjudication, post-growth-UI
        // wave): design §3.5.1/BI2's lever list intend row opening ("rows
        // (fit-out)") to cost real capex — BALANCE.rowFitOutCents existed and
        // was tested for its literal value but was never wired to a spend
        // anywhere. Same precedent as room.purchase/room.build above (and
        // verdigris.purchaseTier, task-I7-brief.md): the owning domain's
        // applyAction emits economy.spendRequested itself on SUCCESS only —
        // nothing on the reject paths above (room not active / insufficient
        // floor headroom), since no row was actually created to charge for.
        return {
          state: {
            ...state,
            rows: { ...state.rows, [id]: row },
            slots: { ...state.slots, ...Object.fromEntries(slots.map((slot) => [slot.id, slot])) },
          },
          events: [{ kind: 'economy.spendRequested', category: 'capex', amountCents: BALANCE.rowFitOutCents, refId: id }],
        };
      }

      case 'row.upgradeBreaker': {
        const row = state.rows[action.rowId];
        if (!row) return { state, events: [] };

        // Fix round 1 (review adjudication): strict progression, exactly
        // like verdigris.purchaseTier's `tier !== current.tier + 1` guard —
        // 'g2' is legal only from 'none', 'l1' only from 'g2'. This also
        // subsumes the same-level reject (row.breakerUpgrade === action.level
        // can never be a legal progression) and additionally blocks
        // skip-ahead (none -> l1, which underpriced the l1 jump at the g2
        // rate) and downgrade (l1 -> g2, which could cut a row's breaker
        // capacity below its live draw) — neither was previously guarded.
        const isLegalProgression =
          (action.level === 'g2' && row.breakerUpgrade === 'none') || (action.level === 'l1' && row.breakerUpgrade === 'g2');
        if (!isLegalProgression) return { state, events: [] };

        const breakerLimitMW = action.level === 'g2' ? BALANCE.site1.g2RowBreakerMW : BALANCE.site1.l1RowBreakerMW;
        const costCents = action.level === 'g2' ? BALANCE.site1.rowBreakerUpgradeCents : BALANCE.site1.l1RowBreakerUpgradeCents;
        const nextRow: Row = { ...row, breakerUpgrade: action.level, breakerLimitMW };

        return {
          state: { ...state, rows: { ...state.rows, [action.rowId]: nextRow } },
          events: [{ kind: 'economy.spendRequested', category: 'capex', amountCents: costCents, refId: action.rowId }],
        };
      }

      case 'site.upgradeFeed': {
        const site = state.sites[action.siteId];
        if (!site) return { state, events: [] };
        if (site.feedUpgradesPurchased >= 2) return { state, events: [] }; // max 2 — 3rd request rejected

        const upgrade = site.feedUpgradesPurchased === 0 ? BALANCE.site1.feedUpgrade1 : BALANCE.site1.feedUpgrade2;
        const nextPurchased: 0 | 1 | 2 = site.feedUpgradesPurchased === 0 ? 1 : 2;
        const nextSite: Site = {
          ...site,
          feedCapacityMW: site.feedCapacityMW + upgrade.addMW,
          feedUpgradesPurchased: nextPurchased,
        };

        return {
          state: { ...state, sites: { ...state.sites, [action.siteId]: nextSite } },
          events: [{ kind: 'economy.spendRequested', category: 'capex', amountCents: upgrade.costCents, refId: action.siteId }],
        };
      }

      // Non-topology action kinds never reach here in practice — ACTION_OWNER
      // routes statically (arch §2.4) — but `applyAction`'s signature takes
      // the full cross-domain `Action` union, so this default is required
      // for exhaustiveness, not just style.
      default:
        return { state, events: [] };
    }
  },

  applyEvent(state, event) {
    switch (event.kind) {
      case 'topology.slotOccupancyChanged': {
        let slots = state.slots;
        if (event.fromSlotId !== null && slots[event.fromSlotId]) {
          slots = { ...slots, [event.fromSlotId]: { ...slots[event.fromSlotId], rackId: null } };
        }
        if (event.toSlotId !== null && slots[event.toSlotId]) {
          slots = { ...slots, [event.toSlotId]: { ...slots[event.toSlotId], rackId: event.rackId } };
        }
        if (slots === state.slots) return { state, events: [] };
        return { state: { ...state, slots }, events: [] };
      }

      case 'topology.rowEnergized': {
        const row = state.rows[event.rowId];
        if (!row) return { state, events: [] };
        return { state: { ...state, rows: { ...state.rows, [event.rowId]: { ...row, energized: true } } }, events: [] };
      }

      case 'topology.roomAbandonForced':
        return { state: abandonRoom(state, event.roomId), events: [] };

      case 'construction.completed': {
        if (event.targetKind !== 'room') return { state, events: [] }; // site construction: no topology-owned pending record to complete in alpha (recorded interpretation, task-T1.2-report.md)
        // ConstructionCompletedEvent doesn't correlate targetKind/targetId at
        // the type level (domain-events.ts) — targetKind === 'room' is the
        // runtime guarantee that targetId is a RoomId.
        const targetRoomId = event.targetId as RoomId;
        const room = state.rooms[targetRoomId];
        if (room?.status !== 'underConstruction') return { state, events: [] };
        return { state: { ...state, rooms: { ...state.rooms, [targetRoomId]: { ...room, status: 'active' } } }, events: [] };
      }

      default:
        return { state, events: [] };
    }
  },

  // The trial/schedule concept doesn't exist for topology — rooms/rows
  // change only via actions and the events consumed above, never a
  // self-scheduled sim-clock jump.
  nextScheduledEventTick: () => null, // task-BI0: (state, now) contract widened; unused params, always null

  advanceContinuous: (state) => state,
};
