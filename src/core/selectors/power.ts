// Frozen selector signatures for power (task-F9-brief.md, arch §4). Real
// bodies (task-T2.1-brief.md) — Track 2 replaces them in place; signatures
// never change (a signature change is a review-blocking diff).
import type { RoomId, RowId, SiteId } from '../ids';
import { currentRateCentsPerMWh } from '../domains/power';
import type { DrInterval } from '../domains/power';
import type { Row } from '../domains/topology';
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

// §3.4 demand response (task-B2.2-brief.md): every DR interval currently
// known to the sim (at most one per site — PowerState.drCurtailment's own
// comment) — current/future scheduled, never a settled/past one (power's
// own tick() retires + replaces an interval the instant it ends). Callers
// filter by siteId themselves; the frozen signature (task-F9-brief.md)
// takes no siteId param.
export function selectDrIntervals(s: Readonly<GameState>): readonly DrInterval[] {
  return s.power.drCurtailment;
}

// §3.4 time-of-day pricing (task-B2.1-brief.md): base $80/MWh ×
// todMultiplier(hourOfDay(tick)) per BALANCE.tod's three bands. The rate is
// a pure function of `tick` and BALANCE — it doesn't depend on GameState at
// all — but keeps the `(s, ...params)` selector convention every other
// selector here follows (same unused-`_s` pattern as selectDrIntervals
// above). Reuses domains/power.ts's currentRateCentsPerMWh verbatim so the
// band math has exactly one implementation, shared with the reducer's own
// tick()/advanceContinuous billing (same domain-exports-pure-fn /
// selector-reuses-it pattern as economy.ts's computeEffectiveEnvelopeCapCents).
export function selectCurrentRateCentsPerMWh(_s: Readonly<GameState>, tick: number): number {
  return currentRateCentsPerMWh(tick);
}

// --- Non-frozen additions (task-T2.2-brief.md) ---
//
// power's own reducer (domains/power.ts) needs a few pieces of topology data
// that topology's frozen selector list (task-F9-brief.md) doesn't expose —
// site feed capacity, "every room id under a site", and "the Row for a given
// row id" (only selectRowForSlot(s, slotId) exists there). Rather than edit
// another track's owned file, these live here: selector files may read any
// GameState slice directly (global-constraints.md), and ctx.selectors is the
// only legal cross-domain read path for a domain's own reducer (domain-
// module.ts) — so power's tick()/applyAction() reach these via
// ctx.selectors.power.<fn>, exactly like every other cross-domain read.
export function selectSiteFeedCapacityMW(s: Readonly<GameState>, siteId: SiteId): number {
  return s.topology.sites[siteId]?.feedCapacityMW ?? 0;
}

export function selectRoomIdsForSite(s: Readonly<GameState>, siteId: SiteId): RoomId[] {
  return Object.values(s.topology.rooms)
    .filter((room) => room.siteId === siteId)
    .map((room) => room.id)
    .sort();
}

export function selectRowById(s: Readonly<GameState>, rowId: RowId): Row | null {
  return s.topology.rows[rowId] ?? null;
}
