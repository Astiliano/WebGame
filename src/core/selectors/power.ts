// Frozen selector signatures for power (task-F9-brief.md, arch §4). Real
// bodies (task-T2.1-brief.md) — Track 2 replaces them in place; signatures
// never change (a signature change is a review-blocking diff).
import type { RoomId, RowId, SiteId } from '../ids';
import type { GameState } from '../types';

export function selectRowITDraw(s: Readonly<GameState>, rowId: RowId): number {
  return s.power.rowDraw[rowId]?.instantaneousMW ?? 0;
}

export function selectFacilityDraw(s: Readonly<GameState>, roomId: RoomId): number {
  return s.power.facilityDraw[roomId] ?? 0;
}

// Walks s.topology's room/row tree for the given site and sums this
// domain's own IT (row) and facility draw records against it.
function siteDrawBreakdown(s: Readonly<GameState>, siteId: SiteId): { itMW: number; facilityMW: number } {
  let itMW = 0;
  let facilityMW = 0;
  for (const room of Object.values(s.topology.rooms)) {
    if (room.siteId !== siteId) continue;
    facilityMW += selectFacilityDraw(s, room.id);
    for (const row of Object.values(s.topology.rows)) {
      if (row.roomId !== room.id) continue;
      itMW += selectRowITDraw(s, row.id);
    }
  }
  return { itMW, facilityMW };
}

export function selectSiteDraw(s: Readonly<GameState>, siteId: SiteId): number {
  const { itMW, facilityMW } = siteDrawBreakdown(s, siteId);
  return itMW + facilityMW;
}

export function selectPUE(s: Readonly<GameState>, siteId: SiteId): number {
  const { itMW, facilityMW } = siteDrawBreakdown(s, siteId);
  if (itMW === 0) return 1.0; // guard: undefined ratio with no IT load — treat as ideal.
  return (itMW + facilityMW) / itMW;
}

export function selectBreakerTripped(s: Readonly<GameState>, rowId: RowId): boolean {
  return s.power.rowDraw[rowId]?.breakerTripped ?? false;
}

export function selectSiteBrownedOut(s: Readonly<GameState>, siteId: SiteId, tick: number): boolean {
  const until = s.power.siteBrownoutUntilTick[siteId] ?? 0;
  return until > 0 && tick < until;
}

// Alpha ships flat $80/MWh, no time-of-day, no DR (global-constraints.md) —
// always empty through alpha.
export function selectDrIntervals(_s: Readonly<GameState>): readonly never[] {
  return [];
}
