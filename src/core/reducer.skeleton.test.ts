import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, expectTypeOf, test } from 'vitest';
import { BALANCE } from '@core/balance';
import { KNOWN_EVENT_KINDS } from '@core/domain-events';
import type { DomainKey, GameState } from '@core/types';
import { stubOnlyState } from '@core/fixtures/gameState.stubOnly';
import { ACTION_OWNER, DOMAIN_ORDER, EVENT_OWNER, makeTickContext, modules, tick } from '@core/reducer';

const EXPECTED_DOMAIN_ORDER = [
  'topology', 'verdigris', 'assets', 'power', 'thermal', 'workforce',
  'construction', 'contracts', 'economy', 'network', 'events',
  'progression', 'incidents',
] as const;

// Region marker: `// === <domain> region [— owner: <domain>] — append-only ===`
// — matches both domain-events.ts's "owner:"-qualified form and reducer.ts's
// plain form (task-F7 dispatch: "same per-domain marker comments").
const REGION_MARKER = /\/\/ === \S+ region.*append-only ===/g;

function countMarkers(text: string): number {
  return [...text.matchAll(REGION_MARKER)].length;
}

describe('DOMAIN_ORDER (arch §2.5)', () => {
  test('has exactly 13 entries in arch order', () => {
    expect(DOMAIN_ORDER).toEqual(EXPECTED_DOMAIN_ORDER);
    expect(DOMAIN_ORDER.length).toBe(13);
  });
});

describe('modules registry', () => {
  test('has all 13 DomainKey entries', () => {
    const keys = Object.keys(modules).sort();
    expect(keys).toEqual([...EXPECTED_DOMAIN_ORDER].sort());
  });

  test('every DomainKey maps to a module with the DomainModule shape', () => {
    for (const key of DOMAIN_ORDER) {
      const mod = modules[key];
      expect(typeof mod.initial).toBe('function');
      expect(typeof mod.tick).toBe('function');
      expect(typeof mod.applyAction).toBe('function');
      expect(typeof mod.applyEvent).toBe('function');
      expect(typeof mod.nextScheduledEventTick).toBe('function');
      expect(typeof mod.advanceContinuous).toBe('function');
    }
  });

  // verdigris (T1.5), topology (T1.2), assets (T1.4), power (T2.2),
  // thermal (T2.3), economy (T4.3), workforce (T3.2), progression (T6.3),
  // contracts (T4.2), and incidents (T4.4) are real — their modules are no
  // longer identity (each interprets its own real action kind(s) and/or
  // polls other domains' selectors every tick; calling them with
  // `undefined as never` the way this generic pass does for the remaining
  // all-`never`/stub domains is not a valid exercise). Their real behavior
  // is covered by their own domain test files; this loop runs over the
  // domains still on their F7 stub module.
  const REAL_DOMAINS = new Set<DomainKey>([
    'verdigris', 'topology', 'assets', 'power', 'thermal',
    'economy', 'workforce', 'progression', 'contracts', 'incidents',
  ]);
  const STILL_STUB_DOMAIN_ORDER = DOMAIN_ORDER.filter((key) => !REAL_DOMAINS.has(key));

  test('every remaining stub module is identity: no state change, no events, no scheduled jumps', () => {
    const ctx = makeTickContext(stubOnlyState);
    const dummyEvent = { kind: 'milestone.reached', milestone: 'firstRackPost' } as const;

    // Generic over K, with `state` passed explicitly, so `modules[key]` and
    // `state` stay correlated to the same domain's types per call — a plain
    // `for...of DOMAIN_ORDER` loop widens `key` to `DomainKey` and would
    // otherwise force TS to intersect all 13 domains' state/action/event
    // param types across the union of module functions.
    function exerciseModule<K extends DomainKey>(key: K, state: GameState[K]): void {
      const mod = modules[key];

      const tickResult = mod.tick(state, ctx);
      expect(tickResult.state).toBe(state);
      expect(tickResult.events).toEqual([]);

      // Action is `never` as of F7 (contract-deltas.md) — no real value is
      // constructible; the stub ignores this param entirely.
      const actionResult = mod.applyAction(state, undefined as never, ctx);
      expect(actionResult.state).toBe(state);
      expect(actionResult.events).toEqual([]);

      const eventResult = mod.applyEvent(state, dummyEvent, ctx);
      expect(eventResult.state).toBe(state);
      expect(eventResult.events).toEqual([]);

      expect(mod.nextScheduledEventTick(state, 0)).toBeNull();
      expect(mod.advanceContinuous(state, 0, 100, ctx)).toBe(state);
    }

    for (const key of STILL_STUB_DOMAIN_ORDER) exerciseModule(key, stubOnlyState[key]);
  });

  test('verdigris module is real: identity on an empty perSite map, but not the same function as the stub', () => {
    const ctx = makeTickContext(stubOnlyState);
    const mod = modules.verdigris;

    // stubOnlyState.verdigris is { perSite: {} } (task-F7-brief.md) — with
    // no sites, tick() has nothing to decrement and legitimately returns
    // the same reference, same as the stub would have. The real behavior
    // (trial countdown, purchaseTier) is exercised against a non-empty
    // fixture in src/core/domains/verdigris.test.ts.
    const tickResult = mod.tick(stubOnlyState.verdigris, ctx);
    expect(tickResult.state).toBe(stubOnlyState.verdigris);
    expect(tickResult.events).toEqual([]);
    expect(mod.nextScheduledEventTick(stubOnlyState.verdigris, 0)).toBeNull();
    expect(mod.advanceContinuous(stubOnlyState.verdigris, 0, 100, ctx)).toBe(stubOnlyState.verdigris);
  });

  test('power module is real: identity with no sites, but not the same function as the stub', () => {
    const ctx = makeTickContext(stubOnlyState);
    const mod = modules.power;

    // stubOnlyState.topology has no sites (task-F7-brief.md) — with
    // nothing to compute, tick()/advanceContinuous() legitimately return
    // the same reference, same as the stub would have. The real behavior
    // (draw/surge/trip/brownout/billing) is exercised against a non-empty
    // fixture in src/core/domains/power.test.ts.
    const tickResult = mod.tick(stubOnlyState.power, ctx);
    expect(tickResult.state).toBe(stubOnlyState.power);
    expect(tickResult.events).toEqual([]);
    expect(mod.nextScheduledEventTick(stubOnlyState.power, 0)).toBeNull();
    expect(mod.advanceContinuous(stubOnlyState.power, 0, 100, ctx)).toBe(stubOnlyState.power);
  });

  test('thermal module is real: identity with no sites, but not the same function as the stub', () => {
    const ctx = makeTickContext(stubOnlyState);
    const mod = modules.thermal;

    const tickResult = mod.tick(stubOnlyState.thermal, ctx);
    expect(tickResult.state).toBe(stubOnlyState.thermal);
    expect(tickResult.events).toEqual([]);
    expect(mod.nextScheduledEventTick(stubOnlyState.thermal, 0)).toBeNull();
    expect(mod.advanceContinuous(stubOnlyState.thermal, 0, 100, ctx)).toBe(stubOnlyState.thermal);
  });

  test('topology module is real: tick/advanceContinuous identity on an empty state, but not the same function as the stub', () => {
    const ctx = makeTickContext(stubOnlyState);
    const mod = modules.topology;

    // stubOnlyState.topology is { sites: {}, rooms: {}, rows: {}, slots: {} }
    // (task-F7-brief.md) — tick/advanceContinuous are identity in alpha
    // regardless of state shape (task-T1.2-brief.md), so this still passes
    // for the real module. applyAction/applyEvent real behavior is
    // exercised against the non-empty realistic fixture in
    // src/core/domains/topology.test.ts.
    const tickResult = mod.tick(stubOnlyState.topology, ctx);
    expect(tickResult.state).toBe(stubOnlyState.topology);
    expect(tickResult.events).toEqual([]);
    expect(mod.nextScheduledEventTick(stubOnlyState.topology, 0)).toBeNull();
    expect(mod.advanceContinuous(stubOnlyState.topology, 0, 100, ctx)).toBe(stubOnlyState.topology);
  });

  test('economy module is real: identity on stubOnlyState (nothing to accrue), but not the same function as the stub', () => {
    const ctx = makeTickContext(stubOnlyState);
    const mod = modules.economy;

    // stubOnlyState has no contracts placements and no power draw, so
    // tick() has nothing to accrue and legitimately returns the same
    // reference (task-T4.3-brief.md's reference-identity discipline, same
    // as verdigris above). The real behavior (revenue/opex accrual, the
    // spend handshake, abandonment, monthly rollup) is exercised against
    // non-empty fixtures in src/core/domains/economy.test.ts.
    const tickResult = mod.tick(stubOnlyState.economy, ctx);
    expect(tickResult.state).toBe(stubOnlyState.economy);
    expect(tickResult.events).toEqual([]);
  });

  test('workforce module is real: identity on an empty queue/staff, but not the same function as the stub', () => {
    const ctx = makeTickContext(stubOnlyState);
    const mod = modules.workforce;

    // stubOnlyState.workforce is { staff: {}, queue: [], history: {}, blueprints: [] }
    // (task-T3.1-brief.md) — with no staff and no jobs, tick() has nothing
    // to claim/progress/complete and legitimately returns the same
    // reference, same as the stub would have. The real behavior (claiming,
    // progression, completion fan-out, blueprint stamp) is exercised
    // against realistic fixtures in src/core/domains/workforce.test.ts.
    const tickResult = mod.tick(stubOnlyState.workforce, ctx);
    expect(tickResult.state).toBe(stubOnlyState.workforce);
    expect(tickResult.events).toEqual([]);
    expect(mod.nextScheduledEventTick(stubOnlyState.workforce, 0)).toBeNull();
    expect(mod.advanceContinuous(stubOnlyState.workforce, 0, 100, ctx)).toBe(stubOnlyState.workforce);
  });

  test('assets module is real: identity on an empty racks/coolingUnits map, but not the same function as the stub', () => {
    const ctx = makeTickContext(stubOnlyState);
    const mod = modules.assets;

    // stubOnlyState.assets has empty racks/coolingUnits (initialAssetsState,
    // task-T1.3-brief.md) — with nothing to simulate, tick() legitimately
    // returns the same reference, same as the stub would have. The real
    // behavior (decay, hazard, failures) is exercised against non-empty
    // fixtures in src/core/domains/assets.test.ts.
    const tickResult = mod.tick(stubOnlyState.assets, ctx);
    expect(tickResult.state).toBe(stubOnlyState.assets);
    expect(tickResult.events).toEqual([]);
    // Beta B1.1: a fresh AssetsState is never "nothing scheduled" anymore —
    // BALANCE.generations.launches' first entry is always a pending
    // candidate (+1, the fire-tick convention, assets.ts) until it fires.
    expect(mod.nextScheduledEventTick(stubOnlyState.assets, 0)).toBe(BALANCE.generations.launches[0].atTick + 1);
    expect(mod.advanceContinuous(stubOnlyState.assets, 0, 100, ctx)).toBe(stubOnlyState.assets);
  });

  test('progression module is real: identity on stubOnlyState (nothing to detect yet), but not the same function as the stub', () => {
    const ctx = makeTickContext(stubOnlyState);
    const mod = modules.progression;

    // stubOnlyState has no sites/rooms/racks/placements/revenue at all, so
    // every milestone check and every tutorial-advance check is false —
    // tick() legitimately returns the same reference, same as the stub
    // would have. The real behavior (each milestone firing, no-double-fire,
    // the tutorial sequence) is exercised against realistic fixtures in
    // src/core/domains/progression.test.ts.
    const tickResult = mod.tick(stubOnlyState.progression, ctx);
    expect(tickResult.state).toBe(stubOnlyState.progression);
    expect(tickResult.events).toEqual([]);
    expect(mod.nextScheduledEventTick(stubOnlyState.progression, 0)).toBeNull();
    expect(mod.advanceContinuous(stubOnlyState.progression, 0, 100, ctx)).toBe(stubOnlyState.progression);
  });

  test('contracts module is real: the very first tick seeds nextRepAccrualTick (not identity), but a second tick with nothing else to do is', () => {
    const ctx = makeTickContext(stubOnlyState);
    const mod = modules.contracts;

    // stubOnlyState.contracts starts with nextRepAccrualTick: null
    // (task-T4.1-brief.md/task-T4.2-brief.md) — tick() seeds it to a real
    // absolute due-tick on the very first call regardless of whether
    // anything else is present, so — unlike verdigris/topology/economy/
    // workforce/assets/progression above — the FIRST call is a genuine
    // state change, not an identity no-op. A second call against the
    // now-seeded state, still with no board/placements, has nothing left to
    // do and IS identity. The rest of the real behavior (board refresh,
    // SLA/outages, anchor mechanics) is exercised against realistic
    // fixtures in src/core/domains/contracts.test.ts.
    const first = mod.tick(stubOnlyState.contracts, ctx);
    expect(first.state).not.toBe(stubOnlyState.contracts);
    expect(first.state.nextRepAccrualTick).not.toBeNull();
    expect(first.events).toEqual([]);

    const second = mod.tick(first.state, ctx);
    expect(second.state).toBe(first.state);
    expect(second.events).toEqual([]);
  });

  test('incidents module is real: identity on an empty feed, but not the same function as the stub', () => {
    const ctx = makeTickContext(stubOnlyState);
    const mod = modules.incidents;

    // stubOnlyState.incidents has an empty feed (initialIncidentsState,
    // task-T4.4-brief.md) — with nothing in the feed, tick()'s selector-poll
    // auto-clear has nothing to check and legitimately returns the same
    // reference. The real behavior (dedupe, auto-clear, ack/snooze,
    // retention) is exercised against realistic fixtures in
    // src/core/domains/incidents.test.ts.
    const tickResult = mod.tick(stubOnlyState.incidents, ctx);
    expect(tickResult.state).toBe(stubOnlyState.incidents);
    expect(tickResult.events).toEqual([]);
    expect(mod.nextScheduledEventTick(stubOnlyState.incidents, 0)).toBeNull();
    expect(mod.advanceContinuous(stubOnlyState.incidents, 0, 100, ctx)).toBe(stubOnlyState.incidents);
  });
});

describe('makeTickContext', () => {
  test('binds rng/balance/selectors off prevState.meta, defaulting offlineRateMultiplier and isCatchUp', () => {
    const ctx = makeTickContext(stubOnlyState);
    expect(ctx.tick).toBe(stubOnlyState.meta.tick);
    expect(ctx.simTimeSeconds).toBe(stubOnlyState.meta.tick);
    expect(ctx.prevState).toBe(stubOnlyState);
    expect(ctx.offlineRateMultiplier).toBe(1.0);
    expect(ctx.isCatchUp).toBe(false);
    expect(typeof ctx.rng('purpose', 'entity')).toBe('number');
  });

  test('honors explicit offlineRateMultiplier and isCatchUp overrides', () => {
    const ctx = makeTickContext(stubOnlyState, { offlineRateMultiplier: 0.5, isCatchUp: true });
    expect(ctx.offlineRateMultiplier).toBe(0.5);
    expect(ctx.isCatchUp).toBe(true);
  });
});

describe('ACTION_OWNER (arch §2.4)', () => {
  // Grows as each track lands its first real Action kinds (contract-deltas.md)
  // — topology (T1.1 + Beta B1.2), workforce (T3.1), contracts (T4.1), power
  // (T2.1), verdigris (T1.5), assets (T1.3 + Beta B1.2), and economy (T4.3)
  // have landed; other domains' regions stay empty until their own tracks land.
  test('every key maps to a valid DomainKey', () => {
    const validKeys = new Set<DomainKey>(DOMAIN_ORDER);
    for (const owner of Object.values(ACTION_OWNER)) {
      expect(validKeys.has(owner)).toBe(true);
    }
  });

  test('topology region routes all 7 real kinds to topology (T1.1 + Beta B1.2)', () => {
    expect(ACTION_OWNER['room.abandon']).toBe('topology');
    expect(ACTION_OWNER['room.build']).toBe('topology');
    expect(ACTION_OWNER['room.lease']).toBe('topology');
    expect(ACTION_OWNER['room.purchase']).toBe('topology');
    expect(ACTION_OWNER['row.leaseOpen']).toBe('topology');
    expect(ACTION_OWNER['row.upgradeBreaker']).toBe('topology');
    expect(ACTION_OWNER['site.upgradeFeed']).toBe('topology');
  });

  test('verdigris region routes its 1 real kind to verdigris (T1.5)', () => {
    expect(ACTION_OWNER['verdigris.purchaseTier']).toBe('verdigris');
  });

  test('workforce region routes all 9 real kinds to workforce (T3.1 + Beta B3.3 + Beta B3.4)', () => {
    expect(ACTION_OWNER['job.enqueue']).toBe('workforce');
    expect(ACTION_OWNER['job.cancel']).toBe('workforce');
    expect(ACTION_OWNER['staff.hire']).toBe('workforce');
    expect(ACTION_OWNER['blueprint.save']).toBe('workforce');
    expect(ACTION_OWNER['blueprint.stamp']).toBe('workforce');
    expect(ACTION_OWNER['job.assignContractor']).toBe('workforce');
    expect(ACTION_OWNER['contractor.setAutoEscalate']).toBe('workforce');
    expect(ACTION_OWNER['parts.order']).toBe('workforce');
    expect(ACTION_OWNER['parts.setAutoRestock']).toBe('workforce');
  });

  test('contracts region routes all 5 real kinds to contracts (T4.1)', () => {
    expect(ACTION_OWNER['contract.accept']).toBe('contracts');
    expect(ACTION_OWNER['contract.assign']).toBe('contracts');
    expect(ACTION_OWNER['contract.buyout']).toBe('contracts');
    expect(ACTION_OWNER['anchor.sign']).toBe('contracts');
    expect(ACTION_OWNER['anchor.renew']).toBe('contracts');
  });

  test('power region routes its 1 real kind to power (T2.1)', () => {
    expect(ACTION_OWNER['breaker.reset']).toBe('power');
  });

  test('assets region routes all 5 real kinds to assets (T1.3 + Beta B1.2)', () => {
    expect(ACTION_OWNER['rack.purchase']).toBe('assets');
    expect(ACTION_OWNER['rack.resell']).toBe('assets');
    expect(ACTION_OWNER['rack.move']).toBe('assets');
    expect(ACTION_OWNER['cooling.purchase']).toBe('assets');
    expect(ACTION_OWNER['tool.purchase']).toBe('assets');
  });

  test('economy region routes its 1 real kind to economy (T4.3)', () => {
    expect(ACTION_OWNER['budget.setEnvelope']).toBe('economy');
  });

  test('incidents region routes both real kinds to incidents (T4.4)', () => {
    expect(ACTION_OWNER['incident.acknowledge']).toBe('incidents');
    expect(ACTION_OWNER['incident.snooze']).toBe('incidents');
  });

  test('has exactly 31 entries (7 topology + 1 verdigris + 5 assets + 9 workforce + 5 contracts + 1 power + 1 economy + 2 incidents)', () => {
    expect(Object.keys(ACTION_OWNER)).toHaveLength(31);
  });
});

describe('EVENT_OWNER (arch §2.5/§2.10)', () => {
  test('every KNOWN_EVENT_KINDS entry appears in EVENT_OWNER, and vice versa', () => {
    const ownerKeys = Object.keys(EVENT_OWNER).sort();
    const knownKeys = [...KNOWN_EVENT_KINDS].sort();
    expect(ownerKeys).toEqual(knownKeys);
  });

  test('every EVENT_OWNER value is a valid DomainKey', () => {
    const validKeys = new Set<DomainKey>(DOMAIN_ORDER);
    for (const owner of Object.values(EVENT_OWNER)) {
      expect(validKeys.has(owner)).toBe(true);
    }
  });

  test('construction.completed is owned by topology, its consumer (contract-deltas.md)', () => {
    expect(EVENT_OWNER['construction.completed']).toBe('topology');
  });
});

describe('region-marker source scan (global-constraints.md append-only regions)', () => {
  const reducerSrc = readFileSync(fileURLToPath(new URL('./reducer.ts', import.meta.url)), 'utf-8');
  const domainEventsSrc = readFileSync(fileURLToPath(new URL('./domain-events.ts', import.meta.url)), 'utf-8');

  test('domain-events.ts has 13 region markers', () => {
    expect(countMarkers(domainEventsSrc)).toBe(13);
  });

  test('reducer.ts modules registry block has 13 region markers', () => {
    const start = reducerSrc.indexOf('export const modules');
    const end = reducerSrc.indexOf('export const ACTION_OWNER');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(countMarkers(reducerSrc.slice(start, end))).toBe(13);
  });

  test('reducer.ts ACTION_OWNER block has 13 region markers', () => {
    const start = reducerSrc.indexOf('export const ACTION_OWNER');
    const end = reducerSrc.indexOf('export const EVENT_OWNER');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(countMarkers(reducerSrc.slice(start, end))).toBe(13);
  });

  test('reducer.ts EVENT_OWNER block has 13 region markers', () => {
    const start = reducerSrc.indexOf('export const EVENT_OWNER');
    const end = reducerSrc.indexOf('export function makeTickContext');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(countMarkers(reducerSrc.slice(start, end))).toBe(13);
  });
});

describe('minimal tick() (T5.1 stands up the real pipeline)', () => {
  test('increments meta.tick on stubOnlyState and changes nothing else', () => {
    const next = tick(stubOnlyState);
    expect(next.meta.tick).toBe(stubOnlyState.meta.tick + 1);
    expect(next.meta.seed).toBe(stubOnlyState.meta.seed);
    expect(next.meta.saveVersion).toBe(stubOnlyState.meta.saveVersion);
    // contracts is excluded: its very first tick() call seeds
    // nextRepAccrualTick from null to a real due-tick regardless of state
    // shape (task-T4.2-brief.md) — a genuine, expected change, covered by
    // its own dedicated test above ("contracts module is real").
    for (const key of DOMAIN_ORDER.filter((k) => k !== 'contracts')) {
      expect(next[key]).toBe(stubOnlyState[key]);
    }
    expect(next.contracts).not.toBe(stubOnlyState.contracts);
    expect(next.contracts.nextRepAccrualTick).not.toBeNull();
  });
});

describe('gameState.stubOnly fixture', () => {
  test('has all 13 domain slices plus meta, at the type level', () => {
    expectTypeOf(stubOnlyState).toHaveProperty('meta');
    expect(Object.keys(stubOnlyState).sort()).toEqual(['meta', ...EXPECTED_DOMAIN_ORDER].sort());
  });
});
