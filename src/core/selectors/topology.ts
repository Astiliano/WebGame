// Frozen selector signatures for topology (task-F9-brief.md, arch §4).
// Trivial bodies only — Track 1 replaces them in place; signatures never
// change (a signature change is a review-blocking diff).
import type { RackId, RoomId, RowId, SiteId, SlotId } from '../ids';
import type { Room, Row, Slot } from '../domains/topology';
import type { GameState } from '../types';

export function selectSlotsForRow(_s: Readonly<GameState>, _rowId: RowId): Slot[] {
  return [];
}

export function selectRowForSlot(_s: Readonly<GameState>, _slotId: SlotId): Row | null {
  return null;
}

export function selectRoomForRow(_s: Readonly<GameState>, _rowId: RowId): Room | null {
  return null;
}

export function selectSiteForRoom(_s: Readonly<GameState>, _roomId: RoomId): SiteId | null {
  return null;
}

export function selectOpenFloorPositions(_s: Readonly<GameState>, _roomId: RoomId): number {
  return 0;
}

export function selectRowsInRoom(_s: Readonly<GameState>, _roomId: RoomId): Row[] {
  return [];
}

export function selectStarterRoom(_s: Readonly<GameState>): Room | null {
  return null;
}

export function selectSiteOfRack(_s: Readonly<GameState>, _rackId: RackId): SiteId | null {
  return null;
}

export function selectAllSiteIds(_s: Readonly<GameState>): SiteId[] {
  return [];
}
