// Frozen selector signatures for assets (task-F9-brief.md, arch §4).
// Trivial bodies only — Track 1 replaces them in place; signatures never
// change (a signature change is a review-blocking diff).
import type { RackId, RoomId, SiteId } from '../ids';
import type { Rack } from '../domains/assets';
import type { GameState } from '../types';

export function selectRack(_s: Readonly<GameState>, _rackId: RackId): Rack | null {
  return null;
}

export function selectHazardousRacks(_s: Readonly<GameState>): RackId[] {
  return [];
}

export function selectPreventedFailureCount(_s: Readonly<GameState>, _siteId: SiteId): number {
  return 0;
}

export function selectHighestTopTierRepairCostCents(_s: Readonly<GameState>): number {
  return 0;
}

export function selectBookValueCents(_s: Readonly<GameState>, _rackId: RackId): number {
  return 0;
}

export function selectCoolingCapacityMW(_s: Readonly<GameState>, _roomId: RoomId): number {
  return 0;
}

export function selectOnlineRacksInRoom(_s: Readonly<GameState>, _roomId: RoomId): RackId[] {
  return [];
}
