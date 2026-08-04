// Frozen selector signatures for thermal (task-F9-brief.md, arch §4). Real
// bodies (task-T2.3-brief.md) — Track 2 replaces them in place; signatures
// never change (a signature change is a review-blocking diff).
import { BALANCE } from '../balance';
import type { HardwareTier } from '../domain-types';
import type { RoomId } from '../ids';
import { AMBIENT_ROOM_TEMP_C } from '../domains/thermal';
import type { GameState } from '../types';
import { selectCoolingCapacityMW, selectRack } from './assets';
import { selectBreakerTripped, selectRowITDraw } from './power';
import { selectRowsInRoom, selectSlotsForRow } from './topology';

export function selectRoomOverTemp(s: Readonly<GameState>, roomId: RoomId): boolean {
  return s.thermal.overTemp[roomId] ?? false;
}

export function selectRoomTempC(s: Readonly<GameState>, roomId: RoomId): number {
  return s.thermal.roomTempC[roomId] ?? AMBIENT_ROOM_TEMP_C;
}

// Σ rack draw × tier heatRatio (task-T2.3-brief.md), reading s.power/s.assets
// directly. power's own state only tracks draw per ROW, not per rack, so
// each row's instantaneousMW is apportioned evenly across its own online
// racks (a reasonable alpha estimate — for the common case of a
// single-tier row this reduces exactly to rowDrawMW × that tier's
// heatRatio, which is what task-T2.3-brief.md's named test exercises).
export function selectHeatLoadMW(s: Readonly<GameState>, roomId: RoomId): number {
  let heatMW = 0;
  for (const row of selectRowsInRoom(s, roomId)) {
    const onlineRackIds: { tier: HardwareTier }[] = [];
    for (const slot of selectSlotsForRow(s, row.id)) {
      if (!slot.rackId) continue;
      const rack = selectRack(s, slot.rackId);
      if (rack?.online) onlineRackIds.push({ tier: rack.tier });
    }
    if (onlineRackIds.length === 0) continue;

    const shareMW = selectRowITDraw(s, row.id) / onlineRackIds.length;
    for (const { tier } of onlineRackIds) {
      heatMW += shareMW * BALANCE.tiers[tier].heatRatio;
    }
  }
  return heatMW;
}

// Binding-constraint classifier (task-T2.3-brief.md, Signals-gated at the
// UI, computed always): whichever of "spare breaker headroom" / "spare
// cooling headroom" is smaller is what's actually limiting how much more
// IT load this room could take on right now.
export function selectStrandedCapacity(
  s: Readonly<GameState>,
  roomId: RoomId,
): { strandedMW: number; bindingConstraint: 'power' | 'cooling' } {
  let powerHeadroomMW = 0;
  for (const row of selectRowsInRoom(s, roomId)) {
    // breakerTripped lives in s.power.rowDraw (a different domain's slice
    // than topology's own Row) — read via power's own frozen selector.
    if (selectBreakerTripped(s, row.id)) continue;
    powerHeadroomMW += Math.max(0, row.breakerLimitMW - selectRowITDraw(s, row.id));
  }

  const coolingHeadroomMW = Math.max(0, selectCoolingCapacityMW(s, roomId) - selectHeatLoadMW(s, roomId));

  const strandedMW = Math.min(powerHeadroomMW, coolingHeadroomMW);
  const bindingConstraint: 'power' | 'cooling' = powerHeadroomMW <= coolingHeadroomMW ? 'power' : 'cooling';
  return { strandedMW, bindingConstraint };
}

// --- Non-frozen addition (review round 1 fix / design §3.3, §3.4(b)) ---
//
// thermal's own reducer needs each room's facility (cooling equipment)
// power pool (Room.facilityFeedCapacityMW, topology.ts) to compute its
// per-room cooling throttle. No topology selector exposes a Room by id
// (only selectRowForSlot/selectRoomForRow resolve one via a slot/row), and
// this file may not import topology's own file (global-constraints.md) —
// same rationale as selectors/power.ts's own non-frozen additions: this
// selector file may read any GameState slice directly, and thermal's
// reducer reaches it via ctx.selectors.thermal, exactly like every other
// cross-domain read.
export function selectRoomFacilityFeedCapacityMW(s: Readonly<GameState>, roomId: RoomId): number {
  return s.topology.rooms[roomId]?.facilityFeedCapacityMW ?? 0;
}
