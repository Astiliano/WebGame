// Frozen selector signatures for thermal (task-F9-brief.md, arch §4).
// Trivial bodies only — Track 2 replaces them in place; signatures never
// change (a signature change is a review-blocking diff).
import type { RoomId } from '../ids';
import type { GameState } from '../types';

export function selectRoomOverTemp(_s: Readonly<GameState>, _roomId: RoomId): boolean {
  return false;
}

export function selectRoomTempC(_s: Readonly<GameState>, _roomId: RoomId): number {
  return 0;
}

export function selectStrandedCapacity(
  _s: Readonly<GameState>,
  _roomId: RoomId,
): { strandedMW: number; bindingConstraint: 'power' | 'cooling' } {
  return { strandedMW: 0, bindingConstraint: 'power' };
}

export function selectHeatLoadMW(_s: Readonly<GameState>, _roomId: RoomId): number {
  return 0;
}
