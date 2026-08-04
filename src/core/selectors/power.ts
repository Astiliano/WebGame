// Frozen selector signatures for power (task-F9-brief.md, arch §4). Trivial
// bodies only — Track 2 replaces them in place; signatures never change (a
// signature change is a review-blocking diff).
import type { RoomId, RowId, SiteId } from '../ids';
import type { GameState } from '../types';

export function selectRowITDraw(_s: Readonly<GameState>, _rowId: RowId): number {
  return 0;
}

export function selectFacilityDraw(_s: Readonly<GameState>, _roomId: RoomId): number {
  return 0;
}

export function selectSiteDraw(_s: Readonly<GameState>, _siteId: SiteId): number {
  return 0;
}

export function selectPUE(_s: Readonly<GameState>, _siteId: SiteId): number {
  return 0;
}

export function selectBreakerTripped(_s: Readonly<GameState>, _rowId: RowId): boolean {
  return false;
}

export function selectSiteBrownedOut(_s: Readonly<GameState>, _siteId: SiteId, _tick: number): boolean {
  return false;
}

// Alpha ships flat $80/MWh, no time-of-day, no DR (global-constraints.md) —
// always empty through alpha.
export function selectDrIntervals(_s: Readonly<GameState>): readonly never[] {
  return [];
}
