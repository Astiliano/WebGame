// Real reducer body (task-B3.1-brief.md): the crew-scaling curve, Build
// creation (next-tick poll of topology), labor accrual via applyEvent,
// completion via tick(), the catch-up scheduler hooks, and the v1->v2
// migration filling `status`/`dueAtTick`.
//
// Hand-assembled TickContext rather than reducer.ts's makeTickContext — a
// domain test file only gets the allow-listed imports (global-constraints.md,
// same approach as workforce.test.ts/verdigris.test.ts).
import { describe, expect, expectTypeOf, test } from 'vitest';
import { BALANCE } from '../balance';
import type { TickContext } from '../domain-module';
import { stubOnlyState } from '../fixtures/gameState.stubOnly';
import { buildId, roomId, siteId, staffId } from '../ids';
import type { RoomId, SiteId, StaffId } from '../ids';
import { makeRng } from '../prng';
import { selectorBag, type SelectorBag } from '../selectors';
import { tickToSeconds } from '../sim-time';
import type { GameState } from '../types';
import { FIXTURE_ROOM_BUILD_ID, constructionRealisticFixture } from './__fixtures__/construction.realistic';
import {
  computeRequiredEffectiveTicks,
  constructionRealModule,
  initialConstructionState,
  type Build,
  type ConstructionState,
} from './construction';

// Derived from GameState (allow-listed, global-constraints.md) rather than
// importing from '../domains/topology'/'../domains/workforce' directly — a
// domain test file gets the same cross-domain-import fence its reducer file
// does (no domain file may import another domain's reducer file).
type Site = GameState['topology']['sites'][SiteId];
type Room = GameState['topology']['rooms'][RoomId];
type StaffMember = GameState['workforce']['staff'][StaffId];

describe('ConstructionState', () => {
  test('composes into GameState (type-level)', () => {
    expectTypeOf<GameState>().toHaveProperty('construction').toEqualTypeOf<ConstructionState>();
  });

  test('initialConstructionState starts with an empty builds map', () => {
    expect(initialConstructionState()).toEqual({ builds: {} });
  });
});

describe('constructionRealisticFixture', () => {
  test('has exactly 1 in-flight room build', () => {
    const builds = Object.values(constructionRealisticFixture.builds);
    expect(builds).toHaveLength(1);
  });

  test('the build is a room build, in flight (partial progress, not yet complete)', () => {
    const build = constructionRealisticFixture.builds[FIXTURE_ROOM_BUILD_ID];
    expect(build).toBeDefined();
    expect(build?.targetKind).toBe('room');
    expect(build?.status).toBe('inProgress');
    expect(build?.laborTicksContributed).toBeGreaterThan(0);
    expect(build?.laborTicksContributed).toBeLessThan(build?.baselineTicks ?? 0);
  });

  test('composes into a full GameState value', () => {
    const state: GameState['construction'] = constructionRealisticFixture;
    expect(state).toBe(constructionRealisticFixture);
  });
});

// --- crew-scaling curve (arch/design §4.5, brief verbatim) -----------------

describe('computeRequiredEffectiveTicks — crew-scaling curve (§4.5)', () => {
  test('0 crew: never completes (Infinity)', () => {
    expect(computeRequiredEffectiveTicks(BALANCE.roomBuildBaselineTicks, 0)).toBe(Infinity);
  });

  test('1 founder (crew=1) at baseline: exactly baselineTicks of labor (1^0.6 == 1, no scaling)', () => {
    expect(computeRequiredEffectiveTicks(BALANCE.roomBuildBaselineTicks, 1)).toBe(BALANCE.roomBuildBaselineTicks);
  });

  test('4 crew: duration scales by 4^-crewScalingExponent (not floor-clamped)', () => {
    const result = computeRequiredEffectiveTicks(BALANCE.roomBuildBaselineTicks, 4);
    const expected = BALANCE.roomBuildBaselineTicks / Math.pow(4, BALANCE.crewScalingExponent);
    expect(result).toBeCloseTo(expected, 6);
    // Sanity: 4^0.6 < 1/crewScalingFloor (4), so this case is NOT clamped —
    // the clamp test below exercises the floor separately.
    expect(Math.pow(4, BALANCE.crewScalingExponent)).toBeLessThan(1 / BALANCE.crewScalingFloor);
  });

  test('a very large crew is bounded by 1/crewScalingFloor (the clamp)', () => {
    const hugeCrew = 100;
    expect(Math.pow(hugeCrew, BALANCE.crewScalingExponent)).toBeGreaterThan(1 / BALANCE.crewScalingFloor);
    const result = computeRequiredEffectiveTicks(BALANCE.roomBuildBaselineTicks, hugeCrew);
    expect(result).toBeCloseTo(BALANCE.roomBuildBaselineTicks / (1 / BALANCE.crewScalingFloor), 6);
  });
});

// --- reducer body ------------------------------------------------------

const SITE = siteId('site-1');
const ROOM = roomId('room-under-construction');
const BUILD_ID = buildId(`build-${ROOM}`);

function makeCtx(
  opts: {
    tick?: number;
    isCatchUp?: boolean;
    prevState?: GameState;
    selectors?: SelectorBag;
  } = {},
): TickContext {
  const tick = opts.tick ?? 0;
  return {
    tick,
    simTimeSeconds: tickToSeconds(tick),
    rng: makeRng('construction-test-seed', tick),
    balance: BALANCE,
    prevState: opts.prevState ?? stubOnlyState,
    selectors: opts.selectors ?? selectorBag,
    offlineRateMultiplier: 1.0,
    isCatchUp: opts.isCatchUp ?? false,
  };
}

function siteWithUnderConstructionRoom(): GameState['topology'] {
  const site: Site = { id: SITE, name: 'Site', feedCapacityMW: 30, feedUpgradesPurchased: 0 };
  const room: Room = {
    id: ROOM,
    siteId: SITE,
    acquisition: 'built',
    leasePerDayCents: 0,
    floorPositions: 10,
    status: 'underConstruction',
    openedAtTick: 0,
    isStarterRoom: false,
    facilityFeedCapacityMW: 6,
  };
  return { sites: { [SITE]: site }, rooms: { [ROOM]: room }, rows: {}, slots: {} };
}

function makeStaff(id: string, role: StaffMember['role']): StaffMember {
  return { id: staffId(id), name: role, role, skill: 1, siteId: SITE, salaryPerDayCents: 0, jobsCompleted: 0 };
}

describe('construction.tick — Build creation (next-tick poll of topology, arch §2.10)', () => {
  test('creates a Build (id build-<roomId>) the tick after a room goes underConstruction', () => {
    const prevState: GameState = { ...stubOnlyState, topology: siteWithUnderConstructionRoom() };
    const { state } = constructionRealModule.tick(initialConstructionState(), makeCtx({ prevState }));

    expect(Object.keys(state.builds)).toEqual([BUILD_ID]);
    const build = state.builds[BUILD_ID];
    expect(build?.targetKind).toBe('room');
    expect(build?.targetId).toBe(ROOM);
    expect(build?.status).toBe('inProgress');
    expect(build?.laborTicksContributed).toBe(0);
    expect(build?.baselineTicks).toBe(BALANCE.roomBuildBaselineTicks);
  });

  test('creates it exactly once — a second tick() call against the same underConstruction room does not duplicate it', () => {
    const prevState: GameState = { ...stubOnlyState, topology: siteWithUnderConstructionRoom() };
    const first = constructionRealModule.tick(initialConstructionState(), makeCtx({ prevState, tick: 0 }));
    const second = constructionRealModule.tick(first.state, makeCtx({ prevState, tick: 1 }));

    expect(Object.keys(second.state.builds)).toEqual([BUILD_ID]);
    expect(second.state.builds[BUILD_ID]?.startedAtTick).toBe(first.state.builds[BUILD_ID]?.startedAtTick);
  });
});

describe('construction.applyEvent — construction.laborContributed accrues laborTicksContributed', () => {
  function stateWithBuild(overrides: Partial<Build> = {}): ConstructionState {
    const build: Build = {
      id: BUILD_ID,
      targetKind: 'room',
      targetId: ROOM,
      laborTicksContributed: 100,
      baselineTicks: BALANCE.roomBuildBaselineTicks,
      startedAtTick: 0,
      status: 'inProgress',
      dueAtTick: null,
      ...overrides,
    };
    return { builds: { [BUILD_ID]: build } };
  }

  test('accrues the event\'s ticks onto the matching build', () => {
    const { state } = constructionRealModule.applyEvent(
      stateWithBuild(),
      { kind: 'construction.laborContributed', buildId: BUILD_ID, ticks: 1 },
      makeCtx(),
    );
    expect(state.builds[BUILD_ID]?.laborTicksContributed).toBe(101);
  });

  test('is a no-op for an unknown buildId', () => {
    const state = stateWithBuild();
    const { state: next } = constructionRealModule.applyEvent(
      state,
      { kind: 'construction.laborContributed', buildId: buildId('build-does-not-exist'), ticks: 5 },
      makeCtx(),
    );
    expect(next).toBe(state);
  });

  test('is a no-op for an already-complete build (no over-accrual)', () => {
    const state = stateWithBuild({ status: 'complete' });
    const { state: next } = constructionRealModule.applyEvent(
      state,
      { kind: 'construction.laborContributed', buildId: BUILD_ID, ticks: 5 },
      makeCtx(),
    );
    expect(next).toBe(state);
  });
});

describe('construction.tick — completion + catch-up scheduler hooks', () => {
  function selectorsWithCrew(crew: StaffMember[]): SelectorBag {
    return { ...selectorBag, workforce: { ...selectorBag.workforce, selectConstructionCrew: () => crew } };
  }

  function stateWithBuild(overrides: Partial<Build> = {}): ConstructionState {
    const build: Build = {
      id: BUILD_ID,
      targetKind: 'room',
      targetId: ROOM,
      laborTicksContributed: 0,
      baselineTicks: BALANCE.roomBuildBaselineTicks,
      startedAtTick: 0,
      status: 'inProgress',
      dueAtTick: null,
      ...overrides,
    };
    return { builds: { [BUILD_ID]: build } };
  }

  test('no-crew build makes no progress: dueAtTick stays null, status stays inProgress, across repeated ticks', () => {
    const ctx = makeCtx({ selectors: selectorsWithCrew([]) });
    const { state: afterOne } = constructionRealModule.tick(stateWithBuild(), ctx);
    expect(afterOne.builds[BUILD_ID]?.dueAtTick).toBeNull();
    expect(afterOne.builds[BUILD_ID]?.status).toBe('inProgress');

    const { state: afterTwo } = constructionRealModule.tick(afterOne, makeCtx({ tick: 1, selectors: selectorsWithCrew([]) }));
    expect(afterTwo.builds[BUILD_ID]?.dueAtTick).toBeNull();
    expect(afterTwo.builds[BUILD_ID]?.laborTicksContributed).toBe(0);
  });

  test('nextScheduledEventTick returns the projected completion tick + 1 (absolute, fire-tick convention)', () => {
    const tech = makeStaff('tech-1', 'technician');
    const ctx = makeCtx({ tick: 100, selectors: selectorsWithCrew([tech]) });
    const { state } = constructionRealModule.tick(stateWithBuild({ laborTicksContributed: 0 }), ctx);

    const requiredEffectiveTicks = computeRequiredEffectiveTicks(BALANCE.roomBuildBaselineTicks, 1);
    const expectedDueAtTick = 100 + 1 + Math.ceil(requiredEffectiveTicks / 1);

    expect(state.builds[BUILD_ID]?.dueAtTick).toBe(expectedDueAtTick);
    expect(constructionRealModule.nextScheduledEventTick(state, 100)).toBe(expectedDueAtTick);
  });

  test('fires construction.completed once laborTicksContributed reaches the crew-adjusted threshold', () => {
    const tech = makeStaff('tech-1', 'technician');
    const requiredEffectiveTicks = computeRequiredEffectiveTicks(BALANCE.roomBuildBaselineTicks, 1);
    const almostDone = stateWithBuild({ laborTicksContributed: requiredEffectiveTicks - 1 });

    const { state, events } = constructionRealModule.applyEvent(
      almostDone,
      { kind: 'construction.laborContributed', buildId: BUILD_ID, ticks: 1 },
      makeCtx(),
    );
    expect(state.builds[BUILD_ID]?.laborTicksContributed).toBe(requiredEffectiveTicks);
    expect(state.builds[BUILD_ID]?.status).toBe('inProgress'); // applyEvent only accrues — tick() decides completion

    const { state: completed, events: tickEvents } = constructionRealModule.tick(state, makeCtx({ selectors: selectorsWithCrew([tech]) }));
    expect(completed.builds[BUILD_ID]?.status).toBe('complete');
    expect(completed.builds[BUILD_ID]?.dueAtTick).toBeNull();
    expect(tickEvents).toEqual([{ kind: 'construction.completed', buildId: BUILD_ID, targetKind: 'room', targetId: ROOM }]);
    expect(events).toEqual([]); // sanity: applyEvent itself never emits
  });
});

// task-B3.1 fix round 1 (Low — pins already-reviewed-correct behavior).
// requiredEffectiveTicks is recomputed from the CURRENT crew every tick
// (progressAndCompleteBuilds reads ctx.selectors.workforce.selectConstructionCrew
// fresh each call) — it is never frozen at build-creation time. Combined
// with Model A's flat per-tick accrual rate (crew size affects only the
// THRESHOLD, never the rate — see workforce.ts's construction-crew-signal
// comment), this means a build's completion moment can jump forward the
// instant crew increases, using ALREADY-accrued labor that wasn't enough
// for the old (smaller) crew but is enough for the new (larger) one.
describe('mid-build crew change (task-B3.1 fix round 1, Low): pins the confirmed-correct crew-scaling mechanism', () => {
  function selectorsWithCrew(crew: StaffMember[]): SelectorBag {
    return { ...selectorBag, workforce: { ...selectorBag.workforce, selectConstructionCrew: () => crew } };
  }

  function stateWithBuild(overrides: Partial<Build> = {}): ConstructionState {
    const build: Build = {
      id: BUILD_ID,
      targetKind: 'room',
      targetId: ROOM,
      laborTicksContributed: 0,
      baselineTicks: BALANCE.roomBuildBaselineTicks,
      startedAtTick: 0,
      status: 'inProgress',
      dueAtTick: null,
      ...overrides,
    };
    return { builds: { [BUILD_ID]: build } };
  }

  test('2 crew for N ticks (not yet done), then switching to 4 crew completes immediately at the SAME accrued-labor total — a hand-computed expected crossing, dueAtTick advisory only', () => {
    const requiredEffectiveTicks2 = computeRequiredEffectiveTicks(BALANCE.roomBuildBaselineTicks, 2);
    const requiredEffectiveTicks4 = computeRequiredEffectiveTicks(BALANCE.roomBuildBaselineTicks, 4);
    expect(requiredEffectiveTicks4).toBeLessThan(requiredEffectiveTicks2); // sanity: more crew ⇒ a smaller threshold

    // "2 crew worked N ticks" and "N ticks of accrued labor" are the same
    // value under Model A (flat 1/tick accrual regardless of crew size) —
    // hand-computed to land strictly between the two thresholds: not yet
    // enough for 2 crew, already enough for 4.
    const laborAfterNTicksWith2Crew = Math.ceil((requiredEffectiveTicks2 + requiredEffectiveTicks4) / 2);
    expect(laborAfterNTicksWith2Crew).toBeLessThan(requiredEffectiveTicks2);
    expect(laborAfterNTicksWith2Crew).toBeGreaterThanOrEqual(requiredEffectiveTicks4);

    const twoCrew = [makeStaff('tech-1', 'technician'), makeStaff('tech-2', 'technician')];
    const fourCrew = [...twoCrew, makeStaff('tech-3', 'technician'), makeStaff('tech-4', 'technician')];

    // Stale/advisory dueAtTick (as if computed on an earlier tick under the
    // OLD 2-crew assumption, now wildly wrong) — must NOT influence the
    // completion decision below; only laborTicksContributed vs the freshly
    // recomputed (crew-CURRENT) threshold does.
    const build = stateWithBuild({ laborTicksContributed: laborAfterNTicksWith2Crew, dueAtTick: 999_999 });

    const { state: stillBuilding } = constructionRealModule.tick(build, makeCtx({ selectors: selectorsWithCrew(twoCrew) }));
    expect(stillBuilding.builds[BUILD_ID]?.status).toBe('inProgress'); // correctly not yet done — still 2 crew

    const { state: completed, events } = constructionRealModule.tick(build, makeCtx({ selectors: selectorsWithCrew(fourCrew) }));
    expect(completed.builds[BUILD_ID]?.status).toBe('complete'); // same accrued labor, now enough for 4 crew's smaller threshold
    expect(events).toEqual([{ kind: 'construction.completed', buildId: BUILD_ID, targetKind: 'room', targetId: ROOM }]);
  });
});

describe('construction.advanceContinuous — exact aggregate progress over a catch-up span', () => {
  test('advances laborTicksContributed by elapsed*rate for a crewed build, without completing it', () => {
    const tech = makeStaff('tech-1', 'technician');
    const state: ConstructionState = {
      builds: {
        [BUILD_ID]: {
          id: BUILD_ID,
          targetKind: 'room',
          targetId: ROOM,
          laborTicksContributed: 0,
          baselineTicks: BALANCE.roomBuildBaselineTicks,
          startedAtTick: 0,
          status: 'inProgress',
          dueAtTick: null,
        },
      },
    };
    const ctx = makeCtx({ isCatchUp: true, selectors: { ...selectorBag, workforce: { ...selectorBag.workforce, selectConstructionCrew: () => [tech] } } });

    const next = constructionRealModule.advanceContinuous(state, 0, 500, ctx);
    expect(next.builds[BUILD_ID]?.laborTicksContributed).toBe(500);
    expect(next.builds[BUILD_ID]?.status).toBe('inProgress'); // completion deferred to the next discrete tick()
  });

  test('a founder-only crew accrues at founderOfflineEffectiveness during catch-up', () => {
    const founder = makeStaff('founder-1', 'founder');
    const state: ConstructionState = {
      builds: {
        [BUILD_ID]: {
          id: BUILD_ID,
          targetKind: 'room',
          targetId: ROOM,
          laborTicksContributed: 0,
          baselineTicks: BALANCE.roomBuildBaselineTicks,
          startedAtTick: 0,
          status: 'inProgress',
          dueAtTick: null,
        },
      },
    };
    const ctx = makeCtx({ isCatchUp: true, selectors: { ...selectorBag, workforce: { ...selectorBag.workforce, selectConstructionCrew: () => [founder] } } });

    const next = constructionRealModule.advanceContinuous(state, 0, 100, ctx);
    expect(next.builds[BUILD_ID]?.laborTicksContributed).toBe(100 * BALANCE.founderOfflineEffectiveness);
  });

  test('no crew: no progress over the span', () => {
    const state: ConstructionState = {
      builds: {
        [BUILD_ID]: {
          id: BUILD_ID,
          targetKind: 'room',
          targetId: ROOM,
          laborTicksContributed: 0,
          baselineTicks: BALANCE.roomBuildBaselineTicks,
          startedAtTick: 0,
          status: 'inProgress',
          dueAtTick: null,
        },
      },
    };
    const ctx = makeCtx({ isCatchUp: true, selectors: { ...selectorBag, workforce: { ...selectorBag.workforce, selectConstructionCrew: () => [] } } });

    const next = constructionRealModule.advanceContinuous(state, 0, 10_000, ctx);
    expect(next.builds[BUILD_ID]?.laborTicksContributed).toBe(0);
  });
});

// Fix round 1 (review finding, Medium): the initial B3.2 PR wired
// siteIdForBuild/pmBonusForBuild into both real call sites but had NO test
// exercising a PM actually changing a build's duration through either one —
// exactly the class of wiring bug (prevState-vs-state confusion, a silent
// null-site 1.0 fallback masking a broken site lookup) that reading the code
// can't certify. Unlike every OTHER construction.test.ts describe block
// above, these tests do NOT override `selectPmBonusForSite` — only
// `selectConstructionCrew` is stubbed (the same established pattern every
// other describe block already uses to inject a crew without a real
// workforce.queue). `selectPmBonusForSite` stays the REAL selector, reading
// a REAL ctx.prevState.workforce.staff roster, so these tests genuinely
// exercise siteIdForBuild's topology hop (ctx.selectors.topology.
// selectSiteForRoom) feeding the real cross-domain selector call — not a
// stand-in for it.
describe('PM wiring — construction.ts\'s real PM-bonus consumption (fix round 1, review finding)', () => {
  function prevStateWithStaff(staff: Record<string, StaffMember>): GameState {
    return {
      ...stubOnlyState,
      topology: siteWithUnderConstructionRoom(),
      workforce: { ...stubOnlyState.workforce, staff },
    };
  }

  function selectorsWithCrew(crew: StaffMember[]): SelectorBag {
    return { ...selectorBag, workforce: { ...selectorBag.workforce, selectConstructionCrew: () => crew } };
  }

  function buildAt(laborTicksContributed: number): ConstructionState {
    return {
      builds: {
        [BUILD_ID]: {
          id: BUILD_ID,
          targetKind: 'room',
          targetId: ROOM,
          laborTicksContributed,
          baselineTicks: BALANCE.roomBuildBaselineTicks,
          startedAtTick: 0,
          status: 'inProgress',
          dueAtTick: null,
        },
      },
    };
  }

  const tech = makeStaff('tech-1', 'technician');
  // 1 crew, TOOL_MULTIPLIER_SEAM still 1.0 (B1.2's concern, untouched by this
  // task) — the only variable between these two thresholds is pmBonus.
  const requiredNoPm = computeRequiredEffectiveTicks(BALANCE.roomBuildBaselineTicks, 1, 1);
  const requiredWithPm = computeRequiredEffectiveTicks(BALANCE.roomBuildBaselineTicks, 1, BALANCE.pm.siteSpeedBonus);

  test('sanity: a PM bonus strictly shrinks the threshold below the no-PM baseline', () => {
    expect(requiredWithPm).toBeLessThan(requiredNoPm);
  });

  test('tick path (progressAndCompleteBuilds): a PM stationed at the build\'s site shortens completion — the SAME accrued labor completes WITH a PM but not without one', () => {
    const pm = makeStaff('pm-1', 'pm');
    // Enough labor for the WITH-pm (smaller) threshold, not enough for the
    // no-pm (larger) one — the exact crossing point this wiring must resolve.
    const state = buildAt(requiredWithPm);

    const { state: withoutPm } = constructionRealModule.tick(
      state,
      makeCtx({ prevState: prevStateWithStaff({}), selectors: selectorsWithCrew([tech]) }),
    );
    expect(withoutPm.builds[BUILD_ID]?.status).toBe('inProgress'); // not enough without the PM bonus

    const { state: withPm, events } = constructionRealModule.tick(
      state,
      makeCtx({ prevState: prevStateWithStaff({ [pm.id]: pm }), selectors: selectorsWithCrew([tech]) }),
    );
    expect(withPm.builds[BUILD_ID]?.status).toBe('complete'); // same accrued labor, now enough with the PM's bonus applied
    expect(events).toEqual([{ kind: 'construction.completed', buildId: BUILD_ID, targetKind: 'room', targetId: ROOM }]);
  });

  test('negative: a PM stationed at a DIFFERENT site does not shorten this build\'s completion (proves real site resolution, not a global PM count)', () => {
    const OTHER_SITE = siteId('site-elsewhere');
    const pmElsewhere: StaffMember = { ...makeStaff('pm-1', 'pm'), siteId: OTHER_SITE };
    const state = buildAt(requiredWithPm); // would complete with THIS site's PM bonus, not without

    const { state: next, events } = constructionRealModule.tick(
      state,
      makeCtx({ prevState: prevStateWithStaff({ [pmElsewhere.id]: pmElsewhere }), selectors: selectorsWithCrew([tech]) }),
    );
    expect(next.builds[BUILD_ID]?.status).toBe('inProgress'); // the other site's PM contributes nothing here
    expect(events).toEqual([]);
  });

  test('catch-up path (advanceContinuousImpl): a PM at the build\'s site produces an EARLIER (smaller) projected dueAtTick than without one, same crew/elapsed/accrual', () => {
    const pm = makeStaff('pm-1', 'pm');
    const state = buildAt(0);

    const noPmCtx = makeCtx({ isCatchUp: true, prevState: prevStateWithStaff({}), selectors: selectorsWithCrew([tech]) });
    const withPmCtx = makeCtx({ isCatchUp: true, prevState: prevStateWithStaff({ [pm.id]: pm }), selectors: selectorsWithCrew([tech]) });

    const nextNoPm = constructionRealModule.advanceContinuous(state, 0, 1_000, noPmCtx);
    const nextWithPm = constructionRealModule.advanceContinuous(state, 0, 1_000, withPmCtx);

    // pmBonus affects only the THRESHOLD, never the per-tick accrual RATE
    // (workforce.ts's own construction-crew-signal comment) — both spans
    // accrue identically...
    expect(nextNoPm.builds[BUILD_ID]?.laborTicksContributed).toBe(1_000);
    expect(nextWithPm.builds[BUILD_ID]?.laborTicksContributed).toBe(1_000);

    // ...but the PROJECTED completion tick (dueAtTick) shifts earlier, since
    // it's derived from the smaller with-PM threshold — hand-computed, same
    // +1 fire-tick convention as tickImpl's own dueAtTick refresh.
    const expectedDueNoPm = 1_000 + 1 + Math.ceil(requiredNoPm - 1_000);
    const expectedDueWithPm = 1_000 + 1 + Math.ceil(requiredWithPm - 1_000);
    expect(nextNoPm.builds[BUILD_ID]?.dueAtTick).toBe(expectedDueNoPm);
    expect(nextWithPm.builds[BUILD_ID]?.dueAtTick).toBe(expectedDueWithPm);
    expect(expectedDueWithPm).toBeLessThan(expectedDueNoPm); // the with-PM projection lands earlier
  });
});

describe('migrations[1] — fills status/dueAtTick on a v1 Build (task-B3.1-brief.md)', () => {
  test('a v1 build (no status, no dueAtTick) migrates to status: inProgress, dueAtTick: null', () => {
    const migration = constructionRealModule.migrations?.[1];
    expect(migration).toBeTypeOf('function');

    const v1Build = {
      id: BUILD_ID,
      targetKind: 'room' as const,
      targetId: ROOM,
      laborTicksContributed: 500,
      baselineTicks: BALANCE.roomBuildBaselineTicks,
      startedAtTick: 10,
    };
    const v1State = { builds: { [BUILD_ID]: v1Build } };

    const migrated = migration?.(v1State) as ConstructionState;
    expect(migrated.builds[BUILD_ID]).toEqual({ ...v1Build, status: 'inProgress', dueAtTick: null });
  });

  test('an empty v1 builds map migrates to an empty builds map (the canned save-v1-minimal.json fixture shape)', () => {
    const migration = constructionRealModule.migrations?.[1];
    const migrated = migration?.({ builds: {} }) as ConstructionState;
    expect(migrated).toEqual({ builds: {} });
  });
});
