// T2.2 named tests (task-T2.2-brief.md) — real PowerState reducer behavior:
// pattern × jitter draw, surge windows, breaker trips, manual breaker.reset,
// site brownouts, power.rackDrawZeroed same-tick correction, and the
// coarse≡fine exact-aggregate billing guarantee (§3.2).
//
// Domain files (and their tests, same directory) only get the allow-listed
// imports (global-constraints.md) — no other domain's file, even a type,
// even relatively (verdigris.test.ts sets this precedent: TickContext is
// hand-assembled here, never via @core/reducer's makeTickContext). Cross-
// domain test state is built from `GameState['topology']`-style indexed
// types instead of importing topology.ts/assets.ts/contracts.ts directly.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '../balance';
import type { TickContext } from '../domain-module';
import { stubOnlyState } from '../fixtures/gameState.stubOnly';
import { contractId, offerId, placementId, rackId, roomId, rowId, siteId, slotId, type PlacementId } from '../ids';
import { hashRoll, makeRng } from '../prng';
import { selectorBag } from '../selectors';
import { TICKS_PER_DAY, tickToSeconds } from '../sim-time';
import type { GameState } from '../types';
import { initialPowerState, powerRealModule, type DrInterval, type PowerState, type SurgeWindow } from './power';

const SITE = siteId('site-1');
const ROOM = roomId('room-1');
const ROW = rowId('row-1');
const SLOT_1 = slotId('slot-1');
const RACK_1 = rackId('rack-1');
const OFFER = offerId('offer-1');
const CONTRACT = contractId('contract-1');
const PLACEMENT = placementId('placement-1');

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

// The exact jitter multiplier power's own reducer derives for PLACEMENT
// against stubOnlyState's fixture seed ('fixture') — computed the same way
// the implementation does, so tests can assert against a real number
// instead of duplicating a magic constant.
function expectedJitter(): number {
  const roll = hashRoll('fixture', PLACEMENT, 'jitter', 0);
  return 1 + (roll * 2 - 1) * BALANCE.contractJitter;
}

// One site / one room / one row / one slotted online rack / one active
// unsuspended placement — every dimension override-able so each test
// isolates exactly the one thing it's exercising. feedCapacityMW and
// breakerLimitMW default huge so a test opts INTO a trip/brownout rather
// than tripping one by accident.
function makeState(
  overrides: {
    feedCapacityMW?: number;
    breakerLimitMW?: number;
    maxDrawMW?: number;
    archetype?: 'inference' | 'batch';
    rackOnline?: boolean;
    placementSuspended?: boolean;
    power?: Partial<PowerState>;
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
        facilityFeedCapacityMW: 1000, // power's own tests don't exercise thermal's throttle — generous, non-constraining default
      },
    },
    rows: {
      [ROW]: { id: ROW, roomId: ROOM, floorPosition: 1, breakerLimitMW: overrides.breakerLimitMW ?? 1000, breakerUpgrade: 'none', energized: true },
    },
    slots: { [SLOT_1]: { id: SLOT_1, rowId: ROW, rackId: RACK_1 } },
  };

  const assets: GameState['assets'] = {
    racks: {
      [RACK_1]: {
        id: RACK_1,
        tier: 'AC1',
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
    coolingUnits: {},
    tools: {},
    preventedFailureCount: 0,
    unlockedTiers: ['AC1'],
    lifetimeAggregates: { failures: 0, repairs: 0, maintenances: 0 },
    overTempRooms: {},
    nextAssetSeq: 1,
    generationLaunches: { fired: [] },
  };

  const contracts: GameState['contracts'] = {
    board: {},
    active: {
      [CONTRACT]: {
        id: CONTRACT,
        offer: {
          id: OFFER,
          archetype: overrides.archetype ?? 'inference',
          workloadClass: 'cpu',
          requiredTier: 'AC1',
          computeSlots: 1,
          maxDrawMW: overrides.maxDrawMW ?? 1,
          ratePerHourCents: 0,
          durationTicks: null,
          slaUptimePct: 99,
          expiresAtTick: 1_000_000,
          anchor: false,
        },
        acceptedAtTick: 0,
        placements: [PLACEMENT],
        outages: [],
        breaches: 0,
        cancelled: false,
        anchorVariant: null,
        anchorBonusStars: null,
        anchorSignedTier: null,
      },
    },
    placements: {
      [PLACEMENT]: { id: PLACEMENT, contractId: CONTRACT, rackId: RACK_1, suspended: overrides.placementSuspended ?? false, suspendedReason: null },
    },
    repPoints: {},
    anchorSlot: {},
    history: [],
    lifetime: { completed: 0, cancelled: 0, breached: 0 },
    // Additive contracts fields (task-T4.2-brief.md) — no board refresh/rep
    // accrual has happened against this synthetic fixture.
    nextBoardRefreshTick: {},
    nextRepAccrualTick: null,
    pendingBreachEvaluation: [],
    anchorOfferState: {},
  };

  const power: PowerState = { ...initialPowerState(), ...overrides.power };

  return { ...stubOnlyState, topology, assets, contracts, power };
}

describe('powerRealModule.tick — pattern evaluation (task-T2.2-brief.md)', () => {
  test('inference placement at step i draws patterns.inference[i] × maxDraw × its fixed jitter', () => {
    const tick = 10;
    // Pre-expired surge window (started well outside the 5-tick window) so
    // this tick exercises the plain pattern path, not the surge multiplier.
    const staleSurge: SurgeWindow = { placementId: PLACEMENT, startedAtTick: tick - BALANCE.surge.durationTicks };
    const state = makeState({ archetype: 'inference', maxDrawMW: 10, power: { surges: [staleSurge] } });
    const ctx = makeCtx(state, tick);

    const { state: next } = powerRealModule.tick(state.power, ctx);

    const patternStep10 = BALANCE.patterns.inference[10] ?? 0;
    const expectedMW = patternStep10 * 10 * expectedJitter();
    expect(next.rowDraw[ROW]?.instantaneousMW).toBeCloseTo(expectedMW, 9);
    expect(next.rowDraw[ROW]?.breakerTripped).toBe(false);
  });

  test('jitter is stable across ticks (hashRoll timeIndex is the literal 0, not the tick)', () => {
    const stateAt0: GameState = makeState({
      archetype: 'batch',
      maxDrawMW: 1,
      power: { surges: [{ placementId: PLACEMENT, startedAtTick: -100 }] },
    });
    const stateAt40: GameState = makeState({
      archetype: 'batch',
      maxDrawMW: 1,
      power: { surges: [{ placementId: PLACEMENT, startedAtTick: -100 }] },
    });

    const resultAt0 = powerRealModule.tick(stateAt0.power, makeCtx(stateAt0, 0));
    const resultAt40 = powerRealModule.tick(stateAt40.power, makeCtx(stateAt40, 40));

    // patterns.batch[0] === patterns.batch[40] === 1.0 (balance.ts, indices
    // 0-14 and 30-44 are both the "full load" block) — so if jitter were
    // re-rolled per tick (e.g. keyed off the tick), these two independent
    // computations would differ; they must be identical.
    expect(resultAt0.state.rowDraw[ROW]?.instantaneousMW).toBe(resultAt40.state.rowDraw[ROW]?.instantaneousMW);
  });
});

describe('powerRealModule.tick — surge window (task-T2.2-brief.md)', () => {
  test('first 5 ticks after start draw 115%, tick 6 (elapsed 5) back to pattern', () => {
    // patterns.batch[0..5] are all 1.0 (balance.ts) — isolates the surge
    // multiplier from pattern-step variation across the 6 sequential ticks.
    let state = makeState({ archetype: 'batch', maxDrawMW: 1 });
    const jitter = expectedJitter();
    const baseMW = 1 * jitter;

    for (let tick = 0; tick < 5; tick++) {
      const { state: next } = powerRealModule.tick(state.power, makeCtx(state, tick));
      expect(next.rowDraw[ROW]?.instantaneousMW).toBeCloseTo(baseMW * BALANCE.surge.multiplier, 9);
      expect(next.surges).toEqual([{ placementId: PLACEMENT, startedAtTick: 0 }]);
      state = { ...state, power: next };
    }

    // 6th tick (tick index 5): elapsed = 5 - 0 = 5, no longer < 5 -> surge over.
    // The entry itself persists (still continuously drawing, same
    // startedAtTick) — only the derived `surging` flag flips off; the
    // entry is dropped only once the placement stops being visited at all
    // (suspended/offline/tripped), which this steady-state tick isn't.
    const { state: afterSurge } = powerRealModule.tick(state.power, makeCtx(state, 5));
    expect(afterSurge.rowDraw[ROW]?.instantaneousMW).toBeCloseTo(baseMW, 9);
    expect(afterSurge.surges).toEqual([{ placementId: PLACEMENT, startedAtTick: 0 }]);
  });

  test('a tripped row drops its placements’ surge windows the tick AFTER it trips; resuming later opens a fresh one (restart)', () => {
    const trippedState = makeState({
      breakerLimitMW: 0.01, // guarantees an immediate trip this tick
      archetype: 'batch',
      maxDrawMW: 1,
    });
    const { state: afterTrip } = powerRealModule.tick(trippedState.power, makeCtx(trippedState, 0));
    expect(afterTrip.rowDraw[ROW]?.breakerTripped).toBe(true);
    // The tripping tick itself still walked placements (draw had to be
    // computed to know it exceeded the limit) — so a surge window opens
    // same as any other fresh start.
    expect(afterTrip.surges).toEqual([{ placementId: PLACEMENT, startedAtTick: 0 }]);

    // The NEXT tick: the row is now known-tripped, so placements are never
    // walked at all — the entry is dropped, ready for a fresh window on reset.
    const nextState = { ...trippedState, power: afterTrip };
    const { state: afterOneMore } = powerRealModule.tick(afterTrip, makeCtx(nextState, 1));
    expect(afterOneMore.surges).toEqual([]);
  });
});

describe('powerRealModule.tick — breaker-trip threshold (task-T2.2-brief.md)', () => {
  test('13.01 MW draw on a 13 MW row trips the breaker and records an incident', () => {
    const jitter = expectedJitter();
    // patterns.batch[0] === 1.0, no surge (pre-expired window) -> instantaneousMW === maxDrawMW × jitter exactly.
    const state = makeState({
      breakerLimitMW: 13,
      archetype: 'batch',
      maxDrawMW: 13.01 / jitter,
      power: { surges: [{ placementId: PLACEMENT, startedAtTick: -100 }] },
    });

    const { state: next, events } = powerRealModule.tick(state.power, makeCtx(state, 0));

    expect(next.rowDraw[ROW]?.instantaneousMW).toBeCloseTo(13.01, 9);
    expect(next.rowDraw[ROW]?.breakerTripped).toBe(true);
    expect(events).toEqual([
      { kind: 'incident.recorded', siteId: SITE, incidentKind: 'breaker.tripped', severity: 'warn', refId: ROW, atTick: 0 },
    ]);
  });

  test('12.99 MW draw on a 13 MW row does not trip', () => {
    const jitter = expectedJitter();
    const state = makeState({
      breakerLimitMW: 13,
      archetype: 'batch',
      maxDrawMW: 12.99 / jitter,
      power: { surges: [{ placementId: PLACEMENT, startedAtTick: -100 }] },
    });

    const { state: next, events } = powerRealModule.tick(state.power, makeCtx(state, 0));

    expect(next.rowDraw[ROW]?.instantaneousMW).toBeCloseTo(12.99, 9);
    expect(next.rowDraw[ROW]?.breakerTripped).toBe(false);
    expect(events).toEqual([]);
  });

  test('trip suspends all row placements’ draw to 0 the next tick', () => {
    const alreadyTripped: PowerState = {
      ...initialPowerState(),
      rowDraw: { [ROW]: { instantaneousMW: 13.01, breakerTripped: true } },
    };
    const state = makeState({ archetype: 'batch', maxDrawMW: 5, power: alreadyTripped });

    const { state: next, events } = powerRealModule.tick(state.power, makeCtx(state, 1));

    expect(next.rowDraw[ROW]).toEqual({ instantaneousMW: 0, breakerTripped: true });
    expect(events).toEqual([]); // already recorded — no re-fire while still tripped
  });
});

describe('powerRealModule.applyAction — breaker.reset (task-T2.2-brief.md)', () => {
  function trippedFixture(maxDrawMW: number): GameState {
    const alreadyTripped: PowerState = {
      ...initialPowerState(),
      rowDraw: { [ROW]: { instantaneousMW: 999, breakerTripped: true } },
    };
    return makeState({ breakerLimitMW: 13, archetype: 'batch', maxDrawMW, power: alreadyTripped });
  }

  test('rejected while the projected all-restart surge sum exceeds the breaker limit', () => {
    const jitter = expectedJitter();
    // At 115% surge, this maxDrawMW alone would draw ~14.95 MW > 13 MW limit.
    const state = trippedFixture(13 / jitter);
    const ctx = makeCtx(state, 100);

    const { state: next, events } = powerRealModule.applyAction(state.power, { kind: 'breaker.reset', rowId: ROW }, ctx);

    expect(next).toBe(state.power); // unchanged
    expect(next.rowDraw[ROW]?.breakerTripped).toBe(true);
    expect(events).toEqual([]);
  });

  test('accepted when the projected surge sum stays within the limit — emits power.breakerReset + incident.resolved', () => {
    const jitter = expectedJitter();
    // At 115% surge this draws ~5.75 MW, comfortably under the 13 MW limit.
    const state = trippedFixture(5 / jitter);
    const ctx = makeCtx(state, 100);

    const { state: next, events } = powerRealModule.applyAction(state.power, { kind: 'breaker.reset', rowId: ROW }, ctx);

    expect(next.rowDraw[ROW]?.breakerTripped).toBe(false);
    expect(next.rowDraw[ROW]?.instantaneousMW).toBeCloseTo(5 * BALANCE.surge.multiplier, 9);
    expect(next.surges).toEqual([{ placementId: PLACEMENT, startedAtTick: 100 }]); // restart opens a fresh surge
    expect(events).toEqual([
      { kind: 'power.breakerReset', rowId: ROW },
      { kind: 'incident.resolved', incidentKind: 'breaker.tripped', refId: ROW },
    ]);
  });

  test('a no-op action kind and a reset on a row that is not tripped are both no-ops', () => {
    const state = makeState({ archetype: 'batch', maxDrawMW: 1 });
    const ctx = makeCtx(state, 0);

    const untripped = powerRealModule.applyAction(state.power, { kind: 'breaker.reset', rowId: ROW }, ctx);
    expect(untripped.state).toBe(state.power);
    expect(untripped.events).toEqual([]);

    const unknownRow = powerRealModule.applyAction(state.power, { kind: 'breaker.reset', rowId: rowId('row-does-not-exist') }, ctx);
    expect(unknownRow.state).toBe(state.power);
    expect(unknownRow.events).toEqual([]);
  });

  // task-BI0 (recorded decision, closes B2.3's deferred review finding):
  // manual reset's admission check now projects the same conservative,
  // DR-UNSCALED draw as the tier-3 staggered auto-restart (unscaledRestartDrawMW).
  // Before this fix, manual reset used the real (possibly DR-curtailed)
  // placementDrawMW for its OWN admission check — during an active DR
  // interval this under-projects and could admit a restart that immediately
  // re-trips the instant the interval ends and draw unscales back to full.
  test('during an active DR interval, a restart that would pass the DR-scaled projection but exceed the limit unscaled is rejected', () => {
    const jitter = expectedJitter();
    // base = maxDrawMW × jitter (batch pattern[0] === 1.0). Chosen so the
    // REAL (curtailed) restart draw comfortably clears the 13 MW limit, but
    // the FULL, DR-uncurtailed surge draw (what this row would draw the
    // instant the DR interval ends) would not.
    const maxDrawMW = 20 / jitter;
    const activeDr: DrInterval = {
      id: 'dr-manual-reset-test',
      siteId: SITE,
      startTick: 0,
      durationTicks: 1_000_000,
      curtailFraction: 0.5,
      paymentCentsPerMWhAvoided: 0,
    };
    const trippedWithDr: PowerState = {
      ...initialPowerState(),
      rowDraw: { [ROW]: { instantaneousMW: 999, breakerTripped: true } },
      drCurtailment: [activeDr],
    };
    const state = makeState({ breakerLimitMW: 13, archetype: 'batch', maxDrawMW, power: trippedWithDr });
    const ctx = makeCtx(state, 100);

    // Sanity: confirms this test actually exercises the scaled/unscaled
    // divergence, not just any rejection.
    const scaledProjection = maxDrawMW * jitter * BALANCE.surge.multiplier * (1 - activeDr.curtailFraction);
    const unscaledProjection = maxDrawMW * jitter * BALANCE.surge.multiplier;
    expect(scaledProjection).toBeLessThanOrEqual(13);
    expect(unscaledProjection).toBeGreaterThan(13);

    const { state: next, events } = powerRealModule.applyAction(state.power, { kind: 'breaker.reset', rowId: ROW }, ctx);

    expect(next).toBe(state.power); // rejected — unchanged
    expect(next.rowDraw[ROW]?.breakerTripped).toBe(true);
    expect(events).toEqual([]);
  });
});

describe('powerRealModule.tick — Orchestration staggered breaker auto-restart (task-B2.3-brief.md, §3.4/§3.10)', () => {
  // Same jitter helper as expectedJitter() above, generalized to an
  // arbitrary placement id — needed once a test has more than one placement
  // on the row (each id rolls its own independent jitter).
  function expectedJitterFor(id: PlacementId): number {
    const roll = hashRoll('fixture', id, 'jitter', 0);
    return 1 + (roll * 2 - 1) * BALANCE.contractJitter;
  }

  function tier3Verdigris(): GameState['verdigris'] {
    return { perSite: { [SITE]: { tier: 3, trial: null } } };
  }

  function tierNVerdigris(tier: 0 | 1 | 2): GameState['verdigris'] {
    return { perSite: { [SITE]: { tier, trial: null } } };
  }

  // N placements/racks/slots/contracts all on the same ROW — makeState()
  // above only wires up exactly one, so staggering (which needs several
  // candidates to queue) gets its own bespoke multi-placement fixture,
  // built the same structural way makeState does.
  function makeStaggerFixture(opts: { breakerLimitMW: number; maxDrawMW: number; placementCount: number; power?: Partial<PowerState> }): {
    state: GameState;
    placementIds: PlacementId[];
  } {
    const entries = Array.from({ length: opts.placementCount }, (_, i) => ({
      placementId: placementId(`stagger-placement-${String(i + 1)}`),
      rackId: rackId(`stagger-rack-${String(i + 1)}`),
      slotId: slotId(`stagger-slot-${String(i + 1)}`),
      contractId: contractId(`stagger-contract-${String(i + 1)}`),
      offerId: offerId(`stagger-offer-${String(i + 1)}`),
    }));

    const topology: GameState['topology'] = {
      sites: { [SITE]: { id: SITE, name: 'Test Site', feedCapacityMW: 1000, feedUpgradesPurchased: 0 } },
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
          facilityFeedCapacityMW: 1000,
        },
      },
      rows: { [ROW]: { id: ROW, roomId: ROOM, floorPosition: 1, breakerLimitMW: opts.breakerLimitMW, breakerUpgrade: 'none', energized: true } },
      slots: Object.fromEntries(entries.map((e) => [e.slotId, { id: e.slotId, rowId: ROW, rackId: e.rackId }])),
    };

    const assets: GameState['assets'] = {
      racks: Object.fromEntries(
        entries.map((e) => [
          e.rackId,
          {
            id: e.rackId,
            tier: 'AC1' as const,
            condition: 100,
            ageTicks: 0,
            purchaseCents: 0,
            purchasedAtTick: 0,
            location: { kind: 'slot' as const, slotId: e.slotId },
            online: true,
            scheduledFailure: null,
            history: [],
          },
        ]),
      ),
      coolingUnits: {},
      tools: {},
      preventedFailureCount: 0,
      unlockedTiers: ['AC1'],
      lifetimeAggregates: { failures: 0, repairs: 0, maintenances: 0 },
      overTempRooms: {},
      nextAssetSeq: 1,
      generationLaunches: { fired: [] },
    };

    const active: GameState['contracts']['active'] = {};
    const placements: GameState['contracts']['placements'] = {};
    for (const e of entries) {
      active[e.contractId] = {
        id: e.contractId,
        offer: {
          id: e.offerId,
          archetype: 'batch',
          workloadClass: 'cpu',
          requiredTier: 'AC1',
          computeSlots: 1,
          maxDrawMW: opts.maxDrawMW,
          ratePerHourCents: 0,
          durationTicks: null,
          slaUptimePct: 99,
          expiresAtTick: 1_000_000,
          anchor: false,
        },
        acceptedAtTick: 0,
        placements: [e.placementId],
        outages: [],
        breaches: 0,
        cancelled: false,
        anchorVariant: null,
        anchorBonusStars: null,
        anchorSignedTier: null,
      };
      placements[e.placementId] = { id: e.placementId, contractId: e.contractId, rackId: e.rackId, suspended: false, suspendedReason: null };
    }

    const contracts: GameState['contracts'] = {
      board: {},
      active,
      placements,
      repPoints: {},
      anchorSlot: {},
      history: [],
      lifetime: { completed: 0, cancelled: 0, breached: 0 },
      nextBoardRefreshTick: {},
      nextRepAccrualTick: null,
      pendingBreachEvaluation: [],
      anchorOfferState: {},
    };

    const power: PowerState = { ...initialPowerState(), ...opts.power };

    return {
      state: { ...stubOnlyState, topology, assets, contracts, power, verdigris: tier3Verdigris() },
      placementIds: entries.map((e) => e.placementId),
    };
  }

  test('tier < 3 leaves a tripped row fully manual — auto-restart never engages (unchanged alpha behavior)', () => {
    const alreadyTripped: PowerState = {
      ...initialPowerState(),
      rowDraw: { [ROW]: { instantaneousMW: 999, breakerTripped: true } },
    };
    let state = makeState({ breakerLimitMW: 1000, archetype: 'batch', maxDrawMW: 1, power: alreadyTripped });

    for (const tier of [0, 1, 2] as const) {
      state = { ...state, verdigris: tierNVerdigris(tier) };
      const { state: next, events } = powerRealModule.tick(state.power, makeCtx(state, 10));
      expect(next.rowDraw[ROW]).toEqual({ instantaneousMW: 0, breakerTripped: true });
      expect(next.surges).toEqual([]);
      expect(events).toEqual([]);
    }
  });

  test('tier >= 3: restart begins the very next tick; exactly one placement joins per surge window; the row draw never exceeds the breaker limit at any point during recovery; the breakerReset/incident.resolved pair fires exactly once, on the tick the row is fully restored', () => {
    const { state: fixture, placementIds } = makeStaggerFixture({
      breakerLimitMW: 7, // >= worst-case-jitter 3-active sum (~6.615 MW, see task-B2.3-report.md) but well under the naive simultaneous-restart sum (~10.35 MW)
      maxDrawMW: 2,
      placementCount: 3,
      power: { rowDraw: { [ROW]: { instantaneousMW: 999, breakerTripped: true } } },
    });

    let state = fixture;
    const restoredCountsByTick: number[] = [];

    for (let t = 0; t <= 14; t++) {
      const { state: next, events } = powerRealModule.tick(state.power, makeCtx(state, t));

      // Property invariant: at every single tick of the recovery, the row's
      // actual (billed) draw never exceeds its breaker limit — the whole
      // point of staggering the restart.
      expect(next.rowDraw[ROW]?.instantaneousMW ?? 0).toBeLessThanOrEqual(7);

      const restoredCount = next.surges.filter((w) => placementIds.includes(w.placementId)).length;
      restoredCountsByTick.push(restoredCount);

      const resetEvents = events.filter((e) => e.kind === 'power.breakerReset' || e.kind === 'incident.resolved');
      if (restoredCount === placementIds.length) {
        // Fully restored this tick (or already was) — the pair fires
        // exactly on the tick the LAST placement joins, never again after.
        expect(next.rowDraw[ROW]?.breakerTripped).toBe(false);
        if (t === 10) {
          expect(resetEvents).toEqual([
            { kind: 'power.breakerReset', rowId: ROW },
            { kind: 'incident.resolved', incidentKind: 'breaker.tripped', refId: ROW },
          ]);
        } else {
          expect(resetEvents).toEqual([]); // already resolved earlier — never re-fires
        }
      } else {
        expect(next.rowDraw[ROW]?.breakerTripped).toBe(true);
        expect(resetEvents).toEqual([]);
      }

      state = { ...state, power: next };
    }

    // Exactly one new placement joins every 5th tick (0, 5, 10) — never more
    // than one per window, and the row is fully restored by tick 10.
    expect(restoredCountsByTick).toEqual([
      1, 1, 1, 1, 1, // ticks 0-4
      2, 2, 2, 2, 2, // ticks 5-9
      3, 3, 3, 3, 3, // ticks 10-14
    ]);
  });

  test('fix round 1 (reviewer-caught bug): a NATURAL trip — tick()\'s own computation, not a hand-set fixture — on an already-tier-3 site still genuinely staggers the recovery, never jumping straight to "fully restored" off the trip tick\'s own stale surge entries', () => {
    // breakerLimitMW = 6.7 sits strictly between the staggered worst-case
    // peak (~6.341 MW: 2 non-surging + 1 fresh-surging placement, computed
    // the same way the "restart begins the very next tick" test above
    // derives its own 7 MW limit) and the simultaneous-restart sum (~6.950
    // MW: all 3 placements fresh and surging together at tick 0) — small
    // enough that tick()'s OWN computation trips the breaker naturally on
    // the very first tick (no hand-set PowerState), large enough that the
    // staggered recovery can still fully restore.
    const { state: fixture, placementIds } = makeStaggerFixture({
      breakerLimitMW: 6.7,
      maxDrawMW: 2,
      placementCount: 3,
      // No power override: the row starts completely fresh/untripped, just
      // like a brand-new placement set — tick() itself must discover the
      // trip, not be handed one.
    });

    const { state: afterTrip, events: tripEvents } = powerRealModule.tick(fixture.power, makeCtx(fixture, 0));
    expect(afterTrip.rowDraw[ROW]?.breakerTripped).toBe(true); // tick()'s own computation tripped it — nothing hand-set
    expect(tripEvents).toEqual([
      { kind: 'incident.recorded', siteId: SITE, incidentKind: 'breaker.tripped', severity: 'warn', refId: ROW, atTick: 0 },
    ]);
    // The exact precondition the bug needs: the trip tick's own plain
    // per-placement loop (task-T2.2-brief.md's pre-existing behavior, see
    // the "drops its placements' surge windows the tick AFTER it trips"
    // test above) pushes a surge entry for every placement BEFORE
    // breakerTripped is known — so all 3 are present here, none of them a
    // genuine restart.
    expect(afterTrip.surges.filter((w) => placementIds.includes(w.placementId))).toHaveLength(3);

    let state = { ...fixture, power: afterTrip };
    const restoredCountsByTick: number[] = [];
    const resetEventTicks: number[] = [];

    for (let t = 1; t <= 15; t++) {
      const { state: next, events } = powerRealModule.tick(state.power, makeCtx(state, t));

      // Property invariant, ticks 1-15: draw never re-exceeds the limit at
      // any point of the recovery — the bug this test guards against would
      // recommit the full ~6.950 MW trip draw on tick 1 alone, well over
      // 6.7.
      expect(next.rowDraw[ROW]?.instantaneousMW ?? 0).toBeLessThanOrEqual(6.7);

      const restoredCount = next.surges.filter((w) => placementIds.includes(w.placementId)).length;
      restoredCountsByTick.push(restoredCount);

      if (events.some((e) => e.kind === 'power.breakerReset')) resetEventTicks.push(t);

      expect(next.rowDraw[ROW]?.breakerTripped).toBe(restoredCount !== placementIds.length);

      state = { ...state, power: next };
    }

    // Genuine staggering: exactly one new placement joins every 5th tick
    // (1, 6, 11) — the bug would instead show [3, 3, 3, ...] from tick 1
    // onward (all 3 stale entries misread as already restored).
    expect(restoredCountsByTick).toEqual([
      1, 1, 1, 1, 1, // ticks 1-5
      2, 2, 2, 2, 2, // ticks 6-10
      3, 3, 3, 3, 3, // ticks 11-15
    ]);

    // Resolve pair fires exactly once, on the tick full restore is reached
    // (tick 11) — not on tick 1 (the bug) and not more than once.
    expect(resetEventTicks).toEqual([11]);
  });

  test('fix round 2 (adjudicated ACCEPT AS INTENDED): a mid-recovery pattern-cycled drift above the limit sheds load and re-staggers, never re-committing an over-limit draw from the recovery path itself, and still reaches full restore once the pattern dips back under', () => {
    // 3 placements, batch archetype (patterns.batch is an exact 15-tick-flat
    // step function: 1.0 for ticks 0-14/30-44, 0.25 for 15-29/45-59 — real
    // production balance data, not a synthetic pattern), maxDrawMW = 10.
    // breakerLimitMW = 8.5 is chosen (see task-B2.3-report.md's fix-round-2
    // section for the exact arithmetic, cross-checked against a standalone
    // simulation before writing this test) so that:
    //  - a single placement's LOW-pattern (0.25), freshly-surging admission
    //    fits (~2.97 MW) — recovery can begin and progress during a trough.
    //  - two already-restored placements' LOW-pattern steady sum
    //    (~5.45 MW) still fits — so both get admitted before the row ever
    //    reaches the next pattern peak.
    //  - those SAME two placements' HIGH-pattern (1.0) steady sum
    //    (~20.32 MW) does NOT fit — once the pattern cycles up, their real,
    //    already-admitted draw alone blows straight past the limit with NO
    //    new admission involved at all. This is the drift.
    //  - all three placements' LOW-pattern steady+surge sum (~7.93 MW)
    //    fits — so full restore is still reachable once the pattern dips
    //    back under.
    // Tried and rejected: hand-setting a "2 of 3 restored, mid-recovery"
    // starting PowerState directly (skipping the earlier real admissions)
    // — that would still exercise the guard's read of `state.rowDraw`/
    // `state.surges` correctly, but the coordinator's ask was explicit that
    // the DRAW itself (the drift) must come from the real pattern/jitter
    // path, not be asserted against fabricated numbers; starting from
    // `breakerTripped: true` at a chosen tick (t=20, already-precedented by
    // every other fixture test in this file, including the fix-round-1
    // test above) and letting every subsequent number — the two early
    // admissions, the drift, the shed-to-zero retries, the eventual
    // recovery — come out of real `tick()` calls proved entirely
    // practical; no impractical part was found.
    const { state: fixture, placementIds } = makeStaggerFixture({
      breakerLimitMW: 8.5,
      maxDrawMW: 10,
      placementCount: 3,
      power: { rowDraw: { [ROW]: { instantaneousMW: 999, breakerTripped: true } } },
    });

    let state = { ...fixture, power: { ...fixture.power } };
    const restoredCountsByTick: number[] = [];
    const instantaneousMWByTick: number[] = [];
    const resetEventTicks: number[] = [];

    for (let t = 20; t <= 57; t++) {
      const { state: next, events } = powerRealModule.tick(state.power, makeCtx(state, t));

      const restoredCount = next.surges.filter((w) => placementIds.includes(w.placementId)).length;
      restoredCountsByTick.push(restoredCount);
      instantaneousMWByTick.push(next.rowDraw[ROW]?.instantaneousMW ?? 0);
      if (events.some((e) => e.kind === 'power.breakerReset')) resetEventTicks.push(t);

      state = { ...state, power: next };
    }

    const tickAt = (tick: number): number => tick - 20; // index into the per-tick arrays above

    // Two placements genuinely restore during the first LOW-pattern window
    // (ticks 20 and 25), well before the row is fully restored (3rd still
    // pending) — this is real staggering via the real admission path, not
    // hand-set.
    expect(restoredCountsByTick[tickAt(24)]).toBe(1);
    expect(restoredCountsByTick[tickAt(29)]).toBe(2);
    expect(instantaneousMWByTick[tickAt(29)]).toBeLessThanOrEqual(8.5);

    // Tick 30: the pattern cycles from 0.25 to 1.0 — the SAME two already-
    // restored placements' real draw (no new admission this tick) drifts
    // to ~20.32 MW, over the limit. This is the accepted drift itself, not
    // a violation to guard against — asserted here as the test's own
    // precondition proof that the scenario is real.
    expect(instantaneousMWByTick[tickAt(30)]).toBeGreaterThan(8.5);
    expect(restoredCountsByTick[tickAt(30)]).toBe(2); // still 2 — nothing NEW admitted this tick, the drift is the existing set alone

    // From the very next tick onward, the recovery path itself never
    // re-commits an over-limit draw again — the load-shedding kicks in
    // immediately (never staying stuck recommitting the drifted-up value).
    for (let t = 31; t <= 57; t++) {
      expect(instantaneousMWByTick[tickAt(t)]).toBeLessThanOrEqual(8.5);
    }

    // Shed to at most one admission (here: shed all the way to zero, the
    // maximally conservative outcome, comfortably satisfying "at most
    // one") for as long as the pattern stays at its HIGH block (ticks
    // 31-44) — the re-admission attempt every tick genuinely fails against
    // the real (still-high) pattern value, it isn't just stuck.
    for (let t = 31; t <= 44; t++) {
      expect(restoredCountsByTick[tickAt(t)]).toBe(0);
    }

    // No admission ever jumps the restored count by more than 1 in a single
    // tick (drops — the shed itself — are unbounded; only increases are
    // capped at exactly one per tick, the whole point of staggering).
    for (let i = 1; i < restoredCountsByTick.length; i++) {
      const prev = restoredCountsByTick[i - 1] ?? 0;
      const curr = restoredCountsByTick[i] ?? 0;
      expect(curr - prev).toBeLessThanOrEqual(1);
    }

    // Recovery re-staggers and reaches full restore once the pattern dips
    // back under the limit (tick 45 onward: re-admits placement 1, then 2,
    // then the 3rd — never previously admitted at all — at tick 55).
    expect(restoredCountsByTick[tickAt(45)]).toBe(1);
    expect(restoredCountsByTick[tickAt(50)]).toBe(2);
    expect(restoredCountsByTick[tickAt(55)]).toBe(3);
    expect(instantaneousMWByTick[tickAt(55)]).toBeLessThanOrEqual(8.5);

    // Resolve pair fires exactly once — on tick 55, true full restore —
    // never on tick 30 (the drift) or anywhere the row only partially
    // recovered.
    expect(resetEventTicks).toEqual([55]);
  });

  test('admission is checked against the UNSCALED draw, never the DR-curtailed draw — conservative so recovery can never overshoot once curtailment ends (recorded decision, task-B2.3-brief.md)', () => {
    const jitter = expectedJitter();
    const activeInterval: DrInterval = {
      id: 'dr-conservative-fixture',
      siteId: SITE,
      startTick: -10,
      durationTicks: 100, // covers tick 0
      curtailFraction: 0.5,
      paymentCentsPerMWhAvoided: 12_000,
    };
    const trippedWithDr: PowerState = {
      ...initialPowerState(),
      rowDraw: { [ROW]: { instantaneousMW: 0, breakerTripped: true } },
      drCurtailment: [activeInterval],
    };

    // Unscaled surging draw = 10 x 1.15 = 11.5 MW; the REAL (DR-curtailed)
    // surging draw would be 11.5 x 0.5 = 5.75 MW. A limit of 8 sits strictly
    // between the two: comfortably fits the curtailed figure, but not the
    // unscaled one.
    const tightState = { ...makeState({ breakerLimitMW: 8, archetype: 'batch', maxDrawMW: 10 / jitter, power: trippedWithDr }), verdigris: tier3Verdigris() };
    const { state: tightNext, events: tightEvents } = powerRealModule.tick(tightState.power, makeCtx(tightState, 0));

    // If admission were checked against the curtailed (real) draw, this
    // would be admitted now (5.75 < 8). The recorded decision requires
    // checking the UNSCALED figure (11.5 > 8) instead, so it must NOT be
    // admitted.
    expect(tightNext.rowDraw[ROW]).toEqual({ instantaneousMW: 0, breakerTripped: true });
    expect(tightNext.surges).toEqual([]);
    expect(tightEvents).toEqual([]);

    // With headroom above even the unscaled figure, the same DR interval no
    // longer blocks admission — proving this is "reject when the
    // conservative figure doesn't fit", not "DR active => always reject".
    const roomyState = { ...makeState({ breakerLimitMW: 13, archetype: 'batch', maxDrawMW: 10 / jitter, power: trippedWithDr }), verdigris: tier3Verdigris() };
    const { state: roomyNext } = powerRealModule.tick(roomyState.power, makeCtx(roomyState, 0));

    expect(roomyNext.rowDraw[ROW]?.breakerTripped).toBe(false);
    expect(roomyNext.rowDraw[ROW]?.instantaneousMW).toBeCloseTo(11.5 * 0.5, 9); // actual BILLED draw is still the real, curtailed figure
  });

  test('a manually-triggered surge candidate is unaffected — expectedJitterFor cross-check against expectedJitter for the shared PLACEMENT id', () => {
    // Sanity check that the generalized per-id jitter helper above agrees
    // with the single-placement helper for the same id — guards against a
    // copy/paste divergence between the two.
    expect(expectedJitterFor(PLACEMENT)).toBe(expectedJitter());
  });
});

describe('powerRealModule.tick — site brownout (task-T2.2-brief.md)', () => {
  test('fires only when site draw exceeds site feed, and lasts exactly 60 ticks', () => {
    const jitter = expectedJitter();
    const state = makeState({
      feedCapacityMW: 5,
      breakerLimitMW: 1000, // no breaker trip in play — isolate brownout
      archetype: 'batch',
      maxDrawMW: 6 / jitter, // draws exactly 6 MW > 5 MW feed
      power: { surges: [{ placementId: PLACEMENT, startedAtTick: -100 }] },
    });

    // tick 180 (≡ 0 mod 60) lands in patterns.batch's "full load" block, so
    // the configured maxDrawMW × jitter draws exactly 6 MW, unmodified by
    // the pattern step.
    const { state: next, events } = powerRealModule.tick(state.power, makeCtx(state, 180));

    expect(next.siteBrownoutUntilTick[SITE]).toBe(180 + BALANCE.brownoutDurationTicks);
    expect(events).toEqual([
      { kind: 'incident.recorded', siteId: SITE, incidentKind: 'power.brownout', severity: 'warn', refId: SITE, atTick: 180 },
    ]);
  });

  test('does not fire when draw stays within feed capacity', () => {
    const jitter = expectedJitter();
    const state = makeState({
      feedCapacityMW: 5,
      archetype: 'batch',
      maxDrawMW: 4 / jitter,
      power: { surges: [{ placementId: PLACEMENT, startedAtTick: -100 }] },
    });

    const { state: next, events } = powerRealModule.tick(state.power, makeCtx(state, 0));

    expect(next.siteBrownoutUntilTick[SITE] ?? 0).toBe(0);
    expect(events).toEqual([]);
  });

  test('an already-active brownout does not re-fire or extend while still over capacity', () => {
    const jitter = expectedJitter();
    const active: PowerState = { ...initialPowerState(), siteBrownoutUntilTick: { [SITE]: 260 } };
    const state = makeState({
      feedCapacityMW: 5,
      archetype: 'batch',
      maxDrawMW: 6 / jitter,
      power: active,
    });

    const { state: next, events } = powerRealModule.tick(state.power, makeCtx(state, 210));

    expect(next.siteBrownoutUntilTick[SITE]).toBe(260); // untouched, not re-extended
    expect(events).toEqual([]); // no re-fire while already active
  });

  test('once the window elapses, a still-overdrawn site resolves the old incident and opens a new one in the same depth-1 array (review round 1 fix)', () => {
    const jitter = expectedJitter();
    // 240 (≡ 0 mod 60, "full load" block) doubles as both the prior window's
    // expiry and this tick — tick === until means no longer active.
    const expired: PowerState = { ...initialPowerState(), siteBrownoutUntilTick: { [SITE]: 240 } };
    const state = makeState({
      feedCapacityMW: 5,
      archetype: 'batch',
      maxDrawMW: 6 / jitter,
      power: expired,
    });

    const { state: next, events } = powerRealModule.tick(state.power, makeCtx(state, 240));

    expect(next.siteBrownoutUntilTick[SITE]).toBe(240 + BALANCE.brownoutDurationTicks);
    // Resolve-then-reopen: incident.resolved for the expired window always
    // precedes the fresh incident.recorded, never the reverse.
    expect(events).toEqual([
      { kind: 'incident.resolved', incidentKind: 'power.brownout', refId: SITE },
      { kind: 'incident.recorded', siteId: SITE, incidentKind: 'power.brownout', severity: 'warn', refId: SITE, atTick: 240 },
    ]);
  });

  test('once the window elapses, a now-recovered site emits only the resolved incident and clears siteBrownoutUntilTick (review round 1 fix)', () => {
    const jitter = expectedJitter();
    const expired: PowerState = { ...initialPowerState(), siteBrownoutUntilTick: { [SITE]: 240 } };
    const state = makeState({
      feedCapacityMW: 1000, // draw is now comfortably within feed — recovered
      archetype: 'batch',
      maxDrawMW: 6 / jitter,
      power: expired,
    });

    const { state: next, events } = powerRealModule.tick(state.power, makeCtx(state, 240));

    expect(next.siteBrownoutUntilTick[SITE]).toBe(0); // explicitly cleared, not left stale at 240
    expect(events).toEqual([{ kind: 'incident.resolved', incidentKind: 'power.brownout', refId: SITE }]);
  });

  test('the resolved incident fires exactly once — the tick after clearing, nothing re-fires', () => {
    const jitter = expectedJitter();
    const expired: PowerState = { ...initialPowerState(), siteBrownoutUntilTick: { [SITE]: 240 } };
    const recoveredState = makeState({ feedCapacityMW: 1000, archetype: 'batch', maxDrawMW: 6 / jitter, power: expired });

    const { state: afterResolve } = powerRealModule.tick(recoveredState.power, makeCtx(recoveredState, 240));
    const stateAtNextTick = { ...recoveredState, power: afterResolve };
    const { events: nextTickEvents } = powerRealModule.tick(afterResolve, makeCtx(stateAtNextTick, 241));

    expect(nextTickEvents).toEqual([]);
  });
});

describe('powerRealModule.applyEvent — power.rackDrawZeroed (task-T2.2-brief.md)', () => {
  test('zeroes exactly this rack’s already-computed contribution to its row', () => {
    const jitter = expectedJitter();
    const rowTotal: PowerState = {
      ...initialPowerState(),
      rowDraw: { [ROW]: { instantaneousMW: 10, breakerTripped: false } },
    };
    const state = makeState({ archetype: 'batch', maxDrawMW: 4 / jitter, power: rowTotal });
    const ctx = makeCtx(state, 0);

    const { state: next, events } = powerRealModule.applyEvent(state.power, { kind: 'power.rackDrawZeroed', rackId: RACK_1 }, ctx);

    expect(next.rowDraw[ROW]?.instantaneousMW).toBeCloseTo(10 - 4, 9);
    expect(events).toEqual([]);
  });

  test('other event kinds are a no-op', () => {
    const state = makeState();
    const ctx = makeCtx(state, 0);
    const result = powerRealModule.applyEvent(state.power, { kind: 'milestone.reached', milestone: 'firstRackPost' }, ctx);
    expect(result.state).toBe(state.power);
    expect(result.events).toEqual([]);
  });

  test('a rack with no current row contribution is a no-op (never goes negative)', () => {
    const state = makeState({ rackOnline: false }); // rack offline -> not visited by tick(), no row entry at all
    const ctx = makeCtx(state, 0);
    const result = powerRealModule.applyEvent(state.power, { kind: 'power.rackDrawZeroed', rackId: RACK_1 }, ctx);
    expect(result.state).toBe(state.power);
  });
});

describe('powerRealModule.nextScheduledEventTick (task-T2.2-brief.md)', () => {
  test('returns the earliest of any surge end or brownout end', () => {
    const state: PowerState = {
      ...initialPowerState(),
      surges: [
        { placementId: placementId('p1'), startedAtTick: 100 }, // ends 105
        { placementId: placementId('p2'), startedAtTick: 50 }, // ends 55
      ],
      siteBrownoutUntilTick: { [SITE]: 200, [siteId('site-2')]: 0 },
    };
    expect(powerRealModule.nextScheduledEventTick(state, 0)).toBe(55);
  });

  test('returns null with no surges and no active brownouts', () => {
    expect(powerRealModule.nextScheduledEventTick(initialPowerState(), 0)).toBeNull();
  });

  test('a stale (already-passed) candidate is filtered to `now` and does not mask a still-live one', () => {
    const state: PowerState = {
      ...initialPowerState(),
      surges: [
        { placementId: placementId('p1'), startedAtTick: 100 }, // ends 105 — stale once now >= 105
        { placementId: placementId('p2'), startedAtTick: 1000 }, // ends 1005 — still live
      ],
    };
    expect(powerRealModule.nextScheduledEventTick(state, 500)).toBe(1005);
  });
});

describe('powerRealModule — exact-aggregate billing (task-T2.2-brief.md, §3.2 coarse≡fine)', () => {
  test('3600 fine tick() calls ≡ one advanceContinuous(fromTick, fromTick + 3600) call, to the cent', () => {
    let warm = makeState({ feedCapacityMW: 1000, breakerLimitMW: 1000, archetype: 'batch', maxDrawMW: 1 });
    // Burn off the initial 5-tick surge (ticks 0-4 are still surging; the
    // window's elapsed count only reaches 5 — no longer < 5 — starting at
    // tick 5) so the steady-state window below has no surge transient in
    // either method (advanceContinuous never models one — see its own
    // file-level comment) — a fair apples-to-apples window. The tracking
    // entry itself persists (continuously drawing) — only its derived
    // `surging` flag is off from here on.
    for (let t = 0; t <= 5; t++) {
      const { state: next } = powerRealModule.tick(warm.power, makeCtx(warm, t));
      warm = { ...warm, power: next };
    }
    expect(warm.power.surges).toEqual([{ placementId: PLACEMENT, startedAtTick: 0 }]); // confirms steady state before the comparison starts

    const fromTick = 6;
    const totalTicks = 3600;
    const baseline = warm;

    let fine = baseline;
    for (let t = fromTick; t < fromTick + totalTicks; t++) {
      const { state: next } = powerRealModule.tick(fine.power, makeCtx(fine, t));
      fine = { ...fine, power: next };
    }

    const advanced = powerRealModule.advanceContinuous(baseline.power, fromTick, fromTick + totalTicks, makeCtx(baseline, fromTick));

    expect(advanced.energyBilledCents).toBeCloseTo(fine.power.energyBilledCents, 6);
    expect(advanced.energyBilledCents).toBeGreaterThan(0); // sanity: not a vacuous 0 === 0 pass
  });

  test('86400 fine tick() calls ≡ one advanceContinuous(fromTick, fromTick + 86400) call, to the cent, crossing all three tod bands (task-B2.1-brief.md)', () => {
    let warm = makeState({ feedCapacityMW: 1000, breakerLimitMW: 1000, archetype: 'batch', maxDrawMW: 1 });
    // Same surge-burn-off warmup as the 3600-tick test above, so the
    // steady-state window below has no surge transient in either method.
    for (let t = 0; t <= 5; t++) {
      const { state: next } = powerRealModule.tick(warm.power, makeCtx(warm, t));
      warm = { ...warm, power: next };
    }
    expect(warm.power.surges).toEqual([{ placementId: PLACEMENT, startedAtTick: 0 }]);

    const fromTick = 6;
    const totalTicks = TICKS_PER_DAY; // one full day cycle — crosses off-peak (0-6), baseline (6-14), peak (14-20), baseline (20-24) at least once
    const baseline = warm;

    let fine = baseline;
    for (let t = fromTick; t < fromTick + totalTicks; t++) {
      const { state: next } = powerRealModule.tick(fine.power, makeCtx(fine, t));
      fine = { ...fine, power: next };
    }

    const advanced = powerRealModule.advanceContinuous(baseline.power, fromTick, fromTick + totalTicks, makeCtx(baseline, fromTick));

    expect(advanced.energyBilledCents).toBeCloseTo(fine.power.energyBilledCents, 6);
    expect(advanced.energyBilledCents).toBeGreaterThan(0); // sanity: not a vacuous 0 === 0 pass
  });

  test('advanceContinuous is a no-op past a tripped row, and identity when nothing draws', () => {
    const alreadyTripped: PowerState = {
      ...initialPowerState(),
      rowDraw: { [ROW]: { instantaneousMW: 0, breakerTripped: true } },
    };
    const state = makeState({ archetype: 'batch', maxDrawMW: 5, power: alreadyTripped });
    const ctx = makeCtx(state, 0);

    const result = powerRealModule.advanceContinuous(state.power, 0, 3600, ctx);
    expect(result).toBe(state.power); // identity — tripped row contributes nothing, no cooling units either
  });
});

describe('powerRealModule — identity on the all-stub fixture', () => {
  test('tick/applyAction/applyEvent/advanceContinuous are all no-ops with no sites', () => {
    const ctx = makeCtx(stubOnlyState, 0);
    const tickResult = powerRealModule.tick(stubOnlyState.power, ctx);
    expect(tickResult.state).toBe(stubOnlyState.power);
    expect(tickResult.events).toEqual([]);
    expect(powerRealModule.nextScheduledEventTick(stubOnlyState.power, 0)).toBeNull();
    expect(powerRealModule.advanceContinuous(stubOnlyState.power, 0, 100, ctx)).toBe(stubOnlyState.power);
  });
});

describe('powerRealModule — demand response scheduling (task-B2.2-brief.md, §3.4)', () => {
  test('a site with no DR history yet is bootstrapped on its first tick(), deterministically per seed', () => {
    const state = makeState();
    const { state: next } = powerRealModule.tick(state.power, makeCtx(state, 0));

    const interval = next.drCurtailment.find((iv) => iv.siteId === SITE);
    expect(interval).toBeDefined();
    // >= minLeadTicks out (telegraphed), < meanIntervalTicks out (mean recurrence).
    expect(interval?.startTick).toBeGreaterThanOrEqual(BALANCE.dr.minLeadTicks);
    expect(interval?.startTick).toBeLessThan(BALANCE.dr.meanIntervalTicks);
    expect(interval?.durationTicks).toBeGreaterThanOrEqual(BALANCE.dr.durationTicks.min);
    expect(interval?.durationTicks).toBeLessThanOrEqual(BALANCE.dr.durationTicks.max);
    expect(interval?.curtailFraction).toBe(BALANCE.dr.curtailFraction);
    expect(interval?.paymentCentsPerMWhAvoided).toBe(BALANCE.dr.paymentCentsPerMWhAvoided);

    // Deterministic: an identical fixture (same seed) reproduces it exactly.
    const stateAgain = makeState();
    const { state: nextAgain } = powerRealModule.tick(stateAgain.power, makeCtx(stateAgain, 0));
    expect(nextAgain.drCurtailment).toEqual(next.drCurtailment);

    // A different seed produces a different schedule.
    const otherSeedState: GameState = { ...state, meta: { ...state.meta, seed: 'a-different-seed' } };
    const { state: nextOtherSeed } = powerRealModule.tick(otherSeedState.power, makeCtx(otherSeedState, 0));
    expect(nextOtherSeed.drCurtailment).not.toEqual(next.drCurtailment);
  });

  test('at interval end: pays out exactly once, retires the interval, and immediately schedules the next one — never overlapping, still >= minLeadTicks telegraphed', () => {
    const jitter = expectedJitter();
    const interval: DrInterval = {
      id: 'dr-fixture-1',
      siteId: SITE,
      startTick: 100,
      durationTicks: 2000,
      curtailFraction: BALANCE.dr.curtailFraction,
      paymentCentsPerMWhAvoided: BALANCE.dr.paymentCentsPerMWhAvoided,
    };
    const endTick = interval.startTick + interval.durationTicks;
    const state = makeState({
      archetype: 'batch',
      maxDrawMW: 10,
      power: { drCurtailment: [interval], surges: [{ placementId: PLACEMENT, startedAtTick: -100 }] },
    });

    const { state: next, events } = powerRealModule.tick(state.power, makeCtx(state, endTick));

    // Draw is back to full (uncurtailed) — the interval is no longer active at its own endTick.
    expect(next.rowDraw[ROW]?.instantaneousMW).toBeCloseTo(10 * jitter, 9);

    const remaining = next.drCurtailment.filter((iv) => iv.siteId === SITE);
    expect(remaining).toHaveLength(1); // old retired, exactly one new one scheduled
    expect(remaining[0]?.id).not.toBe(interval.id);
    expect(remaining[0]?.startTick).toBeGreaterThanOrEqual(endTick + BALANCE.dr.minLeadTicks); // non-overlapping + telegraphed

    const paymentEvents = events.filter((e) => e.kind === 'economy.drPaymentEarned');
    expect(paymentEvents).toHaveLength(1); // fires exactly once
    expect(paymentEvents[0]).toMatchObject({ kind: 'economy.drPaymentEarned', siteId: SITE });
    const amountCents = paymentEvents[0]?.kind === 'economy.drPaymentEarned' ? paymentEvents[0].amountCents : 0;
    expect(amountCents).toBeGreaterThan(0);

    // Exact avoided-MWh math: patterns.batch is 1.0 for the whole [100, 2100)
    // span mod 60 in the relevant blocks — cross-check against the closed-form
    // expectation (curtailFraction × maxDrawMW × jitter × durationTicks / 3600
    // hours, × paymentCentsPerMWhAvoided), tolerating only the batch pattern's
    // own 0.25 dips (computed independently below via the real pattern table,
    // not by re-deriving power.ts's own private cycle-sum code).
    let expectedAvoidedMWTicks = 0;
    for (let t = interval.startTick; t < endTick; t++) {
      const patternStep = BALANCE.patterns.batch[t % 60] ?? 0;
      expectedAvoidedMWTicks += patternStep * 10 * jitter;
    }
    const expectedAmountCents = Math.round(((expectedAvoidedMWTicks * interval.curtailFraction) / 3600) * interval.paymentCentsPerMWhAvoided);
    expect(amountCents).toBe(expectedAmountCents);
  });

  test('placement draw scales by (1 - curtailFraction) strictly during [startTick, endTick), full draw just outside it', () => {
    const jitter = expectedJitter();
    const interval: DrInterval = {
      id: 'dr-fixture-2',
      siteId: SITE,
      startTick: 100,
      durationTicks: 50, // ends at 150
      curtailFraction: 0.5,
      paymentCentsPerMWhAvoided: 12_000,
    };
    const state = makeState({
      archetype: 'batch',
      maxDrawMW: 10,
      power: { drCurtailment: [interval], surges: [{ placementId: PLACEMENT, startedAtTick: -100 }] },
    });

    // tick 99: just before — full draw.
    const { state: before } = powerRealModule.tick(state.power, makeCtx(state, 99));
    expect(before.rowDraw[ROW]?.instantaneousMW).toBeCloseTo(10 * jitter, 9);

    // tick 120: mid-interval — curtailed to 50%.
    const { state: during } = powerRealModule.tick(state.power, makeCtx(state, 120));
    expect(during.rowDraw[ROW]?.instantaneousMW).toBeCloseTo(10 * jitter * 0.5, 9);

    // tick 150 (== endTick, exclusive boundary): back to full draw.
    const { state: after } = powerRealModule.tick(state.power, makeCtx(state, 150));
    expect(after.rowDraw[ROW]?.instantaneousMW).toBeCloseTo(10 * jitter, 9);
  });

  test('nextScheduledEventTick reports BOTH the interval START and END (+1 each, dueTick+1 convention), each independently filtered to > now (task-BI0, reverts B2.2\'s end-only workaround)', () => {
    const interval: DrInterval = {
      id: 'dr-fixture-3',
      siteId: SITE,
      startTick: 500,
      durationTicks: 300,
      curtailFraction: 0.5,
      paymentCentsPerMWhAvoided: 12_000,
    };
    const state: PowerState = { ...initialPowerState(), drCurtailment: [interval] };

    // Before the interval has started: the START candidate (the smaller of
    // the two) wins — it's still live (> now).
    expect(powerRealModule.nextScheduledEventTick(state, 0)).toBe(501); // startTick + 1

    // The exact scenario B2.2's workaround existed to route around: `now`
    // has advanced past the start candidate (the SAME still-present
    // interval, unchanged) — start is filtered out, and the END candidate
    // (previously masked forever by an unfiltered Math.min) is what's
    // returned instead.
    expect(powerRealModule.nextScheduledEventTick(state, 501)).toBe(801); // startTick + durationTicks + 1

    // Once `now` has passed the end too, nothing remains from this interval.
    expect(powerRealModule.nextScheduledEventTick(state, 801)).toBeNull();
  });

  test('a continuously-drawing placement\'s permanently-stale surge candidate does not mask a pending DR interval end (task-BI0 regression — the exact masking flaw B2.2\'s investigation documented: task-B2.2-report.md / tests/integration/pairwise/power-catchup.test.ts)', () => {
    const interval: DrInterval = {
      id: 'dr-surge-mask',
      siteId: SITE,
      startTick: 50,
      durationTicks: 200, // ends at 250
      curtailFraction: 0.5,
      paymentCentsPerMWhAvoided: 12_000,
    };
    const state: PowerState = {
      ...initialPowerState(),
      // A placement continuously drawing since tick 0 — its SurgeWindow
      // entry is deliberately NEVER dropped for as long as the placement
      // keeps drawing (tick()'s own comment: dropping it would misread the
      // next tick as a fresh restart), so its derived "ends" candidate
      // (0 + SURGE_DURATION_TICKS = 5) is permanently stale the instant
      // `now` passes it — exactly the shape of the real bug: this candidate
      // never gets invalidated or refreshed on its own.
      surges: [{ placementId: placementId('p-continuous'), startedAtTick: 0 }],
      drCurtailment: [interval],
    };

    // now = 100: well past the surge's stale candidate (5) and the
    // interval's own start (51), but still before its end (251). Before
    // task-BI0, Math.min(...) over an UNFILTERED candidate set would have
    // returned the stale surge candidate (5) forever, masking this domain's
    // entire contribution — catchup.ts's own `t > from` guard would then
    // discard it outright, hiding the still-pending DR end from the
    // cross-domain scheduler. Filtering each candidate to `> now`
    // internally fixes this at the source.
    expect(powerRealModule.nextScheduledEventTick(state, 100)).toBe(251); // startTick + durationTicks + 1
  });

  test('advanceContinuous — coarse (one call across a whole DR interval) equals fine (tick-by-tick) energy billing to the cent', () => {
    let warm = makeState({ feedCapacityMW: 1000, breakerLimitMW: 1000, archetype: 'batch', maxDrawMW: 1 });
    for (let t = 0; t <= 5; t++) {
      const { state: next } = powerRealModule.tick(warm.power, makeCtx(warm, t));
      warm = { ...warm, power: next };
    }

    const interval: DrInterval = {
      id: 'dr-fixture-4',
      siteId: SITE,
      startTick: 200,
      durationTicks: 1800,
      curtailFraction: 0.5,
      paymentCentsPerMWhAvoided: 12_000,
    };
    const baseline = { ...warm, power: { ...warm.power, drCurtailment: [interval] } };

    const fromTick = 6;
    const totalTicks = 2500; // spans before/during/after the [200, 2000) interval

    let fine = baseline;
    for (let t = fromTick; t < fromTick + totalTicks; t++) {
      const { state: next } = powerRealModule.tick(fine.power, makeCtx(fine, t));
      fine = { ...fine, power: next };
    }

    const advanced = powerRealModule.advanceContinuous(baseline.power, fromTick, fromTick + totalTicks, makeCtx(baseline, fromTick));

    expect(advanced.energyBilledCents).toBeCloseTo(fine.power.energyBilledCents, 6);
    expect(advanced.energyBilledCents).toBeGreaterThan(0);
  });
});
