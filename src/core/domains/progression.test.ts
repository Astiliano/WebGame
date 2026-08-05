// T6.3 named tests (task-T6.3-brief.md) — real progression reducer:
// selector-polled milestone detection (one test per milestone trigger,
// the 0->1 prevented-failure boundary, no-double-fire) and tutorial-step
// sequencing.
//
// Hand-assembled TickContext rather than reducer.ts's makeTickContext — a
// domain test file only gets the allow-listed imports (global-
// constraints.md); @core/reducer is not one of them (same approach as
// workforce.test.ts/economy.test.ts). Other domains' fixture DATA is
// pulled in via relative __fixtures__ imports (same precedent as
// economy.test.ts importing contracts.realistic) — never another domain's
// reducer file itself.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '../balance';
import type { DomainEvent } from '../domain-events';
import type { TickContext } from '../domain-module';
import { stubOnlyState } from '../fixtures/gameState.stubOnly';
import { siteId } from '../ids';
import { makeRng } from '../prng';
import { selectorBag } from '../selectors';
import { tickToSeconds } from '../sim-time';
import type { GameState } from '../types';
import { assetsRealisticFixture } from './__fixtures__/assets.realistic';
import { contractsRealisticState } from './__fixtures__/contracts.realistic';
import { powerRealisticFixture } from './__fixtures__/power.realistic';
import { progressionRealisticFixture } from './__fixtures__/progression.realistic';
import { realisticTopologyFixture, SITE_PDX_1 } from './__fixtures__/topology.realistic';
import { initialProgressionState, progressionRealModule, type ProgressionState, type TutorialStep } from './progression';

function makeCtx(prevState: GameState, opts: { tick?: number; isCatchUp?: boolean; offlineRateMultiplier?: number } = {}): TickContext {
  const tick = opts.tick ?? 0;
  return {
    tick,
    simTimeSeconds: tickToSeconds(tick),
    rng: makeRng('progression-test-seed', tick),
    balance: BALANCE,
    prevState,
    selectors: selectorBag,
    offlineRateMultiplier: opts.offlineRateMultiplier ?? 1.0,
    isCatchUp: opts.isCatchUp ?? false,
  };
}

describe('milestone detection', () => {
  test('firstRackPost fires when any rack is online in the starter room', () => {
    const gs: GameState = { ...stubOnlyState, topology: realisticTopologyFixture, assets: assetsRealisticFixture };
    const { state, events } = progressionRealModule.tick(initialProgressionState(), makeCtx(gs, { tick: 42 }));

    expect(state.milestones.firstRackPost).toBe(42);
    expect(events).toContainEqual({ kind: 'milestone.reached', milestone: 'firstRackPost' });
  });

  test('firstRackPost does not fire when the starter room has no online racks', () => {
    const gs: GameState = { ...stubOnlyState, topology: realisticTopologyFixture }; // no assets -> no racks anywhere
    const { state, events } = progressionRealModule.tick(initialProgressionState(), makeCtx(gs, { tick: 1 }));

    expect(state.milestones.firstRackPost).toBeNull();
    expect(events).toEqual([]);
  });

  test('firstPreventedFailure fires on the 0->1 boundary, summed across all sites via selectAllSiteIds', () => {
    // A site with no rooms (so firstRackPost/selectStarterRoom stay
    // inert) — isolates this test to ONLY firstPreventedFailure's
    // condition, since assetsRealisticFixture's racks would otherwise
    // also satisfy firstRackPost simultaneously.
    const siteOnlyTopology: GameState['topology'] = {
      sites: { [siteId('site-a')]: { id: siteId('site-a'), name: 'A', feedCapacityMW: 10, feedUpgradesPurchased: 0 } },
      rooms: {},
      rows: {},
      slots: {},
    };
    const zeroCount: GameState = {
      ...stubOnlyState,
      topology: siteOnlyTopology,
      assets: { ...assetsRealisticFixture, preventedFailureCount: 0 },
    };
    const oneCount: GameState = {
      ...stubOnlyState,
      topology: siteOnlyTopology,
      assets: { ...assetsRealisticFixture, preventedFailureCount: 1 },
    };

    const stillZero = progressionRealModule.tick(initialProgressionState(), makeCtx(zeroCount, { tick: 10 }));
    expect(stillZero.state.milestones.firstPreventedFailure).toBeNull();
    expect(stillZero.events).toEqual([]);

    const crossedToOne = progressionRealModule.tick(stillZero.state, makeCtx(oneCount, { tick: 11 }));
    expect(crossedToOne.state.milestones.firstPreventedFailure).toBe(11);
    expect(crossedToOne.events).toContainEqual({ kind: 'milestone.reached', milestone: 'firstPreventedFailure' });
  });

  test('firstMegawatt fires when any site draws >= 1MW total (IT + facility)', () => {
    const gs: GameState = { ...stubOnlyState, topology: realisticTopologyFixture, power: powerRealisticFixture };
    const { state, events } = progressionRealModule.tick(initialProgressionState(), makeCtx(gs, { tick: 7 }));

    expect(state.milestones.firstMegawatt).toBe(7);
    expect(events).toContainEqual({ kind: 'milestone.reached', milestone: 'firstMegawatt' });
  });

  test('firstMegawatt does not fire with no power draw', () => {
    const gs: GameState = { ...stubOnlyState, topology: realisticTopologyFixture };
    const { state } = progressionRealModule.tick(initialProgressionState(), makeCtx(gs, { tick: 1 }));

    expect(state.milestones.firstMegawatt).toBeNull();
  });

  test('firstContractRevenue fires once the CURRENT (still-open) month has positive revenue — not a cash-balance proxy, and NOT trailing30dRevenueCents (a once-a-month snapshot that would leave this milestone null for a full month)', () => {
    const openMonthWithRevenue: GameState['economy']['plHistory'][number] = {
      monthIndex: 0,
      revenueCents: 1,
      powerCents: 0,
      leasesCents: 0,
      salariesCents: 0,
      maintenanceCents: 0,
      repairsCents: 0,
      freightCents: 0,
      contractorCents: 0,
      depreciationCents: 0,
      drPaymentsCents: 0,
    };
    const gs: GameState = { ...stubOnlyState, economy: { ...stubOnlyState.economy, plHistory: [openMonthWithRevenue] } };
    const { state, events } = progressionRealModule.tick(initialProgressionState(), makeCtx(gs, { tick: 3 }));

    expect(state.milestones.firstContractRevenue).toBe(3);
    expect(events).toContainEqual({ kind: 'milestone.reached', milestone: 'firstContractRevenue' });
  });

  test('firstContractRevenue does NOT fire off trailing30dRevenueCents alone (the old, wrong signal) when the open month itself still has zero revenue', () => {
    const gs: GameState = { ...stubOnlyState, economy: { ...stubOnlyState.economy, trailing30dRevenueCents: 1 } };
    const { state } = progressionRealModule.tick(initialProgressionState(), makeCtx(gs, { tick: 3 }));

    expect(state.milestones.firstContractRevenue).toBeNull();
  });

  test('firstMillionMonth fires when the latest (open) month reaches $1,000,000 revenue', () => {
    const millionMonth: GameState['economy']['plHistory'][number] = {
      monthIndex: 0,
      revenueCents: 100_000_000,
      powerCents: 0,
      leasesCents: 0,
      salariesCents: 0,
      maintenanceCents: 0,
      repairsCents: 0,
      freightCents: 0,
      contractorCents: 0,
      depreciationCents: 0,
      drPaymentsCents: 0,
    };
    const gs: GameState = { ...stubOnlyState, economy: { ...stubOnlyState.economy, plHistory: [millionMonth] } };
    const { state, events } = progressionRealModule.tick(initialProgressionState(), makeCtx(gs, { tick: 5 }));

    expect(state.milestones.firstMillionMonth).toBe(5);
    expect(events).toContainEqual({ kind: 'milestone.reached', milestone: 'firstMillionMonth' });
  });

  test('firstMillionMonth does not fire below $1,000,000 (fresh state starts at $0)', () => {
    const { state } = progressionRealModule.tick(initialProgressionState(), makeCtx(stubOnlyState, { tick: 1 }));
    expect(state.milestones.firstMillionMonth).toBeNull();
  });

  test('threeSites has real detection — fires once 3 sites structurally exist', () => {
    const threeSiteTopology: GameState['topology'] = {
      sites: {
        [siteId('site-a')]: { id: siteId('site-a'), name: 'A', feedCapacityMW: 10, feedUpgradesPurchased: 0 },
        [siteId('site-b')]: { id: siteId('site-b'), name: 'B', feedCapacityMW: 10, feedUpgradesPurchased: 0 },
        [siteId('site-c')]: { id: siteId('site-c'), name: 'C', feedCapacityMW: 10, feedUpgradesPurchased: 0 },
      },
      rooms: {},
      rows: {},
      slots: {},
    };
    const gs: GameState = { ...stubOnlyState, topology: threeSiteTopology };
    const { state, events } = progressionRealModule.tick(initialProgressionState(), makeCtx(gs, { tick: 9 }));

    expect(state.milestones.threeSites).toBe(9);
    expect(events).toContainEqual({ kind: 'milestone.reached', milestone: 'threeSites' });
  });

  test('threeSites never fires against alpha\'s real single-site fixture (real code, unreachable content)', () => {
    const gs: GameState = { ...stubOnlyState, topology: realisticTopologyFixture };
    const { state } = progressionRealModule.tick(initialProgressionState(), makeCtx(gs, { tick: 1 }));
    expect(state.milestones.threeSites).toBeNull();
  });

  test('fiveNines and firstSiteConstruction never fire — no selector exposes their detection in alpha', () => {
    const gs: GameState = {
      ...stubOnlyState,
      topology: realisticTopologyFixture,
      assets: assetsRealisticFixture,
      power: powerRealisticFixture,
      contracts: contractsRealisticState,
      economy: { ...stubOnlyState.economy, trailing30dRevenueCents: 999_999_999 },
    };
    let progression = initialProgressionState();
    for (let tick = 0; tick < 20; tick++) {
      progression = progressionRealModule.tick(progression, makeCtx(gs, { tick })).state;
    }

    expect(progression.milestones.fiveNines).toBeNull();
    expect(progression.milestones.firstSiteConstruction).toBeNull();
  });

  // 1.0 C0.2 (task-C0.2-brief.md's milestones1_0 table row): same
  // structurally-present-but-hardcoded-false shape as fiveNines/
  // firstSiteConstruction above — real detection is C6.6's task, not
  // this one's.
  test('secondSiteOnline, firstFiberLink, firstDistributedContract, fleetCommandUnlocked never fire yet (1.0 C0.2 — detection lands in C6.6)', () => {
    const gs: GameState = {
      ...stubOnlyState,
      topology: realisticTopologyFixture,
      assets: assetsRealisticFixture,
      power: powerRealisticFixture,
      contracts: contractsRealisticState,
      economy: { ...stubOnlyState.economy, trailing30dRevenueCents: 999_999_999 },
    };
    let progression = initialProgressionState();
    for (let tick = 0; tick < 20; tick++) {
      progression = progressionRealModule.tick(progression, makeCtx(gs, { tick })).state;
    }

    expect(progression.milestones.secondSiteOnline).toBeNull();
    expect(progression.milestones.firstFiberLink).toBeNull();
    expect(progression.milestones.firstDistributedContract).toBeNull();
    expect(progression.milestones.fleetCommandUnlocked).toBeNull();
  });
});

describe('no-double-fire', () => {
  test('an already-recorded milestone never re-fires or re-emits, even though its condition stays true', () => {
    const gs: GameState = { ...stubOnlyState, topology: realisticTopologyFixture, assets: assetsRealisticFixture };

    const first = progressionRealModule.tick(initialProgressionState(), makeCtx(gs, { tick: 10 }));
    expect(first.state.milestones.firstRackPost).toBe(10);

    const second = progressionRealModule.tick(first.state, makeCtx(gs, { tick: 11 }));
    expect(second.state.milestones.firstRackPost).toBe(10); // unchanged — still the FIRST tick, not 11
    expect(second.events).toEqual([]); // no re-emission
    expect(second.state).toBe(first.state); // reference-stable: no write happened at all the second time
  });
});

describe('tutorial-step sequence', () => {
  test('advances one step per tick, in order, from acceptStarterContract to done', () => {
    const verdigrisWithEv2AtStarterSite: GameState['verdigris'] = {
      perSite: { [SITE_PDX_1]: { tier: 1, trial: null } },
    };
    const gs: GameState = {
      ...stubOnlyState,
      topology: realisticTopologyFixture,
      assets: assetsRealisticFixture,
      power: powerRealisticFixture, // ROW_PDX_1_2 tripped -> tripBreaker
      contracts: contractsRealisticState, // 3 placements -> satisfies both "any placement" and ">=2 placements"
      verdigris: verdigrisWithEv2AtStarterSite, // tier 1 at the starter site -> buyEv2
    };

    let progression = initialProgressionState();
    expect(progression.tutorialStep).toBe('acceptStarterContract');

    const expectedSequence: TutorialStep[] = ['dragToRack', 'tripBreaker', 'buyEv2', 'placeSecond', 'done'];
    for (const [i, expectedStep] of expectedSequence.entries()) {
      progression = progressionRealModule.tick(progression, makeCtx(gs, { tick: i })).state;
      expect(progression.tutorialStep).toBe(expectedStep);
    }

    // Stays at 'done' forever after — no further advancement.
    progression = progressionRealModule.tick(progression, makeCtx(gs, { tick: 99 })).state;
    expect(progression.tutorialStep).toBe('done');
  });

  test('does not advance when no step condition is met', () => {
    let progression = initialProgressionState();
    for (let tick = 0; tick < 5; tick++) {
      progression = progressionRealModule.tick(progression, makeCtx(stubOnlyState, { tick })).state;
    }
    expect(progression.tutorialStep).toBe('acceptStarterContract');
  });

  test('tripBreaker never advances when there is no starter room to check rows in', () => {
    const progression: ProgressionState = { ...initialProgressionState(), tutorialStep: 'tripBreaker' };
    const result = progressionRealModule.tick(progression, makeCtx(stubOnlyState, { tick: 1 }));
    expect(result.state.tutorialStep).toBe('tripBreaker');
  });
});

describe('DomainModule contract', () => {
  test('applyAction is a no-op (ProgressionAction is never — nothing dispatches into this domain)', () => {
    const ctx = makeCtx(stubOnlyState, { tick: 1 });
    const state = initialProgressionState();
    const result = progressionRealModule.applyAction(state, undefined as never, ctx);
    expect(result.state).toBe(state);
    expect(result.events).toEqual([]);
  });

  test('applyEvent (self-consumption of its own milestone.reached) is a no-op passthrough', () => {
    const ctx = makeCtx(stubOnlyState, { tick: 1 });
    const state = initialProgressionState();
    const event: DomainEvent = { kind: 'milestone.reached', milestone: 'firstRackPost' };
    const result = progressionRealModule.applyEvent(state, event, ctx);
    expect(result.state).toBe(state);
    expect(result.events).toEqual([]);
  });

  test('nextScheduledEventTick is always null (pure tick-poll domain — nothing to schedule)', () => {
    expect(progressionRealModule.nextScheduledEventTick(initialProgressionState(), 0)).toBeNull();
    expect(progressionRealModule.nextScheduledEventTick(progressionRealisticFixture, 0)).toBeNull();
  });

  test('advanceContinuous is identity', () => {
    const ctx = makeCtx(stubOnlyState, { tick: 100, isCatchUp: true });
    const result = progressionRealModule.advanceContinuous(progressionRealisticFixture, 0, 100, ctx);
    expect(result).toBe(progressionRealisticFixture);
  });
});

describe('migrations[2] (v2 -> v3, 1.0 C0.2)', () => {
  test('fills the 4 new MilestoneKind entries with null on a v2 slice, leaving every existing entry untouched', () => {
    const migration = progressionRealModule.migrations?.[2];
    expect(migration).toBeDefined();
    if (!migration) return;

    const v2Slice = {
      milestones: {
        firstContractRevenue: 500,
        firstRackPost: 100,
        firstPreventedFailure: null,
        firstMillionMonth: null,
        firstMegawatt: 200,
        fiveNines: null,
        threeSites: null,
        firstSiteConstruction: null,
      },
      tutorialStep: 'buyEv2',
    };

    const migrated = migration(v2Slice) as ProgressionState;

    expect(migrated.milestones.secondSiteOnline).toBeNull();
    expect(migrated.milestones.firstFiberLink).toBeNull();
    expect(migrated.milestones.firstDistributedContract).toBeNull();
    expect(migrated.milestones.fleetCommandUnlocked).toBeNull();
    // Every pre-existing field survives untouched.
    expect(migrated.milestones.firstContractRevenue).toBe(500);
    expect(migrated.milestones.firstRackPost).toBe(100);
    expect(migrated.milestones.firstMegawatt).toBe(200);
    expect(migrated.tutorialStep).toBe('buyEv2');
  });
});
