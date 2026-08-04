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

export interface RowPower {
  instantaneousMW: number;
  breakerTripped: boolean;
}

// 115% draw for 5 ticks opens a surge window (§3.4).
export interface SurgeWindow {
  placementId: PlacementId;
  startedAtTick: number;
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
  drCurtailment: never[]; // type-real, always empty in alpha (arch §6 / global-constraints.md: flat $80/MWh, no DR)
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
// $/MWh -> cents per MW drawn for exactly 1 tick (1 tick = 1 sim second, arch §3.1).
const CENTS_PER_MW_TICK = BALANCE.powerRateCentsPerMWh / 3600;
// Both BALANCE.patterns.inference/batch are 60-element cycles.
const PATTERN_CYCLE_TICKS = 60;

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
// tick. Range [1 - amplitude, 1 + amplitude] around 1.0.
function jitterMultiplier(seed: string, placementId: PlacementId): number {
  const roll = hashRoll(seed, placementId, 'jitter', 0); // [0, 1)
  return 1 + (roll * 2 - 1) * BALANCE.contractJitter;
}

// Pattern step × maxDrawMW (via contracts' own frozen selector, which
// deliberately omits jitter, task-T4.1-brief.md) × this placement's fixed
// jitter × the surge multiplier if `surging`. The one function both tick()
// and advanceContinuous() route every placement's instantaneous draw
// through, so the two stay provably in lockstep for the same inputs.
function placementDrawMW(ctx: TickContext, placementId: PlacementId, tick: number, surging: boolean): number {
  const base = ctx.selectors.contracts.selectPlacementDrawMW(ctx.prevState, placementId, tick);
  const jitter = jitterMultiplier(ctx.prevState.meta.seed, placementId);
  return base * jitter * (surging ? SURGE_MULTIPLIER : 1);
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

function breakerTrippedIncident(ctx: TickContext, siteId: SiteId, rowId: RowId): DomainEvent {
  return { kind: 'incident.recorded', siteId, incidentKind: 'breaker.tripped', severity: 'warn', refId: rowId, atTick: ctx.tick };
}

function brownoutIncident(ctx: TickContext, siteId: SiteId): DomainEvent {
  return { kind: 'incident.recorded', siteId, incidentKind: 'power.brownout', severity: 'warn', refId: siteId, atTick: ctx.tick };
}

function brownoutResolvedIncident(siteId: SiteId): DomainEvent {
  return { kind: 'incident.resolved', incidentKind: 'power.brownout', refId: siteId };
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

    let energyDeltaCents = 0;

    for (const siteId of siteIds) {
      const feedCapacityMW = ctx.selectors.power.selectSiteFeedCapacityMW(ctx.prevState, siteId);
      let siteMW = 0;

      for (const roomId of ctx.selectors.power.selectRoomIdsForSite(ctx.prevState, siteId)) {
        for (const row of ctx.selectors.topology.selectRowsInRoom(ctx.prevState, roomId)) {
          const wasTripped = state.rowDraw[row.id]?.breakerTripped ?? false;

          if (wasTripped) {
            // An open breaker draws nothing — every row placement's draw
            // stays suspended at 0 until a manual breaker.reset (§3.4;
            // Orchestration's auto-staggered-restart, design §3.4/§3.10, is
            // deferred to Beta with Orchestration itself — task-T2.2-brief.md
            // recorded decision: it adds no state/action shape to the save
            // schema, purely tick behavior, so deferral carries no migration
            // risk and R15's types-real-from-day-one rule isn't implicated).
            nextRowDraw[row.id] = { instantaneousMW: 0, breakerTripped: true };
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
            rowMW += placementDrawMW(ctx, placementId, ctx.tick, surging);
          }

          const breakerTripped = rowMW > row.breakerLimitMW;
          nextRowDraw[row.id] = { instantaneousMW: rowMW, breakerTripped };
          siteMW += rowMW;
          energyDeltaCents += rowMW * CENTS_PER_MW_TICK;

          if (breakerTripped) events.push(breakerTrippedIncident(ctx, siteId, row.id));
        }

        // Facility (cooling equipment) draw: alpha models it as the room's
        // installed online cooling capacity 1:1 (no separate per-unit power
        // rating exists anywhere in the schema) — recomputed fresh every
        // tick from assets' live online/offline state, same as IT draw.
        const facilityMW = ctx.selectors.assets.selectCoolingCapacityMW(ctx.prevState, roomId);
        nextFacilityDraw[roomId] = facilityMW;
        siteMW += facilityMW;
        energyDeltaCents += facilityMW * CENTS_PER_MW_TICK;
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
    }

    const nextState: PowerState = {
      rowDraw: nextRowDraw,
      facilityDraw: nextFacilityDraw,
      siteBrownoutUntilTick: nextSiteBrownoutUntilTick,
      surges: nextSurges,
      energyBilledCents: state.energyBilledCents + energyDeltaCents,
      drCurtailment: [],
    };
    return { state: nextState, events };
  },

  // breaker.reset (player action, arch §2.10 auto-clear row): rejected
  // while restarting every row placement at once (worst-case simultaneous
  // surge) would immediately exceed the breaker limit again; otherwise
  // clears the trip, seeds a fresh surge window per placement (a reset is a
  // restart — the same start/restart trigger tick() itself uses), and
  // emits the power.breakerReset + incident.resolved sibling pair.
  applyAction(state, action, ctx) {
    if (action.kind !== 'breaker.reset') return { state, events: [] };
    const { rowId } = action;

    const current = state.rowDraw[rowId];
    if (!current?.breakerTripped) return { state, events: [] }; // nothing to reset

    const row = ctx.selectors.power.selectRowById(ctx.prevState, rowId);
    if (!row) return { state, events: [] };

    const restarting = rowPlacements(ctx, row);
    let projectedMW = 0;
    for (const placementId of restarting) {
      projectedMW += placementDrawMW(ctx, placementId, ctx.tick, true); // every placement restarts surging together
    }

    if (projectedMW > row.breakerLimitMW) {
      return { state, events: [] }; // would immediately re-trip — reject
    }

    const preservedSurges = state.surges.filter((w) => !restarting.includes(w.placementId));
    const freshSurges: SurgeWindow[] = restarting.map((placementId) => ({ placementId, startedAtTick: ctx.tick }));

    const nextState: PowerState = {
      ...state,
      rowDraw: { ...state.rowDraw, [rowId]: { instantaneousMW: projectedMW, breakerTripped: false } },
      surges: [...preservedSurges, ...freshSurges],
    };

    const events: DomainEvent[] = [
      { kind: 'power.breakerReset', rowId },
      { kind: 'incident.resolved', incidentKind: 'breaker.tripped', refId: rowId },
    ];
    return { state: nextState, events };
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

    let rackMW = 0;
    for (const placement of ctx.selectors.contracts.selectPlacementsForRack(ctx.prevState, event.rackId)) {
      if (placement.suspended) continue;
      const isSurging = state.surges.some(
        (w) => w.placementId === placement.id && ctx.tick - w.startedAtTick < SURGE_DURATION_TICKS,
      );
      rackMW += placementDrawMW(ctx, placement.id, ctx.tick, isSurging);
    }
    if (rackMW <= 0) return { state, events: [] };

    const zeroedMW = Math.max(0, current.instantaneousMW - rackMW);
    const nextRowDraw: Record<RowId, RowPower> = { ...state.rowDraw, [row.id]: { ...current, instantaneousMW: zeroedMW } };
    return { state: { ...state, rowDraw: nextRowDraw }, events: [] };
  },

  // Earliest of: any surge window's 5-tick expiry, or any active brownout's
  // expiry — the next tick something in this domain's state actually
  // changes on its own (task-T2.2-brief.md).
  nextScheduledEventTick(state) {
    const candidates: number[] = [];
    for (const window of state.surges) candidates.push(window.startedAtTick + SURGE_DURATION_TICKS);
    for (const until of Object.values(state.siteBrownoutUntilTick)) {
      if (until > 0) candidates.push(until);
    }
    return candidates.length === 0 ? null : Math.min(...candidates);
  },

  // Exact per-60-tick-cycle energy aggregate per placement × elapsed full
  // cycles + a remainder-tick sum (task-T2.2-brief.md step 2) — scoped to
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
    const totalTicks = toTick - fromTick;
    let energyDeltaCents = 0;

    for (const placement of ctx.selectors.contracts.selectActivePlacements(ctx.prevState)) {
      if (placement.suspended) continue;
      const rack = ctx.selectors.assets.selectRack(ctx.prevState, placement.rackId);
      if (!rack || !rack.online || rack.location.kind !== 'slot') continue;
      const row = ctx.selectors.topology.selectRowForSlot(ctx.prevState, rack.location.slotId);
      if (!row) continue;
      if (state.rowDraw[row.id]?.breakerTripped) continue; // tripped for the whole jump — draws 0

      let oneCycleMW = 0;
      for (let i = 0; i < PATTERN_CYCLE_TICKS; i++) {
        oneCycleMW += placementDrawMW(ctx, placement.id, fromTick + i, false);
      }
      const fullCycles = Math.floor(totalTicks / PATTERN_CYCLE_TICKS);
      const remainderTicks = totalTicks % PATTERN_CYCLE_TICKS;
      let remainderMW = 0;
      for (let i = 0; i < remainderTicks; i++) {
        remainderMW += placementDrawMW(ctx, placement.id, fromTick + i, false);
      }
      energyDeltaCents += (oneCycleMW * fullCycles + remainderMW) * CENTS_PER_MW_TICK;
    }

    // Facility draw is constant for the whole jump (no cooling-unit online/
    // offline transition modeled mid-jump) — exact, no cycle math needed.
    for (const siteId of ctx.selectors.topology.selectAllSiteIds(ctx.prevState)) {
      for (const roomId of ctx.selectors.power.selectRoomIdsForSite(ctx.prevState, siteId)) {
        const facilityMW = ctx.selectors.assets.selectCoolingCapacityMW(ctx.prevState, roomId);
        energyDeltaCents += facilityMW * CENTS_PER_MW_TICK * totalTicks;
      }
    }

    if (energyDeltaCents === 0) return state; // identity-when-unchanged, same convention as tick()
    return { ...state, energyBilledCents: state.energyBilledCents + energyDeltaCents };
  },
};
