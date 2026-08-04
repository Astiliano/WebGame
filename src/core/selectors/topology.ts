// Frozen selector signatures for topology (task-F9-brief.md, arch §4).
// Real bodies (task-T1.1-brief.md) — Track 1 replaces trivial stubs
// in place; signatures never change (a signature change is a
// review-blocking diff).
import type { RackId, RoomId, RowId, SiteId, SlotId } from '../ids';
import type { Room, Row, Slot } from '../domains/topology';
import type { GameState } from '../types';
import { BALANCE } from '../balance';

export function selectSlotsForRow(s: Readonly<GameState>, rowId: RowId): Slot[] {
  return Object.values(s.topology.slots)
    .filter((slot) => slot.rowId === rowId)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function selectRowForSlot(s: Readonly<GameState>, slotId: SlotId): Row | null {
  const slot = s.topology.slots[slotId];
  if (!slot) return null;
  return s.topology.rows[slot.rowId] ?? null;
}

export function selectRoomForRow(s: Readonly<GameState>, rowId: RowId): Room | null {
  const row = s.topology.rows[rowId];
  if (!row) return null;
  return s.topology.rooms[row.roomId] ?? null;
}

export function selectSiteForRoom(s: Readonly<GameState>, roomId: RoomId): SiteId | null {
  const room = s.topology.rooms[roomId];
  return room ? room.siteId : null;
}

export function selectOpenFloorPositions(s: Readonly<GameState>, roomId: RoomId): number {
  const room = s.topology.rooms[roomId];
  if (!room) return 0;
  const openedRows = Object.values(s.topology.rows).filter((row) => row.roomId === roomId).length;
  // Design §3.5.1: each row brings one paired, row-sized cooling unit — 1
  // row + 1 cooling unit = 2 floor positions consumed. Do NOT simplify this
  // to `- openedRows`; the worked example (3 rows / 10 positions) is
  // "using 6 of 10... 4 spare", i.e. 2x, not 1x.
  return room.floorPositions - 2 * openedRows;
}

export function selectRowsInRoom(s: Readonly<GameState>, roomId: RoomId): Row[] {
  return Object.values(s.topology.rows)
    .filter((row) => row.roomId === roomId)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function selectStarterRoom(s: Readonly<GameState>): Room | null {
  const starterRooms = Object.values(s.topology.rooms)
    .filter((room) => room.isStarterRoom)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return starterRooms[0] ?? null;
}

export function selectSiteOfRack(s: Readonly<GameState>, rackId: RackId): SiteId | null {
  const slot = Object.values(s.topology.slots).find((candidate) => candidate.rackId === rackId);
  if (!slot) return null;
  const row = s.topology.rows[slot.rowId];
  if (!row) return null;
  return selectSiteForRoom(s, row.roomId);
}

export function selectAllSiteIds(s: Readonly<GameState>): SiteId[] {
  return (Object.keys(s.topology.sites) as SiteId[]).sort();
}

// Additive (T1.4 review round 1 addendum — a T4.3 review finding):
// economy's own opex/abandonment logic can currently only reach the
// starter room (selectStarterRoom), so any OTHER leased room accrues no
// lease cost and dodges forced abandonment — an alpha-visible bug.
// economy's follow-up fix consumes these two selectors.
export function selectRoomsForSite(s: Readonly<GameState>, siteId: SiteId): Room[] {
  return Object.values(s.topology.rooms)
    .filter((room) => room.siteId === siteId)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function selectLeasedRooms(s: Readonly<GameState>): Room[] {
  return Object.values(s.topology.rooms)
    .filter((room) => room.acquisition === 'leased' && room.status === 'active')
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// Beta B1.2 (design §3.5.1): how many of the site's (max 2) feed upgrades
// have been purchased, and the cost of the next one — null once both are
// bought (site.upgradeFeed's own reject condition, mirrored here for UI
// affordability gating). An unknown siteId reads as the same "nothing
// purchased yet" default site.upgradeFeed itself falls back to.
export function selectFeedUpgradeState(s: Readonly<GameState>, siteId: SiteId): { purchased: 0 | 1 | 2; nextCostCents: number | null } {
  const purchased = s.topology.sites[siteId]?.feedUpgradesPurchased ?? 0;
  const nextCostCents =
    purchased === 0 ? BALANCE.site1.feedUpgrade1.costCents : purchased === 1 ? BALANCE.site1.feedUpgrade2.costCents : null;
  return { purchased, nextCostCents };
}
