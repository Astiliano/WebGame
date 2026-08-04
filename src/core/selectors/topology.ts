// Frozen selector signatures for topology (task-F9-brief.md, arch §4).
// Real bodies (task-T1.1-brief.md) — Track 1 replaces trivial stubs
// in place; signatures never change (a signature change is a
// review-blocking diff).
import type { RackId, RoomId, RowId, SiteId, SlotId } from '../ids';
import type { Room, Row, Slot } from '../domains/topology';
import type { GameState } from '../types';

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
  const usedPositions = Object.values(s.topology.rows).filter((row) => row.roomId === roomId).length;
  return room.floorPositions - usedPositions;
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
