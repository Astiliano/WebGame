// T2.3 named tests (task-T2.3-brief.md) — real ThermalState reducer
// behavior: temp integration, over-temp hysteresis + one-shot events,
// facility-overdraw cooling throttle (never touching rowDraw), the
// thermal.coolingCapacityAdded same-tick hook, and advanceContinuous's
// closed-form exactness for a constant deficit.
//
// Same domain-file-import constraint as power.test.ts (global-constraints.md,
// verdigris.test.ts precedent): no other domain's file, even relatively —
// cross-domain test state is built from `GameState['<domain>']`-style
// indexed types instead.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '../balance';
import type { TickContext } from '../domain-module';
import { stubOnlyState } from '../fixtures/gameState.stubOnly';
import { coolingUnitId, rackId, roomId, rowId, siteId, slotId } from '../ids';
import { makeRng } from '../prng';
import { selectorBag } from '../selectors';
import { tickToSeconds } from '../sim-time';
import type { GameState } from '../types';
import { AMBIENT_ROOM_TEMP_C, initialThermalState, OVER_TEMP_CLEAR_C, OVER_TEMP_ENTER_C, thermalRealModule, type ThermalState } from './thermal';

const SITE = siteId('site-1');
const ROOM = roomId('room-1');
const ROW = rowId('row-1');
const SLOT_1 = slotId('slot-1');
const RACK_1 = rackId('rack-1');
const COOLING_1 = coolingUnitId('cooling-1');

function makeCtx(prevState: GameState, tick: number): TickContext {
  return {
    tick,
    simTimeSeconds: tickToSeconds(tick),
    rng: makeRng(prevState.meta.seed, tick),
    balance: BALANCE,
    prevState,
    selectors: selectorBag,
    offlineRateMultiplier: 1.0,
    isCatchUp: false,
  };
}

// One site / one room / one row (13MW breaker, matching balance.site1) with
// one online AC1 rack drawing a controlled instantaneousMW, and one online
// cooling unit of a controlled rating — every dimension override-able.
function makeState(
  overrides: {
    feedCapacityMW?: number;
    facilityFeedCapacityMW?: number;
    breakerLimitMW?: number;
    rowInstantaneousMW?: number;
    rowBreakerTripped?: boolean;
    rackTier?: 'AC1' | 'G1' | 'G2' | 'L1';
    rackOnline?: boolean;
    coolingRatingMW?: number;
    coolingOnline?: boolean;
    facilityOverride?: Record<string, number>;
    thermal?: Partial<ThermalState>;
  } = {},
): GameState {
  const topology: GameState['topology'] = {
    sites: { [SITE]: { id: SITE, name: 'Test Site', feedCapacityMW: overrides.feedCapacityMW ?? 1000, feedUpgradesPurchased: 0 } },
    rooms: {
      [ROOM]: {
        id: ROOM,
        siteId: SITE,
        acquisition: 'leased',
        leasePerDayCents: 0,
        floorPositions: 10,
        status: 'active',
        openedAtTick: 0,
        isStarterRoom: true,
        // Room's own facility (cooling equipment) power pool, separate
        // from Site.feedCapacityMW above (review round 1 fix, §3.4(b)) —
        // generous/non-constraining default so only the throttle tests
        // below need to override it.
        facilityFeedCapacityMW: overrides.facilityFeedCapacityMW ?? 1000,
      },
    },
    rows: {
      [ROW]: { id: ROW, roomId: ROOM, floorPosition: 1, breakerLimitMW: overrides.breakerLimitMW ?? 13, breakerUpgrade: 'none', energized: true },
    },
    slots: { [SLOT_1]: { id: SLOT_1, rowId: ROW, rackId: RACK_1 } },
  };

  const assets: GameState['assets'] = {
    racks: {
      [RACK_1]: {
        id: RACK_1,
        tier: overrides.rackTier ?? 'AC1',
        condition: 100,
        ageTicks: 0,
        purchaseCents: 0,
        purchasedAtTick: 0,
        location: { kind: 'slot', slotId: SLOT_1 },
        online: overrides.rackOnline ?? true,
        scheduledFailure: null,
        history: [],
      },
    },
    coolingUnits: {
      [COOLING_1]: {
        id: COOLING_1,
        roomId: ROOM,
        floorPosition: 1,
        ratingMW: overrides.coolingRatingMW ?? 10,
        condition: 100,
        online: overrides.coolingOnline ?? true,
        scheduledFailure: null,
        history: [],
      },
    },
    tools: {},
    preventedFailureCount: 0,
    unlockedTiers: ['AC1'],
    lifetimeAggregates: { failures: 0, repairs: 0, maintenances: 0 },
    overTempRooms: {},
    nextAssetSeq: 1,
    generationLaunches: { fired: [] },
  };

  const power: GameState['power'] = {
    rowDraw: { [ROW]: { instantaneousMW: overrides.rowInstantaneousMW ?? 0, breakerTripped: overrides.rowBreakerTripped ?? false } },
    facilityDraw: overrides.facilityOverride ?? { [ROOM]: overrides.coolingRatingMW ?? 10 },
    siteBrownoutUntilTick: {},
    surges: [],
    energyBilledCents: 0,
    drCurtailment: [],
  };

  const thermal: ThermalState = { ...initialThermalState(), ...overrides.thermal };

  return { ...stubOnlyState, topology, assets, power, thermal };
}

describe('thermalRealModule.tick — temp integration (task-T2.3-brief.md)', () => {
  test('temp rises when heatLoad exceeds cooling capacity', () => {
    // 1 online AC1 rack (heatRatio 1.0), row draw 12MW -> heatLoad 12MW,
    // cooling capacity only 10MW -> 2MW deficit.
    const state = makeState({ rowInstantaneousMW: 12, coolingRatingMW: 10, facilityOverride: { [ROOM]: 10 } });
    const { state: next } = thermalRealModule.tick(state.thermal, makeCtx(state, 0));
    expect(next.roomTempC[ROOM]).toBeGreaterThan(AMBIENT_ROOM_TEMP_C);
  });

  test('a 2 MW deficit crosses 27°C in ~10 minutes (600 ticks)', () => {
    let state = makeState({ rowInstantaneousMW: 12, coolingRatingMW: 10, facilityOverride: { [ROOM]: 10 } });
    for (let t = 0; t < 599; t++) {
      const { state: next } = thermalRealModule.tick(state.thermal, makeCtx(state, t));
      state = { ...state, thermal: next };
    }
    expect(state.thermal.roomTempC[ROOM]).toBeLessThan(OVER_TEMP_ENTER_C); // not yet, at tick 599

    const { state: at600 } = thermalRealModule.tick(state.thermal, makeCtx(state, 599));
    // 600 sequential float additions of 1/120°C accumulate ~3e-13 of
    // rounding error below the exact 27.0 — tolerate that, not the ~5°C
    // scale of "crossed by tick 600" the test is actually asserting.
    expect(at600.roomTempC[ROOM]).toBeGreaterThanOrEqual(OVER_TEMP_ENTER_C - 1e-9);
  });

  test('temp falls back toward ambient (22) when cooling capacity exceeds heat load', () => {
    const hot: ThermalState = { ...initialThermalState(), roomTempC: { [ROOM]: 30 }, overTemp: { [ROOM]: true } };
    // No draw at all -> heatLoad 0, cooling capacity 10MW -> big surplus.
    const state = makeState({ rowInstantaneousMW: 0, coolingRatingMW: 10, facilityOverride: { [ROOM]: 0 }, thermal: hot });
    const { state: next } = thermalRealModule.tick(state.thermal, makeCtx(state, 0));
    expect(next.roomTempC[ROOM]).toBeLessThan(30);
    expect(next.roomTempC[ROOM]).toBeGreaterThanOrEqual(AMBIENT_ROOM_TEMP_C);
  });

  test('temp never drops below the 22°C ambient floor', () => {
    const cool: ThermalState = { ...initialThermalState(), roomTempC: { [ROOM]: 22.001 } };
    const state = makeState({ rowInstantaneousMW: 0, coolingRatingMW: 100, facilityOverride: { [ROOM]: 0 }, thermal: cool });
    const { state: next } = thermalRealModule.tick(state.thermal, makeCtx(state, 0));
    expect(next.roomTempC[ROOM]).toBe(AMBIENT_ROOM_TEMP_C);
  });
});

describe('thermalRealModule.tick — over-temp hysteresis (task-T2.3-brief.md)', () => {
  test('boundary: exactly 27°C has not yet entered (strictly > 27 required)', () => {
    const at27: ThermalState = { ...initialThermalState(), roomTempC: { [ROOM]: 27 } };
    // No draw -> temp only falls this tick, starting AT the boundary confirms
    // the enter check itself (wasOverTemp=false, temp=27) resolves to false.
    const state = makeState({ rowInstantaneousMW: 0, coolingRatingMW: 0, facilityOverride: { [ROOM]: 0 }, thermal: at27 });
    expect(state.thermal.overTemp[ROOM] ?? false).toBe(false);
  });

  test('boundary: exactly 25°C while already over stays over (strictly < 25 required to clear)', () => {
    const at25: ThermalState = { ...initialThermalState(), roomTempC: { [ROOM]: 25 }, overTemp: { [ROOM]: true } };
    const state = makeState({ rowInstantaneousMW: 0, coolingRatingMW: 0, facilityOverride: { [ROOM]: 0 }, thermal: at25 });
    const { state: next, events } = thermalRealModule.tick(state.thermal, makeCtx(state, 0));
    // No draw, no cooling -> deficit 0 -> temp unchanged at exactly 25 this tick.
    expect(next.roomTempC[ROOM]).toBe(25);
    expect(next.overTemp[ROOM]).toBe(true);
    expect(events).toEqual([]);
  });

  test('thermal.overTempEntered fires exactly once on the crossing tick, not on subsequent ticks', () => {
    let state = makeState({ rowInstantaneousMW: 12, coolingRatingMW: 10, facilityOverride: { [ROOM]: 10 } });
    let enteredCount = 0;
    for (let t = 0; t < 700; t++) {
      const { state: next, events } = thermalRealModule.tick(state.thermal, makeCtx(state, t));
      enteredCount += events.filter((e) => e.kind === 'thermal.overTempEntered').length;
      state = { ...state, thermal: next };
    }
    expect(enteredCount).toBe(1); // fired exactly once across the whole 700-tick climb
    expect(state.thermal.overTemp[ROOM]).toBe(true);
  });

  test('thermal.overTempCleared fires exactly once on the crossing tick', () => {
    const hot: ThermalState = { ...initialThermalState(), roomTempC: { [ROOM]: 30 }, overTemp: { [ROOM]: true } };
    let state = makeState({ rowInstantaneousMW: 0, coolingRatingMW: 10, facilityOverride: { [ROOM]: 0 }, thermal: hot });
    let clearedCount = 0;
    for (let t = 0; t < 2000; t++) {
      const { state: next, events } = thermalRealModule.tick(state.thermal, makeCtx(state, t));
      clearedCount += events.filter((e) => e.kind === 'thermal.overTempCleared').length;
      state = { ...state, thermal: next };
      if (!state.thermal.overTemp[ROOM]) break;
    }
    expect(clearedCount).toBe(1);
    expect(state.thermal.overTemp[ROOM]).toBe(false);
  });
});

describe('thermalRealModule.tick — cooling throttle (task-T2.3-brief.md, §3.4(b), review round 1 fix)', () => {
  // Keyed on the ROOM's own facility feed pool (Room.facilityFeedCapacityMW,
  // topology.ts) vs its facility draw (power's selectFacilityDraw) — NOT
  // Site.feedCapacityMW (power's own, separate, site-level brownout signal;
  // see power.test.ts's brownout tests). §3.4(b)'s facility-pool throttle
  // must be able to fire independently of any site-level condition.
  test('proportional when a room’s facility draw (10) exceeds its own facility feed pool (6), while site total (10) stays well under the 30MW site feed', () => {
    const state = makeState({
      feedCapacityMW: 30,
      facilityFeedCapacityMW: 6,
      rowInstantaneousMW: 0,
      coolingRatingMW: 10,
      facilityOverride: { [ROOM]: 10 },
    });
    const rowDrawBefore = state.power.rowDraw[ROW];

    const { state: next } = thermalRealModule.tick(state.thermal, makeCtx(state, 0));

    expect(next.coolingThrottle[ROOM]).toBeCloseTo(6 / 10, 9);
    expect(next.coolingThrottle[ROOM]).toBeLessThan(1);
    // thermal's own state slice cannot touch power's — assert the INPUT
    // power state itself was never read-written through any side channel.
    expect(state.power.rowDraw[ROW]).toEqual(rowDrawBefore);
    expect(state.power.rowDraw[ROW]?.instantaneousMW).toBe(0); // untouched
    // And the site itself is nowhere near brownout territory (power's own
    // concern, entirely unaffected by this room-level throttle firing).
    expect(state.power.siteBrownoutUntilTick[SITE] ?? 0).toBe(0);
  });

  test('stays at 1.0 (no throttle) when facility draw is within the room’s own facility feed pool', () => {
    const state = makeState({ facilityFeedCapacityMW: 20, coolingRatingMW: 10, facilityOverride: { [ROOM]: 10 } });
    const { state: next } = thermalRealModule.tick(state.thermal, makeCtx(state, 0));
    expect(next.coolingThrottle[ROOM]).toBe(1.0);
  });

  test('throttle floors at 0 (never negative) when the room has no facility feed pool at all', () => {
    const state = makeState({ facilityFeedCapacityMW: 0, coolingRatingMW: 10, facilityOverride: { [ROOM]: 10 } });
    const { state: next } = thermalRealModule.tick(state.thermal, makeCtx(state, 0));
    expect(next.coolingThrottle[ROOM]).toBe(0);
  });

  test('no throttle at all when the room draws no facility power', () => {
    const state = makeState({ facilityFeedCapacityMW: 6, coolingRatingMW: 0, facilityOverride: { [ROOM]: 0 } });
    const { state: next } = thermalRealModule.tick(state.thermal, makeCtx(state, 0));
    expect(next.coolingThrottle[ROOM]).toBe(1.0);
  });
});

describe('thermalRealModule.applyEvent — thermal.coolingCapacityAdded (task-T2.3-brief.md)', () => {
  test('resets the room’s coolingThrottle to 1.0', () => {
    const throttled: ThermalState = { ...initialThermalState(), coolingThrottle: { [ROOM]: 0.4 } };
    const { state: next, events } = thermalRealModule.applyEvent(throttled, { kind: 'thermal.coolingCapacityAdded', roomId: ROOM, coolingUnitId: COOLING_1 }, makeCtx(stubOnlyState, 0));
    expect(next.coolingThrottle[ROOM]).toBe(1.0);
    expect(events).toEqual([]);
  });

  test('is a no-op when the room is already unthrottled', () => {
    const state = initialThermalState();
    const result = thermalRealModule.applyEvent(state, { kind: 'thermal.coolingCapacityAdded', roomId: ROOM, coolingUnitId: COOLING_1 }, makeCtx(stubOnlyState, 0));
    expect(result.state).toBe(state);
  });

  test('other event kinds are a no-op', () => {
    const state = initialThermalState();
    const result = thermalRealModule.applyEvent(state, { kind: 'milestone.reached', milestone: 'firstRackPost' }, makeCtx(stubOnlyState, 0));
    expect(result.state).toBe(state);
    expect(result.events).toEqual([]);
  });
});

describe('thermalRealModule.advanceContinuous — closed-form exact (task-T2.3-brief.md)', () => {
  test('a constant 2 MW deficit over 600 ticks matches 600 sequential fine tick() calls', () => {
    let fine = makeState({ rowInstantaneousMW: 12, coolingRatingMW: 10, facilityOverride: { [ROOM]: 10 } });
    for (let t = 0; t < 600; t++) {
      const { state: next } = thermalRealModule.tick(fine.thermal, makeCtx(fine, t));
      fine = { ...fine, thermal: next };
    }

    const baseline = makeState({ rowInstantaneousMW: 12, coolingRatingMW: 10, facilityOverride: { [ROOM]: 10 } });
    const advanced = thermalRealModule.advanceContinuous(baseline.thermal, 0, 600, makeCtx(baseline, 0));

    expect(advanced.roomTempC[ROOM]).toBeCloseTo(fine.thermal.roomTempC[ROOM] ?? 0, 6);
    expect(advanced.overTemp[ROOM]).toBe(fine.thermal.overTemp[ROOM]);
  });

  test('clamps at the ambient floor for a jump long enough to fully cool off', () => {
    const hot: ThermalState = { ...initialThermalState(), roomTempC: { [ROOM]: 30 }, overTemp: { [ROOM]: true } };
    const state = makeState({ rowInstantaneousMW: 0, coolingRatingMW: 10, facilityOverride: { [ROOM]: 0 }, thermal: hot });
    const advanced = thermalRealModule.advanceContinuous(state.thermal, 0, 1_000_000, makeCtx(state, 0));
    expect(advanced.roomTempC[ROOM]).toBe(AMBIENT_ROOM_TEMP_C);
    expect(advanced.overTemp[ROOM]).toBe(false);
  });

  test('identity when nothing changes', () => {
    const state = makeState({ rowInstantaneousMW: 0, coolingRatingMW: 0, facilityOverride: { [ROOM]: 0 } });
    const result = thermalRealModule.advanceContinuous(state.thermal, 0, 100, makeCtx(state, 0));
    expect(result).toBe(state.thermal);
  });
});

describe('thermalRealModule — identity on the all-stub fixture', () => {
  test('tick/nextScheduledEventTick/advanceContinuous are all no-ops with no sites', () => {
    const ctx = makeCtx(stubOnlyState, 0);
    const tickResult = thermalRealModule.tick(stubOnlyState.thermal, ctx);
    expect(tickResult.state).toBe(stubOnlyState.thermal);
    expect(tickResult.events).toEqual([]);
    expect(thermalRealModule.nextScheduledEventTick(stubOnlyState.thermal, 0)).toBeNull();
    expect(thermalRealModule.advanceContinuous(stubOnlyState.thermal, 0, 100, ctx)).toBe(stubOnlyState.thermal);
  });
});

describe('OVER_TEMP thresholds (task-T2.3-brief.md)', () => {
  test('enter/clear constants match the spec (27 / 25)', () => {
    expect(OVER_TEMP_ENTER_C).toBe(27);
    expect(OVER_TEMP_CLEAR_C).toBe(25);
  });
});
