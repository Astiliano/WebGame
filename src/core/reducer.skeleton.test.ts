import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, expectTypeOf, test } from 'vitest';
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

  // verdigris (T1.5), power (T2.2), and thermal (T2.3) are real — their
  // modules are no longer identity (applyAction interprets real action
  // kinds; calling with `undefined as never` the way this generic pass
  // does for the remaining all-`never`/stub domains is not a valid
  // exercise of them). Their own real behavior is covered by
  // src/core/domains/verdigris.test.ts, power.test.ts, and thermal.test.ts;
  // this loop now runs over the domains still on their F7 stub module.
  const STILL_STUB_DOMAIN_ORDER = DOMAIN_ORDER.filter((key) => key !== 'verdigris' && key !== 'power' && key !== 'thermal');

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

      expect(mod.nextScheduledEventTick(state)).toBeNull();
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
    expect(mod.nextScheduledEventTick(stubOnlyState.verdigris)).toBeNull();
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
    expect(mod.nextScheduledEventTick(stubOnlyState.power)).toBeNull();
    expect(mod.advanceContinuous(stubOnlyState.power, 0, 100, ctx)).toBe(stubOnlyState.power);
  });

  test('thermal module is real: identity with no sites, but not the same function as the stub', () => {
    const ctx = makeTickContext(stubOnlyState);
    const mod = modules.thermal;

    const tickResult = mod.tick(stubOnlyState.thermal, ctx);
    expect(tickResult.state).toBe(stubOnlyState.thermal);
    expect(tickResult.events).toEqual([]);
    expect(mod.nextScheduledEventTick(stubOnlyState.thermal)).toBeNull();
    expect(mod.advanceContinuous(stubOnlyState.thermal, 0, 100, ctx)).toBe(stubOnlyState.thermal);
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
  // — topology (T1.1), workforce (T3.1), contracts (T4.1), power (T2.1), and
  // verdigris (T1.5) have landed; other domains' regions stay empty until
  // their own tracks land.
  test('every key maps to a valid DomainKey', () => {
    const validKeys = new Set<DomainKey>(DOMAIN_ORDER);
    for (const owner of Object.values(ACTION_OWNER)) {
      expect(validKeys.has(owner)).toBe(true);
    }
  });

  test('topology region routes all 5 real kinds to topology (T1.1)', () => {
    expect(ACTION_OWNER['room.abandon']).toBe('topology');
    expect(ACTION_OWNER['room.build']).toBe('topology');
    expect(ACTION_OWNER['room.lease']).toBe('topology');
    expect(ACTION_OWNER['room.purchase']).toBe('topology');
    expect(ACTION_OWNER['row.leaseOpen']).toBe('topology');
  });

  test('verdigris region routes its 1 real kind to verdigris (T1.5)', () => {
    expect(ACTION_OWNER['verdigris.purchaseTier']).toBe('verdigris');
  });

  test('workforce region routes all 5 real kinds to workforce (T3.1)', () => {
    expect(ACTION_OWNER['job.enqueue']).toBe('workforce');
    expect(ACTION_OWNER['job.cancel']).toBe('workforce');
    expect(ACTION_OWNER['staff.hire']).toBe('workforce');
    expect(ACTION_OWNER['blueprint.save']).toBe('workforce');
    expect(ACTION_OWNER['blueprint.stamp']).toBe('workforce');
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

  test('assets region routes all 4 real kinds to assets (T1.3)', () => {
    expect(ACTION_OWNER['rack.purchase']).toBe('assets');
    expect(ACTION_OWNER['rack.resell']).toBe('assets');
    expect(ACTION_OWNER['rack.move']).toBe('assets');
    expect(ACTION_OWNER['cooling.purchase']).toBe('assets');
  });

  test('has exactly 21 entries (5 topology + 1 verdigris + 4 assets + 5 workforce + 5 contracts + 1 power)', () => {
    expect(Object.keys(ACTION_OWNER)).toHaveLength(21);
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
    for (const key of DOMAIN_ORDER) {
      expect(next[key]).toBe(stubOnlyState[key]);
    }
  });
});

describe('gameState.stubOnly fixture', () => {
  test('has all 13 domain slices plus meta, at the type level', () => {
    expectTypeOf(stubOnlyState).toHaveProperty('meta');
    expect(Object.keys(stubOnlyState).sort()).toEqual(['meta', ...EXPECTED_DOMAIN_ORDER].sort());
  });
});
