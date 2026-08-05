// Frozen selector signatures for power (task-F9-brief.md, arch §4). Real
// bodies (task-T2.1-brief.md) — Track 2 replaces them in place; signatures
// never change (a signature change is a review-blocking diff).
import { BALANCE } from '../balance';
import type { RoomId, RowId, SiteId } from '../ids';
import {
  billingSegmentsForSite,
  currentRateCentsPerMWh,
  exactPeriodicEnergyCentsOverSegments,
  facilityEnergyCentsOverSegments,
  jitterMultiplier,
  PATTERN_CYCLE_TICKS,
  todSegments,
} from '../domains/power';
import type { DrInterval } from '../domains/power';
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
// doesn't own). task-BI0: now cross-checked against domains/power.ts's own
// exported PATTERN_CYCLE_TICKS (the constant selectExactPowerCostCentsForRange
// actually integrates against below, via exactPeriodicEnergyCentsOverSegments)
// rather than a second, independently-derived local constant — this is the
// one thing this file still computes itself (BALANCE's archetype arrays
// aren't domains/power.ts's to know about), so the assert stays.
if (BALANCE.patterns.inference.length !== PATTERN_CYCLE_TICKS || BALANCE.patterns.batch.length !== PATTERN_CYCLE_TICKS) {
  throw new Error(
    `selectors/power.ts: BALANCE.patterns.inference.length (${String(BALANCE.patterns.inference.length)}) / ` +
      `BALANCE.patterns.batch.length (${String(BALANCE.patterns.batch.length)}) !== ` +
      `domains/power.ts's PATTERN_CYCLE_TICKS (${String(PATTERN_CYCLE_TICKS)}) — ` +
      "selectExactPowerCostCentsForRange's shared-cycle-length assumption is broken; every archetype pattern " +
      'array must be the same length for this selector\'s per-cycle math to stay exact across a mixed-archetype fleet',
  );
}

// The exact IT + facility draw cost, band-aware and DR-aware, over
// [fromTick, toTick) — see the file-header comment above. Returns an
// UNROUNDED cents total (mirrors domains/power.ts's own energyBilledCents
// convention of staying unrounded until the caller needs integer cents) —
// economy.ts rounds exactly once, at the point it debits cashCents.
//
// task-BI0 (B4.4 review finding — "Added scope"): this used to be a
// line-identical reimplementation of domains/power.ts's own
// advanceContinuous billing math (tod segments, DR split, jitter, cycles+
// remainder integration), with nothing enforcing the two stayed in
// lockstep. Now consumes that domain's own exported pure helpers
// (billingSegmentsForSite, jitterMultiplier, exactPeriodicEnergyCentsOverSegments,
// facilityEnergyCentsOverSegments, todSegments) directly — one
// implementation, shared by both callers. The perf-critical needsOneCycle
// shortcut (see exactPeriodicEnergyCentsOverSegments's own comment: this
// selector is called on the hottest per-tick path in the whole reducer,
// tests/integration/catchup-perf.test.ts and tick-pipeline.test.ts's own
// regression) now lives inside that shared helper instead of being
// duplicated here.
export function selectExactPowerCostCentsForRange(s: Readonly<GameState>, fromTick: number, toTick: number): number {
  if (toTick <= fromTick) return 0;
  let costCents = 0;

  for (const placement of selectActivePlacements(s)) {
    if (placement.suspended) continue;
    const rack = selectRack(s, placement.rackId);
    if (!rack || !rack.online || rack.location.kind !== 'slot') continue;
    const row = selectRowForSlot(s, rack.location.slotId);
    if (!row) continue;
    if (s.power.rowDraw[row.id]?.breakerTripped) continue; // tripped for the whole range — draws 0 (steady-state read, same convention as power.ts's own advanceContinuous)

    const jitter = jitterMultiplier(s.meta.seed, placement.id);
    const siteId = selectSiteForRoom(s, row.roomId);
    const segments = billingSegmentsForSite(fromTick, toTick, s.power.drCurtailment, siteId);
    const drawMWAt = (tick: number) => selectPlacementDrawMW(s, placement.id, tick) * jitter;
    costCents += exactPeriodicEnergyCentsOverSegments(fromTick, toTick, segments, drawMWAt);
  }

  // Facility (cooling) draw: constant for the whole range (no cooling-unit
  // online/offline transition modeled mid-range — same simplification
  // power.ts's own advanceContinuous makes), never DR-curtailed (DR only
  // curtails placement draw, task-B2.2-brief.md), so this stays on the plain
  // ToD-only segments, shared across every site/room.
  const facilitySegments = todSegments(fromTick, toTick);
  for (const siteId of selectAllSiteIds(s)) {
    for (const roomId of selectRoomIdsForSite(s, siteId)) {
      const facilityMW = selectCoolingCapacityMW(s, roomId);
      if (facilityMW === 0) continue;
      costCents += facilityEnergyCentsOverSegments(facilitySegments, facilityMW);
    }
  }

  return costCents;
}
