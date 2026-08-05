// Room heat load vs. installed cooling capacity, over-temp hysteresis, and
// facility-overdraw cooling throttle state + reducer (arch §1.2/§3.4).
// task-T2.3-brief.md ships the real shape, fixture, selectors, and
// DomainModule below — swaps stub -> real in reducer.ts's modules registry
// (own-domain registry-line allowance, task-F8-brief.md).
import type { DomainEvent } from '../domain-events';
import type { DomainModule, TickContext } from '../domain-module';
import type { RoomId } from '../ids';

export interface ThermalState {
  roomTempC: Record<RoomId, number>; // ambient 22; rises when heatLoad > capacity×throttle
  overTemp: Record<RoomId, boolean>; // hysteresis: enters >27°C, clears <25°C
  coolingThrottle: Record<RoomId, number>; // 1.0 normal; <1 when facility feed overdrawn (§3.4)
}

export function initialThermalState(): ThermalState {
  return { roomTempC: {}, overTemp: {}, coolingThrottle: {} };
}

// No day-1 action kinds — thermal has no player-facing action in alpha.
export type ThermalAction = never;

// ============================================================================
// Reducer (task-T2.3-brief.md)
// ============================================================================

export const AMBIENT_ROOM_TEMP_C = 22;
export const OVER_TEMP_ENTER_C = 27;
export const OVER_TEMP_CLEAR_C = 25;

// temp += K_TEMP_PER_MW_TICK · (heatLoadMW − cappedCoolingMW), tuned so a
// constant 2 MW deficit crosses the 5°C gap from ambient (22) to the enter
// threshold (27) in ~10 minutes = 600 ticks (task-T2.3-brief.md): 5 / (2 ×
// 600) = 1/240.
const K_TEMP_PER_MW_TICK = 1 / 240;

function nextOverTemp(wasOverTemp: boolean, tempC: number): boolean {
  if (wasOverTemp) return !(tempC < OVER_TEMP_CLEAR_C); // stays over until it drops BELOW 25
  return tempC > OVER_TEMP_ENTER_C; // becomes over only once it exceeds 27
}

// Per-room cooling throttle (review round 1 fix — design §3.4(b)): each
// room has its OWN facility (cooling equipment) power pool
// (Room.facilityFeedCapacityMW, topology.ts), separate from the site's IT
// feed (Site.feedCapacityMW, power's own brownout signal — untouched by
// this) and separate from every row's own breaker (rowDraw is never read
// or written here). If the room's rated (unthrottled) facility draw
// exceeds its own facility feed pool, cooling is throttled proportionally
// — capacityMW / facilityMW — down to whatever fraction of full power the
// pool can actually sustain. Reads power's selectFacilityDraw and this
// file's own selectRoomFacilityFeedCapacityMW (selectors/thermal.ts) —
// ctx.selectors is the only legal cross-domain read (domain-module.ts's
// TickContext doc).
function roomCoolingThrottle(ctx: TickContext, roomId: RoomId): number {
  const facilityMW = ctx.selectors.power.selectFacilityDraw(ctx.prevState, roomId);
  if (facilityMW <= 0) return 1.0;

  const capacityMW = ctx.selectors.thermal.selectRoomFacilityFeedCapacityMW(ctx.prevState, roomId);
  return Math.min(1, Math.max(0, capacityMW / facilityMW));
}

export const thermalRealModule: DomainModule<ThermalState> = {
  initial: initialThermalState,

  // Per-room heat load vs. throttled cooling capacity -> temp integration,
  // over-temp hysteresis transitions (task-T2.3-brief.md).
  tick(state, ctx) {
    const siteIds = ctx.selectors.topology.selectAllSiteIds(ctx.prevState);
    // No sites at all (e.g. the all-stub fixture) — nothing to compute,
    // same identity-when-unchanged convention as verdigris's/power's real modules.
    if (siteIds.length === 0) return { state, events: [] };

    const events: DomainEvent[] = [];
    const nextRoomTempC: Record<RoomId, number> = {};
    const nextOverTempMap: Record<RoomId, boolean> = {};
    const nextCoolingThrottle: Record<RoomId, number> = {};

    for (const siteId of siteIds) {
      for (const roomId of ctx.selectors.power.selectRoomIdsForSite(ctx.prevState, siteId)) {
        const throttle = roomCoolingThrottle(ctx, roomId);
        const heatLoadMW = ctx.selectors.thermal.selectHeatLoadMW(ctx.prevState, roomId);
        const coolingCapacityMW = ctx.selectors.assets.selectCoolingCapacityMW(ctx.prevState, roomId);
        const deficitMW = heatLoadMW - coolingCapacityMW * throttle;

        const prevTempC = state.roomTempC[roomId] ?? AMBIENT_ROOM_TEMP_C;
        const tempC = Math.max(AMBIENT_ROOM_TEMP_C, prevTempC + K_TEMP_PER_MW_TICK * deficitMW);

        const wasOverTemp = state.overTemp[roomId] ?? false;
        const overTemp = nextOverTemp(wasOverTemp, tempC);

        nextRoomTempC[roomId] = tempC;
        nextOverTempMap[roomId] = overTemp;
        nextCoolingThrottle[roomId] = throttle;

        if (overTemp !== wasOverTemp) {
          events.push(overTemp ? { kind: 'thermal.overTempEntered', roomId } : { kind: 'thermal.overTempCleared', roomId });
        }
      }
    }

    return { state: { roomTempC: nextRoomTempC, overTemp: nextOverTempMap, coolingThrottle: nextCoolingThrottle }, events };
  },

  // No player-facing action in alpha (ThermalAction = never).
  applyAction(state) {
    return { state, events: [] };
  },

  // thermal.coolingCapacityAdded (declared/owned in thermal's own domain-
  // events.ts region, task-F6-brief.md): same-tick relief hook for a
  // cooling unit registering mid-tick. The event payload (roomId +
  // coolingUnitId, no ratingMW) doesn't carry the new unit's capacity, so
  // an exact same-tick recompute isn't possible from it alone — the
  // conservative, bounded, testable response is to reset the room's
  // coolingThrottle to 1.0 immediately (new capacity is assumed to relieve
  // whatever throttle pressure was driving) while leaving roomTempC/overTemp
  // untouched (those genuinely need the capacity number, which tick()'s own
  // fresh per-tick read from ctx.selectors.assets will supply starting next
  // tick — the same 1-tick lag every other cross-domain read in this
  // architecture already has).
  applyEvent(state, event) {
    if (event.kind !== 'thermal.coolingCapacityAdded') return { state, events: [] };
    if ((state.coolingThrottle[event.roomId] ?? 1) === 1) return { state, events: [] };
    return { state: { ...state, coolingThrottle: { ...state.coolingThrottle, [event.roomId]: 1 } }, events: [] };
  },

  // The temp/throttle/over-temp state only changes as a function of live
  // draw/capacity, which itself only changes via other domains' ticks —
  // nothing here is a self-scheduled future event.
  nextScheduledEventTick: () => null, // task-BI0: (state, now) contract widened; unused params, always null

  // Closed-form exact for a constant deficit over the whole jump (task-
  // T2.3-brief.md): temp(toTick) = max(AMBIENT, temp(fromTick) + K ×
  // deficit × (toTick − fromTick)) — the same per-tick recurrence tick()
  // uses, but the clamp only needs checking once since a constant deficit
  // moves temp monotonically (never dips back below the floor mid-jump
  // after having been above it, and never rises above it after having
  // been clamped at it). Over-temp transitions during the jump are not
  // replayed as individual entered/cleared events (advanceContinuous never
  // emits events, same as every other domain's) — tick()'s next live call
  // reconciles the boolean and, if it flips, fires the one event that
  // matters: the state as of "now".
  advanceContinuous(state, fromTick, toTick, ctx) {
    if (toTick <= fromTick) return state;
    const elapsedTicks = toTick - fromTick;

    const siteIds = ctx.selectors.topology.selectAllSiteIds(ctx.prevState);
    if (siteIds.length === 0) return state;

    let nextRoomTempC: Record<RoomId, number> | null = null;
    let nextOverTempMap: Record<RoomId, boolean> | null = null;
    let nextCoolingThrottle: Record<RoomId, number> | null = null;

    for (const siteId of siteIds) {
      for (const roomId of ctx.selectors.power.selectRoomIdsForSite(ctx.prevState, siteId)) {
        const throttle = roomCoolingThrottle(ctx, roomId);
        const heatLoadMW = ctx.selectors.thermal.selectHeatLoadMW(ctx.prevState, roomId);
        const coolingCapacityMW = ctx.selectors.assets.selectCoolingCapacityMW(ctx.prevState, roomId);
        const deficitMW = heatLoadMW - coolingCapacityMW * throttle;

        const prevTempC = state.roomTempC[roomId] ?? AMBIENT_ROOM_TEMP_C;
        const tempC = Math.max(AMBIENT_ROOM_TEMP_C, prevTempC + K_TEMP_PER_MW_TICK * deficitMW * elapsedTicks);
        const wasOverTemp = state.overTemp[roomId] ?? false;
        const overTemp = nextOverTemp(wasOverTemp, tempC);

        if (tempC !== prevTempC || overTemp !== wasOverTemp || (state.coolingThrottle[roomId] ?? 1) !== throttle) {
          nextRoomTempC ??= { ...state.roomTempC };
          nextOverTempMap ??= { ...state.overTemp };
          nextCoolingThrottle ??= { ...state.coolingThrottle };
          nextRoomTempC[roomId] = tempC;
          nextOverTempMap[roomId] = overTemp;
          nextCoolingThrottle[roomId] = throttle;
        }
      }
    }

    if (nextRoomTempC === null) return state; // identity-when-unchanged, same convention as tick()
    return {
      roomTempC: nextRoomTempC,
      overTemp: nextOverTempMap ?? state.overTemp,
      coolingThrottle: nextCoolingThrottle ?? state.coolingThrottle,
    };
  },
};
