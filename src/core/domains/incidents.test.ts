// T4.4 named tests (task-T4.4-brief.md) — real IncidentsState/module
// behavior: applyEvent dedupe/auto-clear, tick()'s selector-poll auto-clear
// for the 2 level-condition kinds, acknowledge/snooze actions,
// clearSessionSnoozes, retention + aggregates, nextScheduledEventTick/
// advanceContinuous, and the companion-event static source scan.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { BALANCE } from '../balance';
import type { TickContext } from '../domain-module';
import { KNOWN_INCIDENT_KINDS } from '../domain-types';
import type { IncidentKind } from '../domain-types';
import { stubOnlyState } from '../fixtures/gameState.stubOnly';
import { contractId, incidentId, offerId, siteId } from '../ids';
import { makeRng } from '../prng';
import { selectorBag } from '../selectors';
import type { GameState } from '../types';
import { type Incident, type IncidentsState, clearSessionSnoozes, incidentsRealModule, initialIncidentsState } from './incidents';

function makeCtx(prevState: GameState, opts: { tick?: number; isCatchUp?: boolean; offlineRateMultiplier?: number } = {}): TickContext {
  const tick = opts.tick ?? prevState.meta.tick;
  return {
    tick,
    simTimeSeconds: tick,
    rng: makeRng(prevState.meta.seed, tick),
    balance: BALANCE,
    prevState,
    selectors: selectorBag,
    offlineRateMultiplier: opts.offlineRateMultiplier ?? 1.0,
    isCatchUp: opts.isCatchUp ?? false,
  };
}

const SITE_A = siteId('site-a');

function baseIncident(overrides: Partial<Incident> = {}): Incident {
  return {
    id: incidentId('incident-1'),
    kind: 'rack.failed',
    siteId: SITE_A,
    refId: 'rack-1',
    severity: 'warn',
    atTick: 100,
    status: 'active',
    snoozedUntil: null,
    resolvedAtTick: null,
    ...overrides,
  };
}

describe('IncidentsState', () => {
  test('initialIncidentsState starts with an empty feed and zeroed aggregates for every known kind', () => {
    const state = initialIncidentsState();
    expect(state.feed).toEqual([]);
    expect(Object.keys(state.aggregates).sort()).toEqual([...KNOWN_INCIDENT_KINDS].sort());
    for (const kind of KNOWN_INCIDENT_KINDS) expect(state.aggregates[kind]).toBe(0);
  });
});

describe('applyEvent incident.recorded — dedupe by (kind, refId)', () => {
  test('appends a new incident and increments its aggregate', () => {
    const state = initialIncidentsState();
    const { state: next, events } = incidentsRealModule.applyEvent(
      state,
      { kind: 'incident.recorded', siteId: SITE_A, incidentKind: 'rack.failed', severity: 'warn', refId: 'rack-1', atTick: 100 },
      makeCtx(stubOnlyState, { tick: 100 }),
    );
    expect(next.feed).toHaveLength(1);
    expect(next.feed[0]).toMatchObject({ kind: 'rack.failed', refId: 'rack-1', status: 'active', severity: 'warn' });
    expect(next.aggregates['rack.failed']).toBe(1);
    expect(events).toEqual([]);
  });

  test('an already-active same-key (kind, refId) incident is NOT duplicated', () => {
    const state: IncidentsState = { ...initialIncidentsState(), feed: [baseIncident()] };
    const { state: next } = incidentsRealModule.applyEvent(
      state,
      { kind: 'incident.recorded', siteId: SITE_A, incidentKind: 'rack.failed', severity: 'breach', refId: 'rack-1', atTick: 200 },
      makeCtx(stubOnlyState, { tick: 200 }),
    );
    expect(next.feed).toHaveLength(1); // still just the one
    expect(next.feed[0]?.severity).toBe('warn'); // untouched — the dedupe is a strict no-op, not an update
  });

  test('a DIFFERENT refId under the same kind is not deduped — a separate incident', () => {
    const state: IncidentsState = { ...initialIncidentsState(), feed: [baseIncident({ refId: 'rack-1' })] };
    const { state: next } = incidentsRealModule.applyEvent(
      state,
      { kind: 'incident.recorded', siteId: SITE_A, incidentKind: 'rack.failed', severity: 'warn', refId: 'rack-2', atTick: 200 },
      makeCtx(stubOnlyState, { tick: 200 }),
    );
    expect(next.feed).toHaveLength(2);
  });

  test('a NEW episode after the prior one resolved is not deduped (dedupe only blocks WHILE active)', () => {
    const state: IncidentsState = { ...initialIncidentsState(), feed: [baseIncident({ status: 'resolved', resolvedAtTick: 150 })] };
    const { state: next } = incidentsRealModule.applyEvent(
      state,
      { kind: 'incident.recorded', siteId: SITE_A, incidentKind: 'rack.failed', severity: 'warn', refId: 'rack-1', atTick: 300 },
      makeCtx(stubOnlyState, { tick: 300 }),
    );
    expect(next.feed).toHaveLength(2);
    expect(next.aggregates['rack.failed']).toBe(1); // only the NEW episode counted (resolved one was seeded directly, not via applyEvent)
  });

  test('feed is capped at BALANCE.retention.incidents on append', () => {
    const feed = Array.from({ length: BALANCE.retention.incidents }, (_, i) => baseIncident({ id: incidentId(`old-${String(i)}`), refId: `rack-${String(i)}` }));
    const state: IncidentsState = { ...initialIncidentsState(), feed };
    const { state: next } = incidentsRealModule.applyEvent(
      state,
      { kind: 'incident.recorded', siteId: SITE_A, incidentKind: 'rack.failed', severity: 'warn', refId: 'rack-new', atTick: 500 },
      makeCtx(stubOnlyState, { tick: 500 }),
    );
    expect(next.feed).toHaveLength(BALANCE.retention.incidents);
    expect(next.feed[0]?.refId).toBe('rack-new'); // newest first
  });
});

describe('applyEvent incident.resolved — auto-clear (paired resolution)', () => {
  test('resolves the matching active incident by (kind, refId)', () => {
    const state: IncidentsState = { ...initialIncidentsState(), feed: [baseIncident()] };
    const { state: next, events } = incidentsRealModule.applyEvent(
      state,
      { kind: 'incident.resolved', incidentKind: 'rack.failed', refId: 'rack-1' },
      makeCtx(stubOnlyState, { tick: 200 }),
    );
    expect(next.feed[0]?.status).toBe('resolved');
    expect(next.feed[0]?.resolvedAtTick).toBe(200);
    expect(events).toEqual([]);
  });

  test('resolves an ACKNOWLEDGED incident too (acknowledged still counts as active/unresolved)', () => {
    const state: IncidentsState = { ...initialIncidentsState(), feed: [baseIncident({ status: 'acknowledged' })] };
    const { state: next } = incidentsRealModule.applyEvent(
      state,
      { kind: 'incident.resolved', incidentKind: 'rack.failed', refId: 'rack-1' },
      makeCtx(stubOnlyState, { tick: 200 }),
    );
    expect(next.feed[0]?.status).toBe('resolved');
  });

  // contract-deltas.md: "incidents T4.4 MUST handle incident.resolved with
  // no matching active incident gracefully (no-op) — workforce emits it
  // unconditionally on repair completion (alpha simplification)."
  test('no matching active incident: graceful no-op, does not throw', () => {
    const state = initialIncidentsState();
    expect(() =>
      incidentsRealModule.applyEvent(state, { kind: 'incident.resolved', incidentKind: 'rack.failed', refId: 'nope' }, makeCtx(stubOnlyState)),
    ).not.toThrow();
    const { state: next } = incidentsRealModule.applyEvent(state, { kind: 'incident.resolved', incidentKind: 'rack.failed', refId: 'nope' }, makeCtx(stubOnlyState));
    expect(next).toBe(state);
  });

  test('an already-resolved incident is not re-resolved (no matching ACTIVE entry)', () => {
    const state: IncidentsState = { ...initialIncidentsState(), feed: [baseIncident({ status: 'resolved', resolvedAtTick: 150 })] };
    const { state: next } = incidentsRealModule.applyEvent(
      state,
      { kind: 'incident.resolved', incidentKind: 'rack.failed', refId: 'rack-1' },
      makeCtx(stubOnlyState, { tick: 300 }),
    );
    expect(next).toBe(state);
  });

  test('any other event kind is a no-op', () => {
    const state = initialIncidentsState();
    const { state: next, events } = incidentsRealModule.applyEvent(state, { kind: 'milestone.reached', milestone: 'firstRackPost' }, makeCtx(stubOnlyState));
    expect(next).toBe(state);
    expect(events).toEqual([]);
  });
});

describe('tick — selector-poll auto-clear for level conditions (arch §2.10)', () => {
  test('an active contract.slaBreached incident self-resolves once selectIsSLAHealthy flips true', () => {
    const state: IncidentsState = { ...initialIncidentsState(), feed: [baseIncident({ kind: 'contract.slaBreached', refId: 'contract-1' })] };
    const gs: GameState = {
      ...stubOnlyState,
      contracts: { ...stubOnlyState.contracts, active: {} }, // unknown contract -> selectIsSLAHealthy(unknown) is false in T4.1/T4.2's own selector
    };
    // Sanity: with no matching contract, it should NOT clear.
    const { state: stillOpen } = incidentsRealModule.tick(state, makeCtx(gs, { tick: 500 }));
    expect(stillOpen.feed[0]?.status).toBe('active');

    const contract = {
      id: contractId('contract-1'),
      offer: {
        id: offerId('offer-1'),
        archetype: 'inference' as const,
        workloadClass: 'cpu' as const,
        requiredTier: 'AC1' as const,
        computeSlots: 1,
        maxDrawMW: 0.3,
        ratePerHourCents: 4000,
        durationTicks: null,
        slaUptimePct: 99,
        expiresAtTick: 10_000,
        anchor: false,
      },
      acceptedAtTick: 0,
      placements: [],
      outages: [], // no outages -> selectIsSLAHealthy is true
      breaches: 0,
      cancelled: false,
      anchorVariant: null,
      anchorBonusStars: null,
      anchorSignedTier: null,
    };
    const healthyGs: GameState = { ...stubOnlyState, contracts: { ...stubOnlyState.contracts, active: { [contract.id]: contract } } };
    const { state: cleared } = incidentsRealModule.tick(state, makeCtx(healthyGs, { tick: 500 }));
    expect(cleared.feed[0]?.status).toBe('resolved');
    expect(cleared.feed[0]?.resolvedAtTick).toBe(500);
  });

  test('an active budget.breach incident self-resolves once no envelope category is breached', () => {
    const state: IncidentsState = { ...initialIncidentsState(), feed: [baseIncident({ kind: 'budget.breach', refId: 'wo-1' })] };
    const gs: GameState = { ...stubOnlyState }; // stub economy: selectEnvelopeBreached always false (no spend anywhere)
    const { state: next } = incidentsRealModule.tick(state, makeCtx(gs, { tick: 500 }));
    expect(next.feed[0]?.status).toBe('resolved');
  });

  test('a resolved or non-pollable-kind incident is left untouched by tick (identity)', () => {
    const state: IncidentsState = {
      ...initialIncidentsState(),
      feed: [baseIncident({ kind: 'breaker.tripped', status: 'active' }), baseIncident({ id: incidentId('r'), kind: 'rack.failed', status: 'resolved', resolvedAtTick: 10 })],
    };
    const { state: next } = incidentsRealModule.tick(state, makeCtx(stubOnlyState, { tick: 500 }));
    expect(next).toBe(state); // no pollable-kind active incidents present -> identity
  });
});

describe('applyAction incident.acknowledge', () => {
  test('moves an active incident to acknowledged, without resolving it', () => {
    const state: IncidentsState = { ...initialIncidentsState(), feed: [baseIncident()] };
    const { state: next, events } = incidentsRealModule.applyAction(state, { kind: 'incident.acknowledge', incidentId: incidentId('incident-1') }, makeCtx(stubOnlyState));
    expect(next.feed[0]?.status).toBe('acknowledged');
    expect(next.feed[0]?.resolvedAtTick).toBeNull();
    expect(events).toEqual([]);
  });

  test('is a no-op for an unknown id or an already-resolved incident', () => {
    const state: IncidentsState = { ...initialIncidentsState(), feed: [baseIncident({ status: 'resolved', resolvedAtTick: 10 })] };
    const { state: next } = incidentsRealModule.applyAction(state, { kind: 'incident.acknowledge', incidentId: incidentId('incident-1') }, makeCtx(stubOnlyState));
    expect(next).toBe(state);

    const empty = initialIncidentsState();
    const { state: stillEmpty } = incidentsRealModule.applyAction(empty, { kind: 'incident.acknowledge', incidentId: incidentId('nope') }, makeCtx(stubOnlyState));
    expect(stillEmpty).toBe(empty);
  });

  test('re-acknowledging an already-acknowledged incident is idempotent (no-op)', () => {
    const state: IncidentsState = { ...initialIncidentsState(), feed: [baseIncident({ status: 'acknowledged' })] };
    const { state: next } = incidentsRealModule.applyAction(state, { kind: 'incident.acknowledge', incidentId: incidentId('incident-1') }, makeCtx(stubOnlyState));
    expect(next).toBe(state);
  });
});

describe('applyAction incident.snooze', () => {
  test('"hour" snoozes to exactly ctx.tick + 3600', () => {
    const state: IncidentsState = { ...initialIncidentsState(), feed: [baseIncident()] };
    const { state: next } = incidentsRealModule.applyAction(state, { kind: 'incident.snooze', incidentId: incidentId('incident-1'), until: 'hour' }, makeCtx(stubOnlyState, { tick: 1000 }));
    expect(next.feed[0]?.snoozedUntil).toEqual({ kind: 'tick', tick: 4600 });
  });

  test('"nextSession" snoozes until the save/load boundary', () => {
    const state: IncidentsState = { ...initialIncidentsState(), feed: [baseIncident()] };
    const { state: next } = incidentsRealModule.applyAction(state, { kind: 'incident.snooze', incidentId: incidentId('incident-1'), until: 'nextSession' }, makeCtx(stubOnlyState, { tick: 1000 }));
    expect(next.feed[0]?.snoozedUntil).toEqual({ kind: 'nextSession' });
  });

  test('does not change status — snoozing an acknowledged incident leaves it acknowledged', () => {
    const state: IncidentsState = { ...initialIncidentsState(), feed: [baseIncident({ status: 'acknowledged' })] };
    const { state: next } = incidentsRealModule.applyAction(state, { kind: 'incident.snooze', incidentId: incidentId('incident-1'), until: 'hour' }, makeCtx(stubOnlyState, { tick: 1000 }));
    expect(next.feed[0]?.status).toBe('acknowledged');
  });

  test('is a no-op for an unknown incidentId', () => {
    const state = initialIncidentsState();
    const { state: next } = incidentsRealModule.applyAction(state, { kind: 'incident.snooze', incidentId: incidentId('nope'), until: 'hour' }, makeCtx(stubOnlyState));
    expect(next).toBe(state);
  });
});

describe('clearSessionSnoozes (save.ts deserialize hook)', () => {
  test('clears only nextSession snoozes, leaves hour-snoozes and unsnoozed incidents untouched', () => {
    const state: IncidentsState = {
      ...initialIncidentsState(),
      feed: [
        baseIncident({ id: incidentId('a'), refId: 'a', snoozedUntil: { kind: 'nextSession' } }),
        baseIncident({ id: incidentId('b'), refId: 'b', snoozedUntil: { kind: 'tick', tick: 5000 } }),
        baseIncident({ id: incidentId('c'), refId: 'c', snoozedUntil: null }),
      ],
    };
    const next = clearSessionSnoozes(state);
    expect(next.feed[0]?.snoozedUntil).toBeNull();
    expect(next.feed[1]?.snoozedUntil).toEqual({ kind: 'tick', tick: 5000 });
    expect(next.feed[2]?.snoozedUntil).toBeNull();
  });

  test('returns the exact same reference when nothing needs clearing', () => {
    const state: IncidentsState = { ...initialIncidentsState(), feed: [baseIncident({ snoozedUntil: { kind: 'tick', tick: 5000 } })] };
    expect(clearSessionSnoozes(state)).toBe(state);
  });

  test('is exported AND attached to incidentsRealModule (save.ts\'s duck-typed hook contract)', () => {
    expect(incidentsRealModule.clearSessionSnoozes).toBe(clearSessionSnoozes);
  });
});

describe('retentionPolicy (§5.5, 500-entry rolling window)', () => {
  test('caps the feed at BALANCE.retention.incidents, keeping the newest, aggregates preserved', () => {
    const feed = Array.from({ length: BALANCE.retention.incidents + 50 }, (_, i) => baseIncident({ id: incidentId(`i-${String(i)}`), refId: `r-${String(i)}` }));
    const aggregates = { ...initialIncidentsState().aggregates, 'rack.failed': 999 };
    const state: IncidentsState = { feed, aggregates };

    const next = incidentsRealModule.retentionPolicy?.(state);
    expect(next?.feed).toHaveLength(BALANCE.retention.incidents);
    expect(next?.feed[0]?.id).toBe(incidentId('i-0')); // newest-first convention preserved — keeps the FRONT 500
    expect(next?.aggregates['rack.failed']).toBe(999); // never pruned
  });

  test('returns the same reference when already within the cap', () => {
    const state: IncidentsState = { ...initialIncidentsState(), feed: [baseIncident()] };
    expect(incidentsRealModule.retentionPolicy?.(state)).toBe(state);
  });
});

describe('nextScheduledEventTick / advanceContinuous', () => {
  test('nextScheduledEventTick is always null — no stored due-tick, selector-poll runs every tick unconditionally', () => {
    expect(incidentsRealModule.nextScheduledEventTick(initialIncidentsState(), 0)).toBeNull();
    const withFeed: IncidentsState = { ...initialIncidentsState(), feed: [baseIncident()] };
    expect(incidentsRealModule.nextScheduledEventTick(withFeed, 0)).toBeNull();
  });

  test('advanceContinuous applies the same selector-poll auto-clear as tick()', () => {
    const state: IncidentsState = { ...initialIncidentsState(), feed: [baseIncident({ kind: 'budget.breach', refId: 'wo-1' })] };
    const next = incidentsRealModule.advanceContinuous(state, 0, 1000, makeCtx(stubOnlyState, { tick: 1000 }));
    expect(next.feed[0]?.status).toBe('resolved');
  });

  test('a no-op range (toTick <= fromTick) returns the exact same reference', () => {
    const state: IncidentsState = { ...initialIncidentsState(), feed: [baseIncident({ kind: 'budget.breach', refId: 'wo-1' })] };
    expect(incidentsRealModule.advanceContinuous(state, 100, 100, makeCtx(stubOnlyState))).toBe(state);
    expect(incidentsRealModule.advanceContinuous(state, 100, 50, makeCtx(stubOnlyState))).toBe(state);
  });
});

// --- Companion-event static source scan (task-T4.4-brief.md) ---
//
// For every kind in the runtime IncidentKind list (KNOWN_INCIDENT_KINDS —
// never a hardcoded count, so this can't drift as the enum grows), find
// every source occurrence of `incidentKind: '<kind>'` across the real
// domain reducer files (excluding *.stub.ts/*.test.ts and incidents.ts
// itself — the consumer, not a producer) and assert each occurrence sits
// inside an event object literal whose own `kind` is 'incident.recorded'
// or 'incident.resolved' — the only two event shapes that legitimately
// carry an incidentKind field. This is a misuse guard (incidentKind must
// never leak onto some other event shape), not a "does it have a sibling"
// check: a Signals-tier proactive WARNING (e.g. assets.ts's
// scheduledFailure.warnAtTick path) is legitimately a standalone
// incident.recorded with no primary-effect sibling, since nothing has
// actually happened yet to pair it with — only the eventual breach-severity
// occurrence (the failure/trip/breach itself) carries siblings.
// Shared by both the misuse-guard scan below and the OMISSION guard
// (T4.4 addendum) further down — kept at module scope so neither
// describe block needs its own copy.
function readDomainSource(filename: string): string {
  return readFileSync(fileURLToPath(new URL(`./${filename}`, import.meta.url)), 'utf-8');
}

// Finds the smallest `{ ... }` span enclosing `matchIndex`, assuming flat
// (non-nested) event object literals — true of every DomainEvent shape in
// this codebase (arch §1.1: payloads are plain data, no nested objects).
function enclosingObjectLiteral(source: string, matchIndex: number): string | null {
  const openIndex = source.lastIndexOf('{', matchIndex);
  if (openIndex === -1) return null;
  const closeIndex = source.indexOf('}', matchIndex);
  if (closeIndex === -1) return null;
  return source.slice(openIndex, closeIndex + 1);
}

describe('companion-event static source scan (arch §2.10, regex-based lint-adjacent test)', () => {

  const REAL_DOMAIN_FILES = [
    'topology.ts',
    'verdigris.ts',
    'assets.ts',
    'power.ts',
    'thermal.ts',
    'workforce.ts',
    'construction.ts',
    'contracts.ts',
    'economy.ts',
    'network.ts',
    'events.ts',
    'progression.ts',
    // incidents.ts deliberately excluded — it's the consumer, not a producer.
  ];

  test('every source occurrence of incidentKind: <known kind> sits inside an incident.recorded or incident.resolved object literal', () => {
    let totalOccurrences = 0;

    for (const filename of REAL_DOMAIN_FILES) {
      const source = readDomainSource(filename);
      for (const kind of KNOWN_INCIDENT_KINDS) {
        const pattern = new RegExp(`incidentKind:\\s*'${kind.replace('.', '\\.')}'`, 'g');
        for (const match of source.matchAll(pattern)) {
          totalOccurrences += 1;
          const enclosing = enclosingObjectLiteral(source, match.index);
          expect(enclosing, `${filename}: incidentKind: '${kind}' at offset ${String(match.index)} has no enclosing object literal`).not.toBeNull();
          const hasValidDiscriminant = enclosing !== null && (/kind:\s*'incident\.recorded'/.test(enclosing) || /kind:\s*'incident\.resolved'/.test(enclosing));
          expect(hasValidDiscriminant, `${filename}: incidentKind: '${kind}' at offset ${String(match.index)} is not inside an incident.recorded/incident.resolved object literal`).toBe(true);
        }
      }
    }

    // Sanity: the scan actually found real occurrences (assets.ts, power.ts,
    // contracts.ts, economy.ts collectively emit several) — a passing test
    // with 0 occurrences found would be vacuous, not a real guarantee.
    expect(totalOccurrences).toBeGreaterThan(0);
  });

  test('every known IncidentKind is structurally valid to search for (regex construction sanity)', () => {
    for (const kind of KNOWN_INCIDENT_KINDS) {
      expect(() => new RegExp(`incidentKind:\\s*'${kind.replace('.', '\\.')}'`)).not.toThrow();
    }
  });
});

// --- Companion-event OMISSION guard (T4.4 review addendum) ---
//
// The misuse-guard scan above only flags a MISPLACED incidentKind — it
// finds zero occurrences (and so passes vacuously) if a domain adds a new
// incident-worthy detection and simply never emits incident.recorded for
// it at all. This complementary test catches that omission: an explicit
// IncidentKind -> emitting-file map (derived from arch §2.10's tables),
// asserted to cover EXACTLY KNOWN_INCIDENT_KINDS (so a newly added
// IncidentKind fails this test the moment it exists, until someone maps
// it here), then — for every mapped kind whose file is a real emitter
// today — a source-scan assertion that the named file contains at least
// one `incident.recorded` object literal carrying that incidentKind.
// link.cut maps to network.ts (arch §2.10's designated owner) but its
// emission assertion is skipped: network.ts is still F6's no-op stub
// (task-T4.4-brief.md) with no incident.recorded call sites to find yet —
// the KEY still counts toward map coverage, so a genuinely new/unmapped
// kind still fails this test even with link.cut present.
describe('companion-event OMISSION guard — IncidentKind -> emitting-file map (T4.4 addendum)', () => {
  const INCIDENT_KIND_SOURCE: Record<IncidentKind, { file: string; skipEmissionCheck?: string }> = {
    'rack.failed': { file: 'assets.ts' }, // scheduledFailure.dueTick fire (warn) + repair-timeout (breach)
    'cooling.failed': { file: 'assets.ts' },
    'breaker.tripped': { file: 'power.ts' }, // breaker trip
    'power.brownout': { file: 'power.ts' },
    'contract.slaBreached': { file: 'contracts.ts' }, // repeat (2nd) breach — evaluateBreach
    'budget.breach': { file: 'economy.ts' },
    'link.cut': {
      file: 'network.ts',
      skipEmissionCheck: "network.ts is still F6's no-op stub (task-T4.4-brief.md) — no incident.recorded emission exists yet to scan for",
    },
  };

  test('the map covers every KNOWN_INCIDENT_KINDS entry — a new IncidentKind fails here until mapped', () => {
    expect(Object.keys(INCIDENT_KIND_SOURCE).sort()).toEqual([...KNOWN_INCIDENT_KINDS].sort());
  });

  for (const kind of KNOWN_INCIDENT_KINDS) {
    const mapping = INCIDENT_KIND_SOURCE[kind];
    if (mapping.skipEmissionCheck) {
      test.skip(`${kind}: emission check skipped — ${mapping.skipEmissionCheck}`, () => {
        // Intentionally empty — test.skip with a descriptive title records
        // WHY this kind's emission isn't scanned, without silently
        // dropping it from the suite's output.
      });
      continue;
    }

    test(`${kind}: ${mapping.file} contains at least one incident.recorded emission carrying this incidentKind`, () => {
      const source = readDomainSource(mapping.file);
      const pattern = new RegExp(`incidentKind:\\s*'${kind.replace('.', '\\.')}'`, 'g');
      let recordedEmissionCount = 0;
      for (const match of source.matchAll(pattern)) {
        const enclosing = enclosingObjectLiteral(source, match.index);
        if (enclosing !== null && /kind:\s*'incident\.recorded'/.test(enclosing)) recordedEmissionCount += 1;
      }
      expect(recordedEmissionCount, `${mapping.file} has no incident.recorded object literal carrying incidentKind: '${kind}'`).toBeGreaterThan(0);
    });
  }
});
