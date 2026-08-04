// T5.1 — the real tick/apply/settle pipeline (arch §2.5) against the
// all-stub registry. reducer.skeleton.test.ts covers DOMAIN_ORDER/modules/
// ACTION_OWNER/EVENT_OWNER wiring (F7) and continues to pass unmodified
// against this file's real tick(); this file covers the pipeline mechanics
// themselves: settle-pass ordering, cascade depth, snapshot isolation,
// action routing, and the diffGameState troubleshooting utility (arch §5).
import { describe, expect, test } from 'vitest';
import { buildId, roomId, rowId } from '@core/ids';
import type { DomainModule, TickContext } from '@core/domain-module';
import type { DomainEvent } from '@core/domain-events';
import { stubOnlyState } from '@core/fixtures/gameState.stubOnly';
import { ACTION_OWNER, DOMAIN_ORDER, apply, diffGameState, modules, tick } from '@core/reducer';
import type { Action, DomainKey, GameState } from '@core/types';

// Generic-correlation helpers (same trick as reducer.ts's own
// runDomainTick/runDomainApplyAction/withDomain, and
// reducer.skeleton.test.ts's exerciseModule): a type parameter K keeps a
// single domain's key and state type correlated, so building a registry
// with one or more domains swapped out for spies/fakes still type-checks
// against `tick`/`apply`'s `registry` parameter (structurally `typeof
// modules`) without ever touching the real `modules` const.
function overrideTick<K extends DomainKey>(key: K, tickFn: DomainModule<GameState[K]>['tick']): DomainModule<GameState[K]> {
  return { ...modules[key], tick: tickFn };
}

function overrideApplyEvent<K extends DomainKey>(
  key: K,
  applyEventFn: DomainModule<GameState[K]>['applyEvent'],
): DomainModule<GameState[K]> {
  return { ...modules[key], applyEvent: applyEventFn };
}

function overrideApplyAction<K extends DomainKey>(
  key: K,
  applyActionFn: DomainModule<GameState[K]>['applyAction'],
): DomainModule<GameState[K]> {
  return { ...modules[key], applyAction: applyActionFn };
}

function instrumentedTick<K extends DomainKey>(key: K, onCall: (ctx: TickContext) => void): DomainModule<GameState[K]> {
  return overrideTick(key, (state, ctx) => {
    onCall(ctx);
    return modules[key].tick(state, ctx);
  });
}

// A registry that instruments every one of the 13 domains' tick() with the
// same callback, for tests that need to observe every domain's call (order,
// ctx identity/freeze, ctx.isCatchUp) rather than a single domain's.
function buildFullyInstrumentedRegistry(onCall: (key: DomainKey, ctx: TickContext) => void): typeof modules {
  return {
    topology: instrumentedTick('topology', (ctx) => { onCall('topology', ctx); }),
    verdigris: instrumentedTick('verdigris', (ctx) => { onCall('verdigris', ctx); }),
    assets: instrumentedTick('assets', (ctx) => { onCall('assets', ctx); }),
    power: instrumentedTick('power', (ctx) => { onCall('power', ctx); }),
    thermal: instrumentedTick('thermal', (ctx) => { onCall('thermal', ctx); }),
    workforce: instrumentedTick('workforce', (ctx) => { onCall('workforce', ctx); }),
    construction: instrumentedTick('construction', (ctx) => { onCall('construction', ctx); }),
    contracts: instrumentedTick('contracts', (ctx) => { onCall('contracts', ctx); }),
    economy: instrumentedTick('economy', (ctx) => { onCall('economy', ctx); }),
    network: instrumentedTick('network', (ctx) => { onCall('network', ctx); }),
    events: instrumentedTick('events', (ctx) => { onCall('events', ctx); }),
    progression: instrumentedTick('progression', (ctx) => { onCall('progression', ctx); }),
    incidents: instrumentedTick('incidents', (ctx) => { onCall('incidents', ctx); }),
  };
}

describe('tick() (arch §2.5)', () => {
  test('increments meta.tick by exactly 1', () => {
    const next = tick(stubOnlyState);
    expect(next.meta.tick).toBe(stubOnlyState.meta.tick + 1);
  });

  test('runs every domain in DOMAIN_ORDER', () => {
    const order: DomainKey[] = [];
    const registry = buildFullyInstrumentedRegistry((key) => order.push(key));

    tick(stubOnlyState, {}, registry);

    expect(order).toEqual([...DOMAIN_ORDER]);
  });

  test('the SAME frozen prevState reference is seen by every domain', () => {
    const seen: Readonly<GameState>[] = [];
    const registry = buildFullyInstrumentedRegistry((_key, ctx) => seen.push(ctx.prevState));

    tick(stubOnlyState, {}, registry);

    expect(seen).toHaveLength(DOMAIN_ORDER.length);
    for (const prevState of seen) {
      expect(prevState).toBe(seen[0]);
    }
    expect(seen[0]).toBe(stubOnlyState);
    expect(Object.isFrozen(seen[0])).toBe(true);
  });

  test('no-opts call defaults ctx.isCatchUp to false', () => {
    const isCatchUpSeen: boolean[] = [];
    const registry = buildFullyInstrumentedRegistry((_key, ctx) => isCatchUpSeen.push(ctx.isCatchUp));

    tick(stubOnlyState, undefined, registry);

    expect(isCatchUpSeen.length).toBeGreaterThan(0);
    expect(isCatchUpSeen.every((v) => !v)).toBe(true);
  });

  test('an event a domain tick() emits is dispatched to its EVENT_OWNER in the same settle pass', () => {
    const completedEvent: DomainEvent = {
      kind: 'construction.completed',
      buildId: buildId('b1'),
      targetKind: 'room',
      targetId: roomId('r1'),
    };
    const received: DomainEvent[] = [];
    const registry: typeof modules = {
      ...modules,
      construction: overrideTick('construction', (state) => ({ state, events: [completedEvent] })),
      topology: overrideApplyEvent('topology', (state, event, ctx) => {
        received.push(event);
        return modules.topology.applyEvent(state, event, ctx);
      }),
    };

    tick(stubOnlyState, {}, registry);

    // EVENT_OWNER['construction.completed'] === 'topology' (contract-deltas.md) —
    // topology's applyEvent, not construction's, consumed it, in this same tick() call.
    expect(received).toEqual([completedEvent]);
  });

  test('a settle-emitted event cascades exactly once more (depth 2) without throwing', () => {
    const depth1Event: DomainEvent = {
      kind: 'construction.completed',
      buildId: buildId('b1'),
      targetKind: 'room',
      targetId: roomId('r1'),
    };
    const depth2Event: DomainEvent = { kind: 'topology.rowEnergized', rowId: rowId('row1') };
    const receivedKinds: string[] = [];
    const registry: typeof modules = {
      ...modules,
      construction: overrideTick('construction', (state) => ({ state, events: [depth1Event] })),
      topology: overrideApplyEvent('topology', (state, event) => {
        receivedKinds.push(event.kind);
        if (event.kind === 'construction.completed') {
          return { state, events: [depth2Event] }; // depth-2 cascade
        }
        return { state, events: [] }; // terminates — no depth 3
      }),
    };

    expect(() => tick(stubOnlyState, {}, registry)).not.toThrow();
    expect(receivedKinds).toEqual(['construction.completed', 'topology.rowEnergized']);
  });

  test('a depth-3 cascade throws the exact MAX_SETTLE_DEPTH error', () => {
    const depth1Event: DomainEvent = {
      kind: 'construction.completed',
      buildId: buildId('b1'),
      targetKind: 'room',
      targetId: roomId('r1'),
    };
    // Never terminates — every applyEvent call re-emits, forcing a 3rd settle pass.
    const registry: typeof modules = {
      ...modules,
      construction: overrideTick('construction', (state) => ({ state, events: [depth1Event] })),
      topology: overrideApplyEvent('topology', (state) => ({
        state,
        events: [{ kind: 'topology.rowEnergized', rowId: rowId('row1') }],
      })),
    };

    expect(() => tick(stubOnlyState, {}, registry)).toThrow('settle cascade exceeded MAX_SETTLE_DEPTH — determinism bug');
  });
});

describe('apply() (arch §2.5)', () => {
  test('routes via ACTION_OWNER to exactly one domain, then settles', () => {
    // ACTION_OWNER is `Record<Action['kind'], DomainKey>` = `Record<never, DomainKey>`
    // today (Action is `never` until a domain ships a real kind, F6/contract-deltas.md) —
    // there is no constructible real Action to route with yet. Route a fake kind through
    // the real, unmodified `apply()`/ACTION_OWNER-lookup mechanism by temporarily adding one
    // entry to the (unfrozen, mutable at runtime) ACTION_OWNER object and removing it again,
    // rather than touching ACTION_OWNER's committed source (global-constraints.md) or using `any`.
    const mutableOwner = ACTION_OWNER as unknown as Record<string, DomainKey>;
    const fakeKind = 'test.fakeAction';
    mutableOwner[fakeKind] = 'topology';
    try {
      const fakeAction = { kind: fakeKind } as unknown as Action;
      let topologyCalls = 0;
      let assetsCalls = 0;
      const registry: typeof modules = {
        ...modules,
        topology: overrideApplyAction('topology', (state) => {
          topologyCalls++;
          return { state, events: [] };
        }),
        assets: overrideApplyAction('assets', (state) => {
          assetsCalls++;
          return { state, events: [] };
        }),
      };

      apply(stubOnlyState, fakeAction, registry);

      expect(topologyCalls).toBe(1);
      expect(assetsCalls).toBe(0);
    } finally {
      Reflect.deleteProperty(mutableOwner, fakeKind);
    }
  });

  // Type-level (arch §2.4): ACTION_OWNER's type is a mapped type over
  // Action['kind'] (`Record<Action['kind'], DomainKey>`), not a partial
  // Record with an index signature — reading (or adding) a key that isn't
  // a real action kind is a compile error, not a runtime `undefined`.
  // Action is `never` today (F6/contract-deltas.md), so this mapped type
  // has NO keys at all yet; the mechanism is the same one that keeps
  // ACTION_OWNER exhaustive once real kinds land — TS errors on a missing
  // *or* unrecognized key because the type is computed from Action['kind'],
  // never hand-maintained.
  test('type-level: an unknown action kind cannot be read from ACTION_OWNER', () => {
    // @ts-expect-error - 'not.a.real.kind' is not a member of Action['kind'];
    // ACTION_OWNER has no index signature, so this is a compile error, not `undefined`.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- deliberate ts-expect-error recovery type, not a real `any` leak
    const invalid = ACTION_OWNER['not.a.real.kind'];
    expect(invalid).toBeUndefined();
  });
});

describe('diffGameState() (arch §5)', () => {
  test('pinpoints a single-domain divergence', () => {
    const a = stubOnlyState;
    const b: GameState = { ...a, economy: { ...a.economy, cashCents: a.economy.cashCents + 500 } };

    expect(diffGameState(a, b)).toEqual([
      { domain: 'economy', path: 'cashCents', before: a.economy.cashCents, after: a.economy.cashCents + 500 },
    ]);
  });

  test('returns no diffs for deep-equal states', () => {
    const a = stubOnlyState;
    const b: GameState = { ...a, economy: { ...a.economy } };

    expect(diffGameState(a, b)).toEqual([]);
  });
});
