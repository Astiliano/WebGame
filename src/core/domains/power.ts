// Per-row/facility power draw, breaker, surge, and billing state + reducer
// (arch §3.4). task-T2.1-brief.md shipped the shape/fixture/selectors;
// task-T2.2-brief.md adds the real DomainModule below — swaps stub -> real
// in reducer.ts's modules registry (own-domain registry-line allowance,
// task-F8-brief.md).
import { BALANCE } from '../balance';
import type { DomainEvent } from '../domain-events';
import type { DomainModule, TickContext } from '../domain-module';
import type { PlacementId, RoomId, RowId, SiteId } from '../ids';
import { hashRoll } from '../prng';
import { TICKS_PER_DAY, TICKS_PER_HOUR } from '../sim-time';

export interface RowPower {
  instantaneousMW: number;
  breakerTripped: boolean;
}

// 115% draw for 5 ticks opens a surge window (§3.4).
export interface SurgeWindow {
  placementId: PlacementId;
  startedAtTick: number;
}

// §3.4 demand-response interval (task-B2.2-brief.md's "Produces" shape,
// transcribed verbatim). `id` is a plain string (not a branded id type) per
// the brief. Active while `startTick <= tick < startTick + durationTicks`
// (same half-open convention as siteBrownoutUntilTick's `tick < until`).
// curtailFraction/paymentCentsPerMWhAvoided are copied from BALANCE.dr at
// scheduling time (not re-derived later) so a mid-game BALANCE tuning pass
// never retroactively changes an already-scheduled interval's terms.
export interface DrInterval {
  id: string;
  siteId: SiteId;
  startTick: number;
  durationTicks: number;
  curtailFraction: number;
  paymentCentsPerMWhAvoided: number;
}

export interface PowerState {
  rowDraw: Record<RowId, RowPower>;
  facilityDraw: Record<RoomId, number>; // cooling equipment draw (§3.4)
  siteBrownoutUntilTick: Record<SiteId, number>; // 0 = none; brownout = 60 ticks (§3.4)
  surges: SurgeWindow[];
  // Cumulative billed cost in CENTS (review round 1: was named
  // energyBilledWhCents, which read as a Wh x cents compound unit it never
  // was — it's just money, kept unrounded/exact rather than lossily
  // rounded to the cent every tick).
  energyBilledCents: number;
  // Beta B2.2: widened from `never[]` to `DrInterval[]` (type-only widening,
  // no shape change — a v1 save's `[]` deserializes as a valid, if empty,
  // DrInterval[] with zero migration needed, global-constraints.md). Holds
  // AT MOST one entry per known site at all times (invariant maintained by
  // tick()'s DR housekeeping below): the site's current-or-future scheduled
  // interval. A site's very first interval is bootstrapped the first tick()
  // call that ever sees it with no entry; each subsequent interval is
  // scheduled in the exact same tick() call that retires the previous one
  // (at its endTick) — so the array never holds more than one live entry
  // per site, and never holds an already-settled (paid) interval.
  drCurtailment: DrInterval[];
}

export function initialPowerState(): PowerState {
  return {
    rowDraw: {},
    facilityDraw: {},
    siteBrownoutUntilTick: {},
    surges: [],
    energyBilledCents: 0,
    drCurtailment: [],
  };
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- single-variant discriminated union today, same `type <Domain>Action = ...` convention as every other domain (topology.ts, workforce.ts); the rule only flags it while there's exactly one member.
export type PowerAction = { kind: 'breaker.reset'; rowId: RowId };

// ============================================================================
// Reducer (task-T2.2-brief.md)
// ============================================================================

const SURGE_DURATION_TICKS = BALANCE.surge.durationTicks; // 5
const SURGE_MULTIPLIER = BALANCE.surge.multiplier; // 1.15
const BROWNOUT_DURATION_TICKS = BALANCE.brownoutDurationTicks; // 60
// Both BALANCE.patterns.inference/batch are 60-element cycles. Exported
// (task-BI0) so selectors/power.ts's selectExactPowerCostCentsForRange can
// assert its own shared-cycle-length assumption against the SAME constant
// this domain integrates against, rather than re-deriving (and potentially
// drifting from) its own copy.
export const PATTERN_CYCLE_TICKS = 60;

// ============================================================================
// Time-of-day pricing (task-B2.1-brief.md, §3.4)
// ============================================================================
//
// rate(tick) = BALANCE.powerRateCentsPerMWh × todMultiplier(hourOfDay(tick)),
// per BALANCE.tod's three bands (peak/off-peak/baseline). The band edges
// (peakStartHour=14, peakEndHour=20, offPeakStartHour=0, offPeakEndHour=6)
// are all whole-hour ticks (multiples of TICKS_PER_HOUR=3600), which is
// itself a multiple of the 60-tick placement-pattern cycle — so every
// interior hour-long segment below aligns exactly on a placement-cycle
// boundary and only the FIRST and LAST segments of any [fromTick, toTick)
// span can ever need the cycles+remainder treatment for a partial cycle.

// Pure function of `tick` only — no GameState dependency, so it's computed
// directly rather than routed through ctx.selectors (unlike the
// cross-domain topology reads below, this needs no other domain's state).
function todMultiplierForTick(tick: number): number {
  const hourOfDay = Math.floor((tick % TICKS_PER_DAY) / TICKS_PER_HOUR);
  const { peakStartHour, peakEndHour, peakMultiplier, offPeakStartHour, offPeakEndHour, offPeakMultiplier } = BALANCE.tod;
  if (hourOfDay >= peakStartHour && hourOfDay < peakEndHour) return peakMultiplier;
  if (hourOfDay >= offPeakStartHour && hourOfDay < offPeakEndHour) return offPeakMultiplier;
  return 1.0;
}

// Base $/MWh × todMultiplierForTick(tick) — the actual per-MWh billing rate
// for a given tick. Exported so selectors/power.ts's selectCurrentRateCentsPerMWh
// (frozen-signature selector, `(s, tick)`) reuses this verbatim rather than
// re-deriving the band math — same domain-exports-pure-fn / selector-reuses-it
// pattern as economy.ts's computeEffectiveEnvelopeCapCents and contracts.ts's
// tierMultiplier.
export function currentRateCentsPerMWh(tick: number): number {
  return BALANCE.powerRateCentsPerMWh * todMultiplierForTick(tick);
}

// $/MWh rate at this tick -> cents per MW drawn for exactly 1 tick (1 tick =
// 1 sim second, arch §3.1). Replaces the old flat CENTS_PER_MW_TICK module
// constant now that the rate varies by hour-of-day.
function centsPerMWTickAt(tick: number): number {
  return currentRateCentsPerMWh(tick) / 3600;
}

// Exported (task-BI0, B4.4 review finding) so selectors/power.ts's
// selectExactPowerCostCentsForRange shares this exact type instead of
// redeclaring a structurally-identical one (ReconcileTodSegment).
export interface TodSegment {
  readonly startTick: number;
  readonly endTick: number; // exclusive
  readonly multiplier: number;
}

// Splits [fromTick, toTick) into contiguous hour-aligned bands so
// advanceContinuous can integrate each placement/facility's periodic draw
// exactly per band, rather than averaging one rate across the whole jump
// (task-B2.1-brief.md's load-bearing exactness requirement: "NEVER average
// the rate"). O(hours spanned) — never O(ticks) — so a 72h catch-up jump
// produces ~72 segments, not 259,200 iterations (the catchup-perf gate,
// BALANCE.catchup.perfBudgetMsFor72h, depends on this). Exported (task-BI0)
// — selectors/power.ts's own facility-draw loop reuses this verbatim
// instead of its own reconcileTodSegments copy.
export function todSegments(fromTick: number, toTick: number): TodSegment[] {
  const segments: TodSegment[] = [];
  let cursor = fromTick;
  while (cursor < toTick) {
    const dayStart = cursor - (cursor % TICKS_PER_DAY);
    const hourIndex = Math.floor((cursor - dayStart) / TICKS_PER_HOUR);
    const nextHourBoundary = dayStart + (hourIndex + 1) * TICKS_PER_HOUR;
    const endTick = Math.min(toTick, nextHourBoundary);
    segments.push({ startTick: cursor, endTick, multiplier: todMultiplierForTick(cursor) });
    cursor = endTick;
  }
  return segments;
}

// Exported (task-BI0) alongside TodSegment, same rationale.
export interface BillingSegment extends TodSegment {
  readonly curtailFraction: number;
}

// Splits one ToD hour-band into up to 3 sub-segments against `siteId`'s
// (at most one) DR interval — before/during/after — each carrying a
// constant curtailFraction alongside the band's already-constant rate
// multiplier (task-B2.2-brief.md, §3.4). Not load-bearing for correctness
// under the normal catch-up path (nextScheduledEventTick's start/end
// candidates already guarantee no single advanceContinuous call straddles a
// DR boundary — see that function's comment), but implemented as a real
// split rather than a single representative sample so a direct
// advanceContinuous call spanning a whole DR interval (as this task's own
// coarse≡fine tests do) stays exact regardless. Still O(hours spanned): at
// most one interval per site, so each hour band splits into at most 3
// pieces, never per-tick.
//
// task-BI0: takes `drCurtailment` directly (was `state: PowerState`) — the
// only field this ever read — so selectors/power.ts can call it with
// `s.power.drCurtailment` without needing to shape a whole PowerState.
function drSplit(seg: TodSegment, drCurtailment: readonly DrInterval[], siteId: SiteId | null): BillingSegment[] {
  const interval = siteId === null ? undefined : drCurtailment.find((iv) => iv.siteId === siteId);
  if (!interval) return [{ ...seg, curtailFraction: 0 }];

  const activeStart = interval.startTick;
  const activeEnd = interval.startTick + interval.durationTicks;
  const overlapStart = Math.max(seg.startTick, activeStart);
  const overlapEnd = Math.min(seg.endTick, activeEnd);
  if (overlapEnd <= overlapStart) return [{ ...seg, curtailFraction: 0 }]; // no overlap with the DR window

  const parts: BillingSegment[] = [];
  if (overlapStart > seg.startTick) parts.push({ startTick: seg.startTick, endTick: overlapStart, multiplier: seg.multiplier, curtailFraction: 0 });
  parts.push({ startTick: overlapStart, endTick: overlapEnd, multiplier: seg.multiplier, curtailFraction: interval.curtailFraction });
  if (overlapEnd < seg.endTick) parts.push({ startTick: overlapEnd, endTick: seg.endTick, multiplier: seg.multiplier, curtailFraction: 0 });
  return parts;
}

// Per-site billing segments: ToD hour-bands, each further split by that
// site's DR window (drSplit). Facility draw doesn't call this — DR only
// curtails PLACEMENT draw (task-B2.2-brief.md: "placement draw scales by
// (1 − curtailFraction)"), never cooling equipment. Exported (task-BI0) —
// selectors/power.ts's own per-placement loop reuses this verbatim instead
// of its own reconcileBillingSegments copy.
export function billingSegmentsForSite(
  fromTick: number,
  toTick: number,
  drCurtailment: readonly DrInterval[],
  siteId: SiteId | null,
): BillingSegment[] {
  const result: BillingSegment[] = [];
  for (const seg of todSegments(fromTick, toTick)) result.push(...drSplit(seg, drCurtailment, siteId));
  return result;
}

// Exact MW-tick -> cents integration of ONE placement's periodic (60-tick
// cycle), uncurtailed draw across pre-split billing segments — the "cycles
// + remainder" trick task-T2.2-brief.md introduced, extracted here
// (task-BI0, B4.4 review finding) so this domain's own advanceContinuous
// below and selectors/power.ts's selectExactPowerCostCentsForRange share ONE
// implementation instead of two independently-maintained copies that could
// silently drift (the drift risk B4.4's review flagged: "nothing enforces
// lockstep today"). `drawMWAt` supplies the caller's own way of reading one
// tick's uncurtailed (pattern × jitter, no surge/DR) draw for this
// placement — the one thing that legitimately differs between a domain
// reducer (reads via ctx.selectors) and a selector (reads GameState
// directly); everything else — the perf-critical needsOneCycle shortcut
// (skips the representative-cycle sum entirely for a range shorter than one
// cycle, load-bearing per selectors/power.ts's own perf note: this selector
// is called on the hottest per-tick path in the whole reducer), the
// fullCycles/remainder split, and rate application — is identical and now
// lives here exactly once.
export function exactPeriodicEnergyCentsOverSegments(
  fromTick: number,
  toTick: number,
  segments: readonly BillingSegment[],
  drawMWAt: (tick: number) => number,
): number {
  const needsOneCycle = toTick - fromTick >= PATTERN_CYCLE_TICKS;

  let oneCycleMW = 0;
  if (needsOneCycle) {
    for (let i = 0; i < PATTERN_CYCLE_TICKS; i++) oneCycleMW += drawMWAt(fromTick + i);
  }

  let costCents = 0;
  for (const segment of segments) {
    const segmentTicks = segment.endTick - segment.startTick;
    const fullCycles = needsOneCycle ? Math.floor(segmentTicks / PATTERN_CYCLE_TICKS) : 0;
    const remainderTicks = needsOneCycle ? segmentTicks % PATTERN_CYCLE_TICKS : segmentTicks;
    let remainderMW = 0;
    for (let i = 0; i < remainderTicks; i++) remainderMW += drawMWAt(segment.startTick + i);
    const segmentMW = (oneCycleMW * fullCycles + remainderMW) * (1 - segment.curtailFraction);
    costCents += (segmentMW * BALANCE.powerRateCentsPerMWh * segment.multiplier) / 3600;
  }
  return costCents;
}

// Facility (cooling) draw's own per-segment cost — constant MW over the
// whole range, no cycle math needed, just rate × segment length. Exported
// (task-BI0) alongside exactPeriodicEnergyCentsOverSegments — the other half
// of the shared billing surface selectors/power.ts consumes.
export function facilityEnergyCentsOverSegments(segments: readonly TodSegment[], facilityMW: number): number {
  let costCents = 0;
  for (const segment of segments) {
    const segmentTicks = segment.endTick - segment.startTick;
    costCents += (facilityMW * BALANCE.powerRateCentsPerMWh * segment.multiplier * segmentTicks) / 3600;
  }
  return costCents;
}

// Minimal shape read off ctx.selectors.topology's Row objects — deliberately
// NOT topology.ts's own `Row` type: a domain reducer file may not import
// another domain's file (global-constraints.md), only read it via
// ctx.selectors, so this captures exactly the 3 fields tick()/applyAction()
// use. A real `Row` is structurally assignable to this without a cast.
interface RowLike {
  readonly id: RowId;
  readonly roomId: RoomId;
  readonly breakerLimitMW: number;
}

// Fixed per-placement jitter multiplier — hashRoll's timeIndex is the
// literal 0, not the current tick (task-T2.2-brief.md): each placement gets
// one stable jitter offset for its whole lifetime, not a fresh roll per
// tick. Range [1 - amplitude, 1 + amplitude] around 1.0. Exported (task-BI0)
// — selectors/power.ts reuses this verbatim instead of its own
// reconcileJitterMultiplier copy.
export function jitterMultiplier(seed: string, placementId: PlacementId): number {
  const roll = hashRoll(seed, placementId, 'jitter', 0); // [0, 1)
  return 1 + (roll * 2 - 1) * BALANCE.contractJitter;
}

// Pattern step × maxDrawMW (via contracts' own frozen selector, which
// deliberately omits jitter, task-T4.1-brief.md) × this placement's fixed
// jitter — no surge, no DR curtailment. The "would have run" baseline both
// placementDrawMW below and the DR avoided-energy math (computeAvoidedMWh)
// build on, so the two stay provably in lockstep for the same inputs
// (task-B2.2-brief.md: "same exact-aggregate math as billing").
function baseDrawMW(ctx: TickContext, placementId: PlacementId, tick: number): number {
  const base = ctx.selectors.contracts.selectPlacementDrawMW(ctx.prevState, placementId, tick);
  const jitter = jitterMultiplier(ctx.prevState.meta.seed, placementId);
  return base * jitter;
}

// §3.4 demand response: the active interval's curtailFraction for `siteId`
// at `tick`, or 0 if none is active. `state.drCurtailment` holds at most one
// entry per site (see PowerState's own comment), so this is a short scan,
// never a hot loop over history. A null siteId (defensive — a placement
// whose rack can't be resolved to a site) never curtails.
function drCurtailmentFractionAt(state: PowerState, siteId: SiteId | null, tick: number): number {
  if (siteId === null) return 0;
  const interval = state.drCurtailment.find((iv) => iv.siteId === siteId);
  if (!interval) return 0;
  const active = tick >= interval.startTick && tick < interval.startTick + interval.durationTicks;
  return active ? interval.curtailFraction : 0;
}

// baseDrawMW × the surge multiplier if `surging` × (1 − DR curtailFraction
// if an interval is active for this placement's site at `tick`). The one
// function both tick() and advanceContinuous() route every placement's
// instantaneous draw through, so the two stay provably in lockstep for the
// same inputs.
function placementDrawMW(state: PowerState, ctx: TickContext, placementId: PlacementId, siteId: SiteId | null, tick: number, surging: boolean): number {
  const raw = baseDrawMW(ctx, placementId, tick);
  const curtailment = drCurtailmentFractionAt(state, siteId, tick);
  return raw * (surging ? SURGE_MULTIPLIER : 1) * (1 - curtailment);
}

// A row's currently-drawable placement ids: occupied slots -> online racks
// -> unsuspended placements. The one cross-domain read path for "what's
// plugged into this row" — ctx.selectors is the only legal cross-domain
// read (domain-module.ts's TickContext doc).
function rowPlacements(ctx: TickContext, row: RowLike): PlacementId[] {
  const ids: PlacementId[] = [];
  for (const slot of ctx.selectors.topology.selectSlotsForRow(ctx.prevState, row.id)) {
    if (!slot.rackId) continue;
    const rack = ctx.selectors.assets.selectRack(ctx.prevState, slot.rackId);
    if (!rack?.online) continue;
    for (const placement of ctx.selectors.contracts.selectPlacementsForRack(ctx.prevState, slot.rackId)) {
      if (placement.suspended) continue;
      ids.push(placement.id);
    }
  }
  return ids;
}

// A row's site, via topology's frozen selectRoomForRow/selectSiteForRoom —
// power.ts's own selectRowById/selectRoomIdsForSite (selectors/power.ts)
// don't expose this specific hop, and topology's own frozen list already
// covers it, so no new selector is needed.
function siteOfRow(ctx: TickContext, row: RowLike): SiteId | null {
  return ctx.selectors.topology.selectSiteForRoom(ctx.prevState, row.roomId);
}

// ============================================================================
// Orchestration staggered breaker auto-restart (task-B2.3-brief.md, §3.4/§3.10)
// ============================================================================

// Candidates for the tier-3 staggered auto-restart: every placement plugged
// into `row`'s online racks, INCLUDING ones contracts currently reports
// `suspended` for reason 'breakerTrip' — which is every placement on a
// still-tripped row, by construction (contracts.tick()'s live poll is driven
// by this exact row's `breakerTripped` flag in ctx.prevState, so as long as
// this domain keeps that flag true through the whole recovery, contracts
// keeps the whole row suspended). Deliberately NOT rowPlacements() above —
// that function's `placement.suspended` filter is exactly what would make
// it return nothing for a still-tripped row. Only a placement suspended for
// 'move' (physically mid-relocation, unrelated to the trip) is excluded —
// it can't draw regardless of the breaker's state. `selectPlacementsForRack`
// is sorted by id (selectors/contracts.ts), so this is a stable, deterministic
// restart order across ticks.
function rowRestartCandidates(ctx: TickContext, row: RowLike): PlacementId[] {
  const ids: PlacementId[] = [];
  for (const slot of ctx.selectors.topology.selectSlotsForRow(ctx.prevState, row.id)) {
    if (!slot.rackId) continue;
    const rack = ctx.selectors.assets.selectRack(ctx.prevState, slot.rackId);
    if (!rack?.online) continue;
    for (const placement of ctx.selectors.contracts.selectPlacementsForRack(ctx.prevState, slot.rackId)) {
      if (placement.suspendedReason === 'move') continue;
      ids.push(placement.id);
    }
  }
  return ids;
}

// Surge-multiplied, DR-UNCURTAILED draw for one placement at `tick` — the
// staggered auto-restart's admission check (recorded decision,
// task-B2.3-brief.md): a restart admitted using the DR-curtailed draw could
// exceed the breaker limit the instant an active interval ends and draw
// unscales back to full, so admission is checked conservatively against the
// FULL draw regardless of any currently-active curtailment. Unlike
// placementDrawMW above (which both tick()'s normal per-placement pass and
// applyAction(breaker.reset)'s own projection deliberately DO scale by
// curtailment — that's the real, currently-billed draw), this is only ever
// used for the admission gate, never for what's actually committed to
// rowDraw/energyBilledCents.
function unscaledRestartDrawMW(ctx: TickContext, placementId: PlacementId, tick: number, surging: boolean): number {
  return baseDrawMW(ctx, placementId, tick) * (surging ? SURGE_MULTIPLIER : 1);
}

// The power.breakerReset + incident.resolved(breaker.tripped) sibling pair a
// row emits at full restore — shared by applyAction's manual breaker.reset
// below and tick()'s tier-3 staggered auto-restart, so the two paths can
// never drift apart on event shape (task-B2.3-brief.md: "emitting the same
// power.breakerReset + incident.resolved pair as a manual reset").
function breakerResetEvents(rowId: RowId): DomainEvent[] {
  return [
    { kind: 'power.breakerReset', rowId },
    { kind: 'incident.resolved', incidentKind: 'breaker.tripped', refId: rowId },
  ];
}

function breakerTrippedIncident(ctx: TickContext, siteId: SiteId, rowId: RowId): DomainEvent {
  return { kind: 'incident.recorded', siteId, incidentKind: 'breaker.tripped', severity: 'warn', refId: rowId, atTick: ctx.tick };
}

function brownoutIncident(ctx: TickContext, siteId: SiteId): DomainEvent {
  return { kind: 'incident.recorded', siteId, incidentKind: 'power.brownout', severity: 'warn', refId: siteId, atTick: ctx.tick };
}

function brownoutResolvedIncident(siteId: SiteId): DomainEvent {
  return { kind: 'incident.resolved', incidentKind: 'power.brownout', refId: siteId };
}

// ============================================================================
// Demand response scheduling + payment (task-B2.2-brief.md, §3.4)
// ============================================================================

// Decorrelates a second [0, 1) draw from `roll` without a second hashRoll
// call — keeps interval scheduling to exactly the one specified call
// (hashRoll(seed, siteId, 'dr-schedule', epoch)) while still needing two
// independent-looking numbers (start offset, duration). Pure fractional-part
// trick: multiplying by a large prime and dropping the integer part
// decorrelates from the original value without any extra entropy source.
function secondaryRoll(roll: number): number {
  const scaled = roll * 999_983;
  return scaled - Math.floor(scaled);
}

// Deterministically schedules the NEXT interval for `siteId`, generated at
// `schedulingTick` (either the first tick() call that ever sees this site
// with no DR history, or the exact tick the previous interval ends —
// tick()'s DR housekeeping below is the only caller). `startTick` is always
// >= schedulingTick + minLeadTicks (the telegraph guarantee — task-B2.2-
// brief.md: "≥1h telegraphed; stored ahead so UI can warn"), and always <
// schedulingTick + meanIntervalTicks, so the mean start-to-start gap across
// many intervals is meanIntervalTicks. Because a site only ever has its
// NEXT interval scheduled once the current one has fully ended (or, at
// bootstrap, none yet exists), successive intervals never overlap by
// construction — no explicit overlap check is needed.
function scheduleNextDrInterval(seed: string, siteId: SiteId, schedulingTick: number): DrInterval {
  const { meanIntervalTicks, minLeadTicks, durationTicks, curtailFraction, paymentCentsPerMWhAvoided } = BALANCE.dr;
  const roll = hashRoll(seed, siteId, 'dr-schedule', schedulingTick);

  const startTick = schedulingTick + minLeadTicks + Math.floor(roll * (meanIntervalTicks - minLeadTicks));
  const duration = durationTicks.min + Math.floor(secondaryRoll(roll) * (durationTicks.max - durationTicks.min));

  return {
    id: `dr-${siteId}-${String(schedulingTick)}`,
    siteId,
    startTick,
    durationTicks: duration,
    curtailFraction,
    paymentCentsPerMWhAvoided,
  };
}

// Sum of UNCURTAILED ("would have run") placement draw at this site over
// [interval.startTick, interval.startTick + interval.durationTicks), in
// MW-ticks — same cycles + remainder exact-aggregate technique as
// advanceContinuous's own billing loop below (task-B2.2-brief.md: "same
// exact-aggregate math as billing"). Steady-state assumption: the
// placement/rack/row set and each row's trip status are read once from
// ctx.prevState and from `state.rowDraw` (as of the interval's END, when
// this is called) and held fixed for the whole interval — the identical
// simplification advanceContinuous's own file-level comment documents for
// a jump of arbitrary length; a DR interval is capped at 7200 ticks (2h),
// far short of anything that would make the assumption suspect.
function avoidedMWTicksForSite(state: PowerState, ctx: TickContext, interval: DrInterval): number {
  const { startTick } = interval;
  const totalTicks = interval.durationTicks;
  let totalRawMWTicks = 0;

  for (const placement of ctx.selectors.contracts.selectActivePlacements(ctx.prevState)) {
    if (placement.suspended) continue;
    const rack = ctx.selectors.assets.selectRack(ctx.prevState, placement.rackId);
    if (!rack || !rack.online || rack.location.kind !== 'slot') continue;
    const row = ctx.selectors.topology.selectRowForSlot(ctx.prevState, rack.location.slotId);
    if (!row) continue;
    if (ctx.selectors.topology.selectSiteForRoom(ctx.prevState, row.roomId) !== interval.siteId) continue;
    if (state.rowDraw[row.id]?.breakerTripped) continue; // tripped for the whole interval — drew 0 either way

    let oneCycleMW = 0;
    for (let i = 0; i < PATTERN_CYCLE_TICKS; i++) {
      oneCycleMW += baseDrawMW(ctx, placement.id, startTick + i);
    }

    const fullCycles = Math.floor(totalTicks / PATTERN_CYCLE_TICKS);
    const remainderTicks = totalTicks % PATTERN_CYCLE_TICKS;
    let remainderMW = 0;
    for (let i = 0; i < remainderTicks; i++) {
      remainderMW += baseDrawMW(ctx, placement.id, startTick + i);
    }

    totalRawMWTicks += oneCycleMW * fullCycles + remainderMW;
  }

  return totalRawMWTicks * interval.curtailFraction;
}

// avoided MWh × paymentCentsPerMWhAvoided, rounded to the nearest cent
// (economy.applyEvent credits event.amountCents verbatim as integer cents —
// global-constraints.md's "integer cents" rule applies at the event
// boundary, unlike energyBilledCents, which stays an unrounded running
// total for exactness across many small additions).
function drPaymentCents(state: PowerState, ctx: TickContext, interval: DrInterval): number {
  const avoidedMWh = avoidedMWTicksForSite(state, ctx, interval) / 3600;
  return Math.round(avoidedMWh * interval.paymentCentsPerMWhAvoided);
}

export const powerRealModule: DomainModule<PowerState> = {
  initial: initialPowerState,

  // Per-row IT draw (pattern × jitter × surge), breaker trips, site
  // brownouts, and continuous $80/MWh billing — all from one pass over
  // every site's rooms/rows (task-T2.2-brief.md).
  tick(state, ctx) {
    const siteIds = ctx.selectors.topology.selectAllSiteIds(ctx.prevState);
    // No sites at all (e.g. the all-stub fixture) — nothing to compute,
    // same identity-when-unchanged convention as verdigris's real module.
    if (siteIds.length === 0) return { state, events: [] };

    const events: DomainEvent[] = [];
    const nextRowDraw: Record<RowId, RowPower> = {};
    const nextFacilityDraw: Record<RoomId, number> = {};
    const nextSurges: SurgeWindow[] = [];
    const existingSurgeByPlacement = new Map(state.surges.map((w) => [w.placementId, w] as const));
    const nextSiteBrownoutUntilTick: Record<SiteId, number> = { ...state.siteBrownoutUntilTick };
    const nextDrCurtailment: DrInterval[] = [];

    let energyDeltaCents = 0;
    // Same rate for every row/facility this pass — they all bill for the
    // same single tick (task-B2.1-brief.md's rate(tick), §3.4).
    const centsPerMWTick = centsPerMWTickAt(ctx.tick);

    for (const siteId of siteIds) {
      const feedCapacityMW = ctx.selectors.power.selectSiteFeedCapacityMW(ctx.prevState, siteId);
      let siteMW = 0;

      for (const roomId of ctx.selectors.power.selectRoomIdsForSite(ctx.prevState, siteId)) {
        for (const row of ctx.selectors.topology.selectRowsInRoom(ctx.prevState, roomId)) {
          const wasTripped = state.rowDraw[row.id]?.breakerTripped ?? false;

          if (wasTripped) {
            const automationEnabled = ctx.selectors.verdigris.selectAutomationEnabled(ctx.prevState, siteId);

            if (!automationEnabled) {
              // Tier < 3: fully manual (alpha's original behavior,
              // untouched) — an open breaker draws nothing until a
              // player-issued breaker.reset.
              nextRowDraw[row.id] = { instantaneousMW: 0, breakerTripped: true };
              continue;
            }

            // Beta B2.3 (§3.4/§3.10, closes the alpha's recorded T2.2
            // deferral): Orchestration (verdigris tier >= 3) auto-restarts
            // this row's placements one per BALANCE.surge.durationTicks
            // window, staggered so the row's projected draw never re-trips
            // the breaker. Reuses `state.surges` itself as the "already
            // restarted this recovery" tracking set — no new PowerState
            // field, so no save migration is needed (global-constraints.md's
            // migration table doesn't list this task). A restarted
            // placement's entry is pushed exactly like any other fresh
            // restart in this file (applyAction's manual reset below, the
            // normal per-row loop above) — dropped only by not being
            // re-pushed, which for a still-tripped row only happens if the
            // placement stops being a candidate at all (its rack goes
            // offline, or the underlying contract/placement is gone).
            const candidates = rowRestartCandidates(ctx, row);

            // Fix round 1 (reviewer-caught bug): on the very tick a row
            // NATURALLY trips, the plain per-placement loop below pushes a
            // fresh/continuing SurgeWindow entry for EVERY one of its
            // placements BEFORE `breakerTripped` is even computed — so on
            // the very next tick (the first observation of `wasTripped`,
            // right here), `existingSurgeByPlacement` still holds an entry
            // for every candidate, none of which represents a genuine
            // restart. Naively trusting presence-in-surges as "already
            // restored" would count all of them at once, admit nothing
            // further, and recommit the exact over-limit draw that just
            // tripped the breaker — zero staggering, zero limit check, one
            // tick after the trip.
            //
            // Detected without any new persisted state (no PowerState field,
            // no migration): this branch's own admission gate guarantees a
            // COMMITTED `instantaneousMW` is never > row.breakerLimitMW once
            // recovery has taken any action at all on this trip episode
            // (every admission below is checked against the limit before
            // being committed) — so `state.rowDraw[row.id]` still holding an
            // over-limit value is unambiguous proof recovery hasn't
            // processed this episode yet, and every existing surge entry
            // for this row's candidates must be a pre-trip leftover, not
            // evidence of a genuine restart. (Considered instead not
            // pushing the trip tick's own entries into nextSurges below —
            // but that would change the trip tick's OWN surge-window
            // behavior, which predates this task and has its own passing
            // alpha test/comment ["the tripping tick itself still walked
            // placements... so a surge window opens same as any other fresh
            // start"] — this guard leaves that alone and only changes how
            // THIS branch interprets what it finds.)
            //
            // Fix round 2 adjudication (ACCEPT AS INTENDED, not a bug): this
            // same guard also fires mid-recovery if the ALREADY-restored
            // subset's own pattern-cycled draw (§3.1's periodic
            // patterns.inference/batch/etc — nothing to do with a NEW
            // admission) drifts back above the limit on its own — e.g. a
            // placement admitted during a pattern trough later drawing more
            // once the cycle rises, with no new candidate involved at all.
            // When that happens, this guard reads the resulting over-limit
            // `instantaneousMW` exactly like a fresh trip's leftover state,
            // wipes `restoredIds`, and re-staggers the WHOLE row from
            // scratch (shedding to at most one admission next tick, and to
            // zero for as long as the drifted-up load keeps rejecting the
            // first candidate). This is intentional, not a flap to
            // suppress: it's load-shedding on a row that is, right now,
            // genuinely over its limit — the conservative direction. The
            // alternative (an episode-scoped signal immune to this kind of
            // drift, e.g. persisted "trip episode start tick" state) would
            // keep recommitting that same over-limit set unconditionally
            // every tick instead, which is strictly worse: it never sheds
            // load and never re-checks the limit until the NEXT genuinely
            // new admission. Recovery still converges once the pattern
            // dips back under the limit (power.test.ts's mid-recovery
            // drift-flap stress test proves this end to end against the
            // real pattern machinery, not a hand-computed shortcut).
            const recoveryAlreadyUnderway = (state.rowDraw[row.id]?.instantaneousMW ?? 0) <= row.breakerLimitMW;
            const restoredIds = recoveryAlreadyUnderway ? candidates.filter((id) => existingSurgeByPlacement.has(id)) : [];
            const restoredSet = new Set(restoredIds);
            const pending = candidates.filter((id) => !restoredSet.has(id));

            // Gate: a full surge window must elapse after the LAST admission
            // before the next one is considered — except the very first,
            // which is eligible immediately ("restart begins next tick",
            // brief: the very next tick() call that observes this row
            // tripped under tier-3 automation IS that first opportunity).
            let lastRestartTick: number | null = null;
            for (const id of restoredIds) {
              const startedAtTick = existingSurgeByPlacement.get(id)?.startedAtTick;
              if (startedAtTick !== undefined && (lastRestartTick === null || startedAtTick > lastRestartTick)) {
                lastRestartTick = startedAtTick;
              }
            }
            const eligible = pending.length > 0 && (lastRestartTick === null || ctx.tick >= lastRestartTick + SURGE_DURATION_TICKS);

            let admitted: PlacementId | null = null;
            const candidate = eligible ? pending[0] : undefined;
            if (candidate !== undefined) {
              // Conservative admission check (recorded decision,
              // task-B2.3-brief.md): projected with the UNSCALED draw (surge
              // multiplier on the FULL, DR-uncurtailed draw) for every
              // placement that would be drawing right after this one joins —
              // already-restored placements at their own real (possibly no
              // longer surging) state, plus the candidate freshly surging.
              // Using the actual (possibly DR-curtailed) draw here would
              // under-project during an active DR interval and could exceed
              // the limit the instant that interval ends and draw unscales
              // back to full — see unscaledRestartDrawMW's own comment.
              let projected = 0;
              for (const id of restoredIds) {
                const startedAtTick = existingSurgeByPlacement.get(id)?.startedAtTick ?? ctx.tick;
                const surging = ctx.tick - startedAtTick < SURGE_DURATION_TICKS;
                projected += unscaledRestartDrawMW(ctx, id, ctx.tick, surging);
              }
              projected += unscaledRestartDrawMW(ctx, candidate, ctx.tick, true); // freshly restarting -> always surging
              if (projected <= row.breakerLimitMW) admitted = candidate;
            }

            const activeIds = admitted === null ? restoredIds : [...restoredIds, admitted];

            let rowMW = 0;
            for (const id of activeIds) {
              const startedAtTick = id === admitted ? ctx.tick : (existingSurgeByPlacement.get(id)?.startedAtTick ?? ctx.tick);
              const surging = ctx.tick - startedAtTick < SURGE_DURATION_TICKS;
              nextSurges.push({ placementId: id, startedAtTick });
              rowMW += placementDrawMW(state, ctx, id, siteId, ctx.tick, surging);
            }

            const fullyRestored = activeIds.length === candidates.length;
            nextRowDraw[row.id] = { instantaneousMW: rowMW, breakerTripped: !fullyRestored };
            siteMW += rowMW;
            energyDeltaCents += rowMW * centsPerMWTick;
            if (fullyRestored) events.push(...breakerResetEvents(row.id));

            continue;
          }

          let rowMW = 0;
          for (const placementId of rowPlacements(ctx, row)) {
            // An entry is kept alive for as long as the placement is
            // continuously drawing (started/restarted at `startedAtTick`,
            // never re-stamped while still visited every tick) — "is it
            // CURRENTLY surging" is the derived `elapsed < 5` check below,
            // not "does an entry exist". Using existence-alone as the
            // surging signal was the original (buggy) design: dropping the
            // entry the instant its 5-tick window elapsed made the very
            // next tick misread "no entry" as "brand new start" and
            // re-open a surge forever for any steady-state placement. An
            // entry is only ever dropped by NOT being re-pushed here,
            // which only happens when this tick's placement loop doesn't
            // visit it at all (suspended, rack offline, or row tripped) —
            // exactly the "restart" trigger the surge is meant to model.
            const existing = existingSurgeByPlacement.get(placementId);
            const startedAtTick = existing?.startedAtTick ?? ctx.tick;
            const surging = ctx.tick - startedAtTick < SURGE_DURATION_TICKS;
            nextSurges.push({ placementId, startedAtTick });
            rowMW += placementDrawMW(state, ctx, placementId, siteId, ctx.tick, surging);
          }

          const breakerTripped = rowMW > row.breakerLimitMW;
          nextRowDraw[row.id] = { instantaneousMW: rowMW, breakerTripped };
          siteMW += rowMW;
          energyDeltaCents += rowMW * centsPerMWTick;

          if (breakerTripped) events.push(breakerTrippedIncident(ctx, siteId, row.id));
        }

        // Facility (cooling equipment) draw: alpha models it as the room's
        // installed online cooling capacity 1:1 (no separate per-unit power
        // rating exists anywhere in the schema) — recomputed fresh every
        // tick from assets' live online/offline state, same as IT draw.
        const facilityMW = ctx.selectors.assets.selectCoolingCapacityMW(ctx.prevState, roomId);
        nextFacilityDraw[roomId] = facilityMW;
        siteMW += facilityMW;
        energyDeltaCents += facilityMW * centsPerMWTick;
      }

      // A brownout, once started, runs its fixed 60-tick course untouched
      // (task-T2.2-brief.md: "lasts exactly 60 ticks") — only a site that
      // is NOT currently browned out gets (re-)evaluated against feed
      // capacity. On the exact tick a prior window expires (review round 1
      // fix), the paired incident.resolved fires exactly once — resolved
      // is always emitted before any new incident.recorded, never the
      // reverse (resolve-then-reopen), so a still-overdrawn site closes
      // out the old incident and opens a fresh one in the same depth-1
      // array rather than silently orphaning the resolved pairing.
      const priorUntil = state.siteBrownoutUntilTick[siteId] ?? 0;
      const currentlyBrownedOut = ctx.tick < priorUntil;
      if (!currentlyBrownedOut) {
        const justExpired = priorUntil > 0;
        const stillOverdrawn = siteMW > feedCapacityMW;

        if (justExpired) events.push(brownoutResolvedIncident(siteId));

        if (stillOverdrawn) {
          nextSiteBrownoutUntilTick[siteId] = ctx.tick + BROWNOUT_DURATION_TICKS;
          events.push(brownoutIncident(ctx, siteId));
        } else if (justExpired) {
          // Explicitly clear — leaving the stale `priorUntil` in place
          // would make every future tick re-read `justExpired: true` and
          // re-emit incident.resolved forever.
          nextSiteBrownoutUntilTick[siteId] = 0;
        }
      }

      // §3.4 demand response scheduling/payment (task-B2.2-brief.md).
      // Invariant: at most one entry per site in state.drCurtailment (see
      // PowerState's own comment) — either this site has none yet (never
      // seen before this exact tick() call: bootstrap its first interval),
      // or it has exactly one, which is either still pending/active (carry
      // forward unchanged) or has just ended THIS tick (pay for the avoided
      // energy, then immediately schedule the next one in the same pass —
      // no tick where the site has zero scheduled intervals, so the
      // telegraph guarantee never has a gap).
      const existingInterval = state.drCurtailment.find((iv) => iv.siteId === siteId);
      if (!existingInterval) {
        nextDrCurtailment.push(scheduleNextDrInterval(ctx.prevState.meta.seed, siteId, ctx.tick));
      } else if (ctx.tick >= existingInterval.startTick + existingInterval.durationTicks) {
        const amountCents = drPaymentCents(state, ctx, existingInterval);
        events.push({ kind: 'economy.drPaymentEarned', siteId, amountCents });
        nextDrCurtailment.push(scheduleNextDrInterval(ctx.prevState.meta.seed, siteId, ctx.tick));
      } else {
        nextDrCurtailment.push(existingInterval);
      }
    }

    const nextState: PowerState = {
      rowDraw: nextRowDraw,
      facilityDraw: nextFacilityDraw,
      siteBrownoutUntilTick: nextSiteBrownoutUntilTick,
      surges: nextSurges,
      energyBilledCents: state.energyBilledCents + energyDeltaCents,
      drCurtailment: nextDrCurtailment,
    };
    return { state: nextState, events };
  },

  // breaker.reset (player action, arch §2.10 auto-clear row): rejected
  // while restarting every row placement at once (worst-case simultaneous
  // surge) would immediately exceed the breaker limit again; otherwise
  // clears the trip, seeds a fresh surge window per placement (a reset is a
  // restart — the same start/restart trigger tick() itself uses), and
  // emits the power.breakerReset + incident.resolved sibling pair.
  //
  // task-BI0 (recorded decision, closes B2.3 review's deferred finding):
  // the admission CHECK below is projected with the UNSCALED draw (surge
  // multiplier on the FULL, DR-uncurtailed draw), aligned with the tier-3
  // staggered auto-restart's own conservative rule above
  // (unscaledRestartDrawMW's comment: using the actual, possibly
  // DR-curtailed draw would under-project during an active DR interval and
  // could exceed the limit the instant that interval ends and draw
  // unscales back to full) — one rule, reused, rather than manual reset
  // silently staying on the looser scaled projection B2.3 left it with. The
  // COMMITTED instantaneousMW is still the real (possibly curtailed)
  // placementDrawMW, exactly like the auto-restart path's own `rowMW`.
  applyAction(state, action, ctx) {
    if (action.kind !== 'breaker.reset') return { state, events: [] };
    const { rowId } = action;

    const current = state.rowDraw[rowId];
    if (!current?.breakerTripped) return { state, events: [] }; // nothing to reset

    const row = ctx.selectors.power.selectRowById(ctx.prevState, rowId);
    if (!row) return { state, events: [] };

    const siteId = siteOfRow(ctx, row);
    const restarting = rowPlacements(ctx, row);
    let projectedMW = 0; // real, possibly DR-curtailed draw — what gets COMMITTED if admitted
    let projectedUnscaledMW = 0; // conservative, DR-uncurtailed draw — the ADMISSION check
    for (const placementId of restarting) {
      projectedMW += placementDrawMW(state, ctx, placementId, siteId, ctx.tick, true); // every placement restarts surging together
      projectedUnscaledMW += unscaledRestartDrawMW(ctx, placementId, ctx.tick, true);
    }

    if (projectedUnscaledMW > row.breakerLimitMW) {
      return { state, events: [] }; // would immediately re-trip once DR (if any) ends — reject
    }

    const preservedSurges = state.surges.filter((w) => !restarting.includes(w.placementId));
    const freshSurges: SurgeWindow[] = restarting.map((placementId) => ({ placementId, startedAtTick: ctx.tick }));

    const nextState: PowerState = {
      ...state,
      rowDraw: { ...state.rowDraw, [rowId]: { instantaneousMW: projectedMW, breakerTripped: false } },
      surges: [...preservedSurges, ...freshSurges],
    };

    return { state: nextState, events: breakerResetEvents(rowId) };
  },

  // power.rackDrawZeroed (arch §2.10 "Rack fails" row): a same-tick
  // correction. assets.tick() and power.tick() both read the identical
  // frozen ctx.prevState this tick, so a rack failing THIS tick isn't
  // visible to power's own tick() pass (that only lands in
  // ctx.prevState.assets next tick) — this settle-pass event zeroes that
  // one rack's already-computed contribution to its row's instantaneousMW
  // now, recomputed the identical way tick() derived it (same placement/
  // jitter/surge inputs), so it's an exact subtraction, not an estimate.
  applyEvent(state, event, ctx) {
    if (event.kind !== 'power.rackDrawZeroed') return { state, events: [] };

    const rack = ctx.selectors.assets.selectRack(ctx.prevState, event.rackId);
    if (rack?.location.kind !== 'slot') return { state, events: [] };

    const row = ctx.selectors.topology.selectRowForSlot(ctx.prevState, rack.location.slotId);
    if (!row) return { state, events: [] };

    const current = state.rowDraw[row.id];
    if (!current) return { state, events: [] };

    const siteId = siteOfRow(ctx, row);
    let rackMW = 0;
    for (const placement of ctx.selectors.contracts.selectPlacementsForRack(ctx.prevState, event.rackId)) {
      if (placement.suspended) continue;
      const isSurging = state.surges.some(
        (w) => w.placementId === placement.id && ctx.tick - w.startedAtTick < SURGE_DURATION_TICKS,
      );
      rackMW += placementDrawMW(state, ctx, placement.id, siteId, ctx.tick, isSurging);
    }
    if (rackMW <= 0) return { state, events: [] };

    const zeroedMW = Math.max(0, current.instantaneousMW - rackMW);
    const nextRowDraw: Record<RowId, RowPower> = { ...state.rowDraw, [row.id]: { ...current, instantaneousMW: zeroedMW } };
    return { state: { ...state, rowDraw: nextRowDraw }, events: [] };
  },

  // Earliest of: any surge window's 5-tick expiry, any active brownout's
  // expiry, or any DR interval's START or END — the next tick something in
  // this domain's state actually changes on its own (task-T2.2-brief.md; DR
  // added task-B2.2-brief.md). Uses the same dueTick+1 convention as
  // contracts.ts's own nextScheduledEventTick (see that file's comment for
  // the full rationale): catchup.ts's event-jump loop calls tick() with
  // ctx.tick = toTick − 1, so returning the boundary verbatim would land
  // tick() one tick short of it actually firing.
  //
  // task-BI0 (reverts B2.2's end-only workaround): with `now` widening,
  // BOTH startTick+1 and startTick+durationTicks+1 are reported for the
  // same still-present interval, each filtered to `> now` independently
  // before the min. B2.2's original problem was that this function had no
  // "now" — Math.min(...) over an UNFILTERED candidate set always picked
  // the structurally-smaller startTick+1 even once catch-up's `from` had
  // long passed it, permanently masking the still-pending end candidate for
  // the interval's whole active duration (verified experimentally: a real
  // catchUp() spanning a full DR interval never called tick() at its
  // endTick at all, continuously draining straight through it — the
  // payment never fired). Filtering each candidate to `> now` here fixes it
  // at the source: once `now` passes startTick+1, that candidate is simply
  // excluded, and the end candidate is the one Math.min sees. This also
  // restores the start candidate's own purpose (design §3.2: catch-up
  // should wake at an interval's start, not just its end) — surge/surge and
  // a real catchUp() test now assert both directly.
  nextScheduledEventTick(state, now) {
    const candidates: number[] = [];
    for (const window of state.surges) candidates.push(window.startedAtTick + SURGE_DURATION_TICKS);
    for (const until of Object.values(state.siteBrownoutUntilTick)) {
      if (until > 0) candidates.push(until);
    }
    for (const interval of state.drCurtailment) {
      candidates.push(interval.startTick + 1);
      candidates.push(interval.startTick + interval.durationTicks + 1);
    }
    const live = candidates.filter((c) => c > now);
    return live.length === 0 ? null : Math.min(...live);
  },

  // Exact per-60-tick-cycle energy aggregate per placement × elapsed full
  // cycles + a remainder-tick sum (task-T2.2-brief.md step 2), now layered
  // with §3.4 time-of-day pricing (task-B2.1-brief.md): the 60-tick
  // placement-pattern cycle and the 86400-tick day-rate cycle are both
  // periodic, so [fromTick, toTick) is first split into hour-aligned
  // `todSegments` (each a constant rate), and within each segment the
  // existing cycles+remainder trick computes that segment's exact MW-tick
  // total — never an averaged rate across the whole span. Still scoped to
  // ENERGY BILLING ONLY (the §3.2 coarse≡fine exactness guarantee this task
  // is tested against is specifically about energyBilledCents). Assumes
  // steady state for the whole [fromTick, toTick) jump: the placement/rack/
  // row set, trip status, and cooling-unit online set are all read once
  // from ctx.prevState and held fixed — no surge/trip/brownout transition
  // is simulated mid-jump, and rowDraw/facilityDraw/surges/
  // siteBrownoutUntilTick are left exactly as tick() last computed them
  // until the next real tick() call refreshes them. A brand-new 5-tick
  // surge transient landing inside a multi-thousand-tick offline jump is
  // immaterial to the billed total at cent precision.
  advanceContinuous(state, fromTick, toTick, ctx) {
    if (toTick <= fromTick) return state;
    let energyDeltaCents = 0;

    for (const placement of ctx.selectors.contracts.selectActivePlacements(ctx.prevState)) {
      if (placement.suspended) continue;
      const rack = ctx.selectors.assets.selectRack(ctx.prevState, placement.rackId);
      if (!rack || !rack.online || rack.location.kind !== 'slot') continue;
      const row = ctx.selectors.topology.selectRowForSlot(ctx.prevState, rack.location.slotId);
      if (!row) continue;
      if (state.rowDraw[row.id]?.breakerTripped) continue; // tripped for the whole jump — draws 0

      // Per-site: ToD hour-bands further split by this site's (at most one)
      // DR window (task-B2.2-brief.md) — O(hours spanned), never O(ticks).
      // task-BI0 (B4.4 review finding): the cycles+remainder integration
      // itself now lives in exactPeriodicEnergyCentsOverSegments, shared
      // verbatim with selectors/power.ts's selectExactPowerCostCentsForRange
      // — see that function's own comment for the full rationale.
      const siteId = ctx.selectors.topology.selectSiteForRoom(ctx.prevState, row.roomId);
      const segments = billingSegmentsForSite(fromTick, toTick, state.drCurtailment, siteId);
      const drawMWAt = (tick: number) => baseDrawMW(ctx, placement.id, tick);
      energyDeltaCents += exactPeriodicEnergyCentsOverSegments(fromTick, toTick, segments, drawMWAt);
    }

    // Facility draw is constant for the whole jump (no cooling-unit online/
    // offline transition modeled mid-jump) — no cycle math needed, just the
    // per-segment rate × segment length. DR never curtails facility draw
    // (task-B2.2-brief.md: placement draw only), so this stays on the plain
    // ToD-only segments, shared across every site/room. task-BI0: shared
    // facilityEnergyCentsOverSegments helper, same rationale as above.
    const facilitySegments = todSegments(fromTick, toTick);
    for (const siteId of ctx.selectors.topology.selectAllSiteIds(ctx.prevState)) {
      for (const roomId of ctx.selectors.power.selectRoomIdsForSite(ctx.prevState, siteId)) {
        const facilityMW = ctx.selectors.assets.selectCoolingCapacityMW(ctx.prevState, roomId);
        if (facilityMW === 0) continue;
        energyDeltaCents += facilityEnergyCentsOverSegments(facilitySegments, facilityMW);
      }
    }

    if (energyDeltaCents === 0) return state; // identity-when-unchanged, same convention as tick()
    return { ...state, energyBilledCents: state.energyBilledCents + energyDeltaCents };
  },
};
