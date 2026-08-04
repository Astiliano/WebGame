// Frozen selector signatures for power (task-F9-brief.md, arch §4). Real
// bodies (task-T2.1-brief.md) — Track 2 replaces them in place; signatures
// never change (a signature change is a review-blocking diff).
import { BALANCE } from '../balance';
import type { PlacementId, RoomId, RowId, SiteId } from '../ids';
import { currentRateCentsPerMWh } from '../domains/power';
import type { DrInterval } from '../domains/power';
import { hashRoll } from '../prng';
import { TICKS_PER_DAY, TICKS_PER_HOUR } from '../sim-time';
import { selectCoolingCapacityMW, selectRack } from './assets';
import { selectActivePlacements, selectPlacementDrawMW } from './contracts';
import { selectAllSiteIds, selectRowForSlot, selectSiteForRoom } from './topology';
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

// ============================================================================
// Reconciliation surface (task-B4.4-brief.md "Added scope", additive-only —
// FLAG FOR TRACK 2 REVIEW): economy.ts's own tickPowerCostCents used to
// independently recompute power cost at BALANCE.powerRateCentsPerMWh (the
// flat alpha rate), oblivious to this domain's own §3.4 time-of-day pricing
// (task-B2.1-brief.md) and demand-response curtailment (task-B2.2-brief.md)
// — so the player's actual cash debit silently ignored both. Rather than
// have economy re-derive (and re-drift from) power's own rate/curtailment
// math a SECOND time — the exact failure mode that produced the flat-rate
// bug in the first place — this selector is the one additional piece of
// power's billing surface economy needs: the exact, ToD-band-aware,
// DR-aware cost of every currently active placement's draw plus facility
// (cooling) draw over an arbitrary [fromTick, toTick) range, computed with
// the IDENTICAL technique domains/power.ts's own advanceContinuous uses
// (hour-aligned ToD segments, each further split by any active DR window,
// pattern-cycle cycles+remainder integration per placement) — so a
// single-tick range (economy's tick()) and a multi-thousand-tick range
// (economy's advanceContinuous) are two calls to the exact same formula and
// always agree with each other by construction.
//
// domains/power.ts's own billing logic is NOT touched or imported beyond its
// existing `currentRateCentsPerMWh` export — everything below reads
// GameState (this domain's own PowerState fields, plus the same
// cross-domain selectors power.ts's own reducer reads) exactly the way every
// other cross-domain selector file in this codebase already does (assets.ts
// reading topology.ts, contracts.ts reading assets.ts, thermal.ts reading
// power.ts + assets.ts + topology.ts). PATTERN_CYCLE_TICKS (60) and the
// jitter formula are duplicated from domains/power.ts's own private
// constants/functions (not exported, and this task may not edit that file)
// — both are stable, already-tested primitives (BALANCE.patterns.inference/
// batch's shared cycle length is asserted at economy.ts's own module load;
// the jitter formula is a one-line fixed-per-placement roll), so the drift
// risk is bounded, and the coarse≡fine tests this task adds would catch any
// future divergence immediately — unlike the original flat-rate bug, which
// had no such test at all.
//
// Deliberately OMITS the surge multiplier — the same simplification
// domains/power.ts's own advanceContinuous documents for a bulk jump ("a
// brand-new 5-tick surge transient landing inside a multi-thousand-tick
// offline jump is immaterial to the billed total at cent precision"),
// extended here to the single-tick (tick()) case too so economy's
// tick()-by-tick sum and its advanceContinuous total stay exactly consistent
// with EACH OTHER. Cost: a placement actively surging (a <=5-tick window
// right after it starts/restarts drawing) is undercounted by the surge
// multiplier for those few ticks — narrow, bounded, and already power.ts's
// own accepted gap for the jump path; this only widens it to also cover
// economy's live tick() reads of the same quantity.
// Same shared-cycle-length assumption (and defensive assert) as economy.ts's
// own exactRevenueCentsOverRange — both of BALANCE's archetype pattern
// arrays are 60-element cycles today, asserted here rather than silently
// trusted since this domain-import boundary can't share economy.ts's own
// module-scope constant (a selector file may not import a domain module it
// doesn't own).
const RECONCILE_PATTERN_CYCLE_TICKS = BALANCE.patterns.inference.length;
if (BALANCE.patterns.batch.length !== RECONCILE_PATTERN_CYCLE_TICKS) {
  throw new Error(
    `selectors/power.ts: BALANCE.patterns.batch.length (${String(BALANCE.patterns.batch.length)}) !== ` +
      `BALANCE.patterns.inference.length (${String(RECONCILE_PATTERN_CYCLE_TICKS)}) — ` +
      "selectExactPowerCostCentsForRange's shared-cycle-length assumption is broken; every archetype pattern " +
      'array must be the same length for this selector\'s per-cycle math to stay exact across a mixed-archetype fleet',
  );
}

function reconcileTodMultiplier(tick: number): number {
  const hourOfDay = Math.floor((tick % TICKS_PER_DAY) / TICKS_PER_HOUR);
  const { peakStartHour, peakEndHour, peakMultiplier, offPeakStartHour, offPeakEndHour, offPeakMultiplier } = BALANCE.tod;
  if (hourOfDay >= peakStartHour && hourOfDay < peakEndHour) return peakMultiplier;
  if (hourOfDay >= offPeakStartHour && hourOfDay < offPeakEndHour) return offPeakMultiplier;
  return 1.0;
}

interface ReconcileTodSegment {
  readonly startTick: number;
  readonly endTick: number; // exclusive
  readonly multiplier: number;
}

function reconcileTodSegments(fromTick: number, toTick: number): ReconcileTodSegment[] {
  const segments: ReconcileTodSegment[] = [];
  let cursor = fromTick;
  while (cursor < toTick) {
    const dayStart = cursor - (cursor % TICKS_PER_DAY);
    const hourIndex = Math.floor((cursor - dayStart) / TICKS_PER_HOUR);
    const nextHourBoundary = dayStart + (hourIndex + 1) * TICKS_PER_HOUR;
    const endTick = Math.min(toTick, nextHourBoundary);
    segments.push({ startTick: cursor, endTick, multiplier: reconcileTodMultiplier(cursor) });
    cursor = endTick;
  }
  return segments;
}

interface ReconcileBillingSegment extends ReconcileTodSegment {
  readonly curtailFraction: number;
}

function reconcileDrSplit(seg: ReconcileTodSegment, s: Readonly<GameState>, siteId: SiteId | null): ReconcileBillingSegment[] {
  const interval = siteId === null ? undefined : s.power.drCurtailment.find((iv) => iv.siteId === siteId);
  if (!interval) return [{ ...seg, curtailFraction: 0 }];

  const activeStart = interval.startTick;
  const activeEnd = interval.startTick + interval.durationTicks;
  const overlapStart = Math.max(seg.startTick, activeStart);
  const overlapEnd = Math.min(seg.endTick, activeEnd);
  if (overlapEnd <= overlapStart) return [{ ...seg, curtailFraction: 0 }]; // no overlap with the DR window

  const parts: ReconcileBillingSegment[] = [];
  if (overlapStart > seg.startTick) parts.push({ startTick: seg.startTick, endTick: overlapStart, multiplier: seg.multiplier, curtailFraction: 0 });
  parts.push({ startTick: overlapStart, endTick: overlapEnd, multiplier: seg.multiplier, curtailFraction: interval.curtailFraction });
  if (overlapEnd < seg.endTick) parts.push({ startTick: overlapEnd, endTick: seg.endTick, multiplier: seg.multiplier, curtailFraction: 0 });
  return parts;
}

function reconcileBillingSegments(fromTick: number, toTick: number, s: Readonly<GameState>, siteId: SiteId | null): ReconcileBillingSegment[] {
  const result: ReconcileBillingSegment[] = [];
  for (const seg of reconcileTodSegments(fromTick, toTick)) result.push(...reconcileDrSplit(seg, s, siteId));
  return result;
}

// Mirrors domains/power.ts's own jitterMultiplier exactly: one stable
// hashRoll per placement (timeIndex 0, not the current tick), range
// [1 - amplitude, 1 + amplitude] around 1.0.
function reconcileJitterMultiplier(seed: string, placementId: PlacementId): number {
  const roll = hashRoll(seed, placementId, 'jitter', 0);
  return 1 + (roll * 2 - 1) * BALANCE.contractJitter;
}

// Draw at one tick given an ALREADY-RESOLVED jitter multiplier (the caller
// resolves it once per placement, not once per tick — jitter is a single
// hashRoll keyed on (seed, placementId), constant across every tick the same
// placement is evaluated at within one call, so re-deriving it per tick
// would be a pure, avoidable per-tick hash-and-multiply cost).
function drawMWWithJitter(s: Readonly<GameState>, placementId: PlacementId, tick: number, jitter: number): number {
  return selectPlacementDrawMW(s, placementId, tick) * jitter;
}

// The exact IT + facility draw cost, band-aware and DR-aware, over
// [fromTick, toTick) — see the file-header comment above. Returns an
// UNROUNDED cents total (mirrors domains/power.ts's own energyBilledCents
// convention of staying unrounded until the caller needs integer cents) —
// economy.ts rounds exactly once, at the point it debits cashCents.
//
// Perf note (real regression, caught by tests/integration/catchup-perf.test.ts
// and tests/integration/tick-pipeline.test.ts going from passing to failing
// once this selector was wired into economy.tick()'s PER-TICK, [tick, tick+1)
// call): the naive version below always summed a full 60-tick representative
// cycle per placement even for a 1-tick range, where it's provably never
// used (fullCycles is 0 whenever segmentTicks < RECONCILE_PATTERN_CYCLE_TICKS,
// and no segment can ever be longer than the whole [fromTick, toTick) range)
// — a 60x per-tick, per-placement cost inflation on the single hottest path
// in the whole reducer (every live tick, every placement). Skipped entirely
// whenever the full range itself is shorter than one cycle.
export function selectExactPowerCostCentsForRange(s: Readonly<GameState>, fromTick: number, toTick: number): number {
  if (toTick <= fromTick) return 0;
  let costCents = 0;
  const needsOneCycle = toTick - fromTick >= RECONCILE_PATTERN_CYCLE_TICKS;

  for (const placement of selectActivePlacements(s)) {
    if (placement.suspended) continue;
    const rack = selectRack(s, placement.rackId);
    if (!rack || !rack.online || rack.location.kind !== 'slot') continue;
    const row = selectRowForSlot(s, rack.location.slotId);
    if (!row) continue;
    if (s.power.rowDraw[row.id]?.breakerTripped) continue; // tripped for the whole range — draws 0 (steady-state read, same convention as power.ts's own advanceContinuous)

    const jitter = reconcileJitterMultiplier(s.meta.seed, placement.id);

    // 60-tick periodic (pattern x fixed jitter) — one representative cycle
    // computed once per placement (only when the range can actually contain
    // one — see perf note above), reused for every segment below.
    let oneCycleMW = 0;
    if (needsOneCycle) {
      for (let i = 0; i < RECONCILE_PATTERN_CYCLE_TICKS; i++) {
        oneCycleMW += drawMWWithJitter(s, placement.id, fromTick + i, jitter);
      }
    }

    const siteId = selectSiteForRoom(s, row.roomId);
    const segments = reconcileBillingSegments(fromTick, toTick, s, siteId);

    for (const segment of segments) {
      const segmentTicks = segment.endTick - segment.startTick;
      const fullCycles = needsOneCycle ? Math.floor(segmentTicks / RECONCILE_PATTERN_CYCLE_TICKS) : 0;
      const remainderTicks = needsOneCycle ? segmentTicks % RECONCILE_PATTERN_CYCLE_TICKS : segmentTicks;
      let remainderMW = 0;
      for (let i = 0; i < remainderTicks; i++) {
        remainderMW += drawMWWithJitter(s, placement.id, segment.startTick + i, jitter);
      }
      const segmentMW = (oneCycleMW * fullCycles + remainderMW) * (1 - segment.curtailFraction);
      costCents += (segmentMW * BALANCE.powerRateCentsPerMWh * segment.multiplier) / 3600;
    }
  }

  // Facility (cooling) draw: constant for the whole range (no cooling-unit
  // online/offline transition modeled mid-range — same simplification
  // power.ts's own advanceContinuous makes), never DR-curtailed (DR only
  // curtails placement draw, task-B2.2-brief.md), so this stays on the plain
  // ToD-only segments, shared across every site/room.
  const facilitySegments = reconcileTodSegments(fromTick, toTick);
  for (const siteId of selectAllSiteIds(s)) {
    for (const roomId of selectRoomIdsForSite(s, siteId)) {
      const facilityMW = selectCoolingCapacityMW(s, roomId);
      if (facilityMW === 0) continue;
      for (const segment of facilitySegments) {
        const segmentTicks = segment.endTick - segment.startTick;
        costCents += (facilityMW * BALANCE.powerRateCentsPerMWh * segment.multiplier * segmentTicks) / 3600;
      }
    }
  }

  return costCents;
}
