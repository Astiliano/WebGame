// T5.2 — the discrete-event catch-up scheduler (arch §2.6, design §3.2)
// against the current real+stub registry (topology, verdigris real; the
// other 11 domains still stub, F7). Every domain's nextScheduledEventTick
// is null and advanceContinuous is identity in this mix (see
// domains/topology.ts, domains/verdigris.ts, and the *.stub.ts modules) —
// tests that need a scheduled event or an observable continuous effect
// inject a registry with one or more domains swapped for spy/fake
// DomainModules, the same seam reducer.ts's tick()/apply() use (T5.1).
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import type { DomainModule, TickContext } from '@core/domain-module';
import type { WorkOrder } from '@core/domains/workforce';
import { hashRoll } from '@core/prng';
import { stubOnlyState } from '@core/fixtures/gameState.stubOnly';
import { jobId, rackId, siteId, staffId } from '@core/ids';
import { DOMAIN_ORDER, modules, tick } from '@core/reducer';
import type { SelectorBag } from '@core/selectors';
import { offlineRateFor, TICKS_PER_HOUR } from '@core/sim-time';
import type { DomainKey, GameState } from '@core/types';
import { advanceContinuousAll, buildAwayReport, catchUp, cumulativeHazardProbability } from '@core/catchup';

const HOUR = TICKS_PER_HOUR;

// Generic-correlation helpers below (same trick as reducer.ts's own
// dispatch helpers and reducer.test.ts's overrideTick/overrideApplyEvent,
// T5.1): a type parameter K keeps one domain's key and state type
// correlated so a registry with one or more domains swapped out still
// structurally matches `typeof modules` (catchup.ts's private `Registry`
// type), without touching the real `modules` const or any domain file.

// A domain whose nextScheduledEventTick reports one fixed due tick until it
// "fires" (tracked via an external closure flag, not domain state — a test
// double's job here is to exercise the ENGINE's jump/fire mechanics, not to
// model real domain behavior), then null forever after. `onFire` is called
// with the ctx the firing tick() call received.
function makeScheduledEventModule<K extends DomainKey>(
  key: K,
  dueTick: number,
  onFire: (ctx: TickContext) => void,
): DomainModule<GameState[K]> {
  let fired = false;
  return {
    ...modules[key],
    nextScheduledEventTick: () => (fired ? null : dueTick),
    tick: (state, ctx) => {
      if (!fired && ctx.tick === dueTick - 1) {
        fired = true;
        onFire(ctx);
      }
      return modules[key].tick(state, ctx);
    },
  };
}

// Records every ctx seen by one domain's tick() and advanceContinuous()
// calls, for isCatchUp/offlineRateMultiplier spy assertions.
function makeObserverModule<K extends DomainKey>(
  key: K,
  onTick: (ctx: TickContext) => void,
  onAdvance: (fromTick: number, toTick: number, ctx: TickContext) => void,
): DomainModule<GameState[K]> {
  return {
    ...modules[key],
    tick: (state, ctx) => {
      onTick(ctx);
      return modules[key].tick(state, ctx);
    },
    advanceContinuous: (state, fromTick, toTick, ctx) => {
      onAdvance(fromTick, toTick, ctx);
      return modules[key].advanceContinuous(state, fromTick, toTick, ctx);
    },
  };
}

describe('catchUp() — negative-elapsed clamp', () => {
  test('negative elapsed clamps to 0 — no-op', () => {
    const { state, report } = catchUp(stubOnlyState, -100);

    expect(state).toBe(stubOnlyState); // no ticks fired at all
    expect(report.awaySeconds).toBe(0);
    expect(report.simulatedSeconds).toBe(0);
  });
});

describe('catchUp() — fine-resolution loop (arch §2.6 step 1)', () => {
  test('<= 3600s runs pure fine ticks — tick count equals elapsed, no event-jump lookups', () => {
    let jumpLookups = 0;
    // Instrument nextScheduledEventTick directly (real topology body is
    // always-null identity) to prove the jump loop's due-tick scan never
    // ran at all for a sub-3600s gap.
    const spiedRegistry = {
      ...modules,
      topology: {
        ...modules.topology,
        nextScheduledEventTick: (s: GameState['topology'], now: number) => {
          jumpLookups++;
          return modules.topology.nextScheduledEventTick(s, now);
        },
      },
    };

    const { state } = catchUp(stubOnlyState, 1800, spiedRegistry);

    expect(state.meta.tick).toBe(stubOnlyState.meta.tick + 1800);
    expect(jumpLookups).toBe(0);
  });
});

describe('catchUp() — event-jump loop (arch §2.6 step 2, round-2 stale-fromTick regression)', () => {
  test('a job due at +7200s completes, and a 3-event multi-jump gap advances sim time EXACTLY elapsedRealSeconds', () => {
    const fired: number[] = [];
    // 3 scheduled events on 3 different (currently-stub) domains, at ticks
    // 5000/20000/45000 — the last exactly equal to elapsedRealSeconds so
    // `remaining` hits 0 precisely on firing the 3rd event, without
    // touching the "nothing left to jump to" drain path at all. If the
    // arch §2.6 round-2 bug (reading `s.meta.tick` for `fromTick` AFTER
    // reassigning `s`) were reintroduced, `remaining` would be
    // under-decremented on every multi-jump gap and this assertion would
    // fail (final tick would land short of departureTick + 45000).
    const registry = {
      ...modules,
      power: makeScheduledEventModule('power', 5000, (ctx) => fired.push(ctx.tick)),
      thermal: makeScheduledEventModule('thermal', 20000, (ctx) => fired.push(ctx.tick)),
      contracts: makeScheduledEventModule('contracts', 45000, (ctx) => fired.push(ctx.tick)),
    };

    const { state, report } = catchUp(stubOnlyState, 45000, registry);

    expect(state.meta.tick - stubOnlyState.meta.tick).toBe(45000);
    expect(report.simulatedSeconds).toBe(45000);
    // Each event's tick() fired exactly at its due tick (ctx.tick reports
    // the PRE-increment clock value, i.e. dueTick - 1 — the tick() call
    // that brings meta.tick from dueTick-1 to dueTick is where the due
    // event's discrete transition fires, arch §2.6).
    expect(fired).toEqual([4999, 19999, 44999]);
  });
});

describe('catchUp() x workforce — contractor auto-escalation fires DURING offline catch-up, not just on the next live tick (task-B3.3-brief.md fix round 1, HIGH)', () => {
  const SITE = siteId('site-catchup-escalate');

  // An unclaimed, pending repair job with its 'repairs' category's
  // auto-escalate toggle enabled — the age anchor (spendRequestedAtTick) is
  // the departure tick (0), so BALANCE.contractorAutoEscalateAfterTicks
  // (7200) ticks later is exactly the escalation boundary. Every other
  // domain in `stubOnlyState` is genuinely empty (no rooms/racks/contracts),
  // so nothing else contributes a competing nextScheduledEventTick inside
  // this window — the real regression this test guards against is
  // nextScheduledEventTickImpl never surfacing this job's deadline at all,
  // which would let catchUp()'s event-jump loop sail straight past 7200s
  // (its fine-resolution window is only 3600s) with no reason to stop, so
  // the fix round 1 escalation would only ever fire on the FIRST LIVE
  // tick() call after catch-up ends — defeating the entire offline point.
  function pendingRepairState(costCents: number): GameState {
    const order: WorkOrder = {
      id: jobId('job-escalate'),
      siteId: SITE,
      payload: { kind: 'repair', targetAssetId: rackId('rack-escalate'), costCents },
      priorityBand: 1,
      claimedBy: null,
      progressTicks: 0,
      requiredTicks: BALANCE.laborHours.repair * TICKS_PER_HOUR,
      spendAuth: 'pending',
      dueAtTick: null,
      spendRequestedAtTick: 0,
      contractor: false,
      partsBlocked: false,
    };
    return {
      ...stubOnlyState,
      workforce: {
        staff: {},
        queue: [order],
        history: {},
        blueprints: [],
        contractorAutoEscalate: { repairs: true, maintenance: false, freight: false, contractors: false, capex: false, salaries: false },
        parts: {},
        partsOrdersInFlight: {},
      },
    };
  }

  test('authorized variant: a contractor cost under the fleet-wide contractors floor converts AND authorizes during catch-up', () => {
    // base 40_000 x BALANCE.contractor.costMultiplier (2.0) = 80_000, under
    // the 'contractors' category's floor (BALANCE.envelopes.floorCents =
    // 100_000; trailing30dRevenueCents is 0 on a fresh economy, so the floor
    // IS the effective cap) — not a breach, authorized even under the
    // offline hard-cap rule.
    const state = pendingRepairState(40_000);
    const { state: next } = catchUp(state, 8_000); // spans well past the 7200-tick threshold

    const job = next.workforce.queue[0];
    expect(job?.contractor).toBe(true);
    expect(job?.spendAuth).toBe('authorized');
    expect(next.economy.cashCents).toBe(BALANCE.startingCashCents - 80_000);
  });

  test('rejected variant: a contractor cost over the floor converts but is REJECTED — the offline hard-cap path', () => {
    // base 80_000 x 2.0 = 160_000 > the 100_000 floor — a breach, and
    // ctx.isCatchUp is true for every tick() call inside catchUp(), so
    // design §5.4's offline hard-cap rejects it outright (online, the same
    // breach would still authorize — this is what proves the offline path
    // specifically, not just "any breach").
    const state = pendingRepairState(80_000);
    const { state: next } = catchUp(state, 8_000);

    const job = next.workforce.queue[0];
    expect(job?.contractor).toBe(true);
    expect(job?.spendAuth).toBe('rejected');
    expect(next.economy.cashCents).toBe(BALANCE.startingCashCents); // unchanged — rejected, no deduction
  });

  test('never fires before the boundary: with the toggle disabled, the job never converts across the same span', () => {
    const state = pendingRepairState(40_000);
    const disabled: GameState = {
      ...state,
      workforce: { ...state.workforce, contractorAutoEscalate: { ...state.workforce.contractorAutoEscalate, repairs: false } },
    };
    const { state: next } = catchUp(disabled, 8_000);
    expect(next.workforce.queue[0]?.contractor).toBe(false);
  });
});

describe('catchUp() — offline accrual buckets (design §3.2)', () => {
  test('25h gap: first 24h at rate 1.0, the remaining 1h at rate 0.5', () => {
    const rates: { toTick: number; rate: number }[] = [];
    const registry = {
      ...modules,
      topology: makeObserverModule(
        'topology',
        (ctx) => rates.push({ toTick: ctx.tick + 1, rate: ctx.offlineRateMultiplier }),
        (_from, toTick, ctx) => rates.push({ toTick, rate: ctx.offlineRateMultiplier }),
      ),
    };

    const gapSeconds = 25 * HOUR;
    const { state, report } = catchUp(stubOnlyState, gapSeconds, registry);

    expect(state.meta.tick).toBe(stubOnlyState.meta.tick + gapSeconds);
    expect(report.simulatedSeconds).toBe(gapSeconds);
    expect(rates.length).toBeGreaterThan(0);
    for (const { toTick, rate } of rates) {
      const expected = toTick <= 24 * HOUR ? 1.0 : 0.5;
      expect(rate).toBe(expected);
    }
    // At least one call actually landed past the 24h boundary — otherwise
    // the assertion above would vacuously pass without exercising the 0.5
    // bucket at all.
    expect(rates.some(({ toTick }) => toTick > 24 * HOUR)).toBe(true);
  });

  test('80h gap: nothing simulated past the 72h cap — report reflects the idle gap', () => {
    const { state, report } = catchUp(stubOnlyState, 80 * HOUR);

    expect(state.meta.tick - stubOnlyState.meta.tick).toBe(72 * HOUR);
    expect(report.awaySeconds).toBe(80 * HOUR);
    expect(report.simulatedSeconds).toBe(72 * HOUR); // differs from awaySeconds — the AwayReport-level "idled" signal
    expect(report.simulatedSeconds).toBeLessThan(report.awaySeconds);
  });
});

describe('catchUp() — isCatchUp spy (sibling of T5.1\'s ctx.isCatchUp default test)', () => {
  test('every tick()/advanceContinuous() call across a multi-jump gap receives isCatchUp: true — zero false calls', () => {
    const isCatchUpFlags: boolean[] = [];
    const registry = {
      ...modules,
      power: makeScheduledEventModule('power', 10000, () => undefined),
      topology: makeObserverModule(
        'topology',
        (ctx) => isCatchUpFlags.push(ctx.isCatchUp),
        (_f, _t, ctx) => isCatchUpFlags.push(ctx.isCatchUp),
      ),
    };

    catchUp(stubOnlyState, 30000, registry);

    expect(isCatchUpFlags.length).toBeGreaterThan(0);
    expect(isCatchUpFlags.every(Boolean)).toBe(true);
    expect(isCatchUpFlags.some((v) => !v)).toBe(false);
  });
});

describe('catchUp() — coarse-vs-fine equivalence (field-scoped, design §3.2/arch §2.6)', () => {
  // With only topology (no continuous behavior at all) and verdigris (trial
  // countdown explicitly skipped whenever ctx.isCatchUp, domains/verdigris.ts)
  // real today, this reduces to meta.tick and verdigris — genuinely weak
  // coverage, by design (contract-deltas.md: "write it against the REAL
  // current mix"). It strengthens automatically as thermal/assets/economy
  // land real continuous wear/cash accrual, with no changes needed here,
  // since both paths below go through the exact same advanceContinuous /
  // tick() functions real domains will implement against.
  test('a 2h gap run at full fine resolution vs. catchUp()\'s normal (3600-fine + jump/drain) path land on identical meta/verdigris state', () => {
    const elapsedSeconds = 2 * HOUR;

    let fine: GameState = stubOnlyState;
    for (let i = 0; i < elapsedSeconds; i++) {
      const elapsedOffline = i + 1;
      fine = tick(fine, { isCatchUp: true, offlineRateMultiplier: offlineRateFor(elapsedOffline) });
    }

    const { state: coarse } = catchUp(stubOnlyState, elapsedSeconds);

    expect(coarse.meta.tick).toBe(fine.meta.tick);
    expect(coarse.verdigris).toEqual(fine.verdigris);
  });
});

describe('cumulativeHazardProbability() — 1 − (1 − p)^n (design §3.2)', () => {
  test('closed form matches a Monte-Carlo simulation over many seeds using the real hashed rng', () => {
    const perTickProbability = 0.05;
    const windowTicks = 20;
    const expected = cumulativeHazardProbability(perTickProbability, windowTicks);

    const trials = 6000;
    let atLeastOneHits = 0;
    for (let seedIndex = 0; seedIndex < trials; seedIndex++) {
      const seed = `hazard-seed-${String(seedIndex)}`;
      let hit = false;
      for (let t = 0; t < windowTicks; t++) {
        if (hashRoll(seed, 'entity', 'hazard', t) < perTickProbability) {
          hit = true;
          break;
        }
      }
      if (hit) atLeastOneHits++;
    }
    const empirical = atLeastOneHits / trials;

    // Generous statistical tolerance (~5 standard errors at this N/p) — a
    // wrong formula (e.g. a naive p*n ≈ 1.0 instead of ≈0.642) would miss
    // by far more than this; this bounds against a subtly-wrong formula,
    // not against ordinary sampling noise.
    expect(Math.abs(empirical - expected)).toBeLessThan(0.03);
  });

  test('closed-form identities: 0 ticks or 0 probability ⇒ 0; probability 1 ⇒ 1 for any positive window', () => {
    expect(cumulativeHazardProbability(0.1, 0)).toBe(0);
    expect(cumulativeHazardProbability(0, 100)).toBe(0);
    expect(cumulativeHazardProbability(1, 5)).toBe(1);
  });
});

describe('catchUp() — stale nextScheduledEventTick guard (v2-alpha vitest-hang regression)', () => {
  // Reproduces the real power.ts bug found chasing the full-suite hang: a
  // domain whose nextScheduledEventTick keeps reporting the SAME already-
  // elapsed tick forever (power.ts's surge-window candidates are never
  // invalidated once their 5-tick boost window has passed — the entry is
  // deliberately kept alive for restart-detection, arch/power.ts's own
  // comment, but nextScheduledEventTick doesn't know "now" and so re-offers
  // the stale `startedAtTick + SURGE_DURATION_TICKS` boundary indefinitely).
  // Feeding the event-jump loop a candidate that is not strictly greater
  // than the current tick used to be catastrophic: `toTick = nextEventTick`
  // ends up <= `fromTick`, so `advanceContinuousAll`'s unconditional
  // `meta.tick = toTick` assignment snaps the clock BACKWARD, and
  // `remaining -= toTick - 1 - fromTick` subtracts a negative number —
  // INCREASING remaining instead of draining it. The loop then oscillates
  // tick 4 <-> 5 forever, never reaching `remaining <= 0`. The scheduler
  // must ignore any domain's candidate that isn't strictly after the tick
  // it was asked about (arch §2.6's own contract: "the next tick something
  // changes", which by definition cannot be at-or-before the tick already
  // reflected in `state`).
  test('a domain repeating an already-elapsed due tick forever does not stall the event-jump loop', () => {
    let calls = 0;
    const registry = {
      ...modules,
      power: {
        ...modules.power,
        nextScheduledEventTick: () => {
          calls++;
          // Real convergence takes single-digit calls once the stale
          // candidate is correctly ignored; 5000 is a generous ceiling that
          // still fails fast (well under a second) instead of hanging the
          // whole suite the way the unguarded bug did.
          if (calls > 5000) {
            throw new Error(
              `catchUp() did not converge after ${String(calls)} nextScheduledEventTick calls — a stale (already-past) candidate is stalling the event-jump loop`,
            );
          }
          return 5; // fixed, never-updating "due" tick — models the unpatched power.ts surge candidate
        },
      },
    };

    const elapsedSeconds = 3610; // just past the 3600s fine-resolution phase, so the event-jump loop actually runs
    const { state, report } = catchUp(stubOnlyState, elapsedSeconds, registry);

    expect(state.meta.tick - stubOnlyState.meta.tick).toBe(elapsedSeconds);
    expect(report.simulatedSeconds).toBe(elapsedSeconds);
  });
});

describe('advanceContinuousAll() (arch §2.6 R16)', () => {
  test('calls every domain\'s advanceContinuous in DOMAIN_ORDER and advances meta.tick to `toTick` exactly', () => {
    const order: DomainKey[] = [];
    const registry = Object.fromEntries(
      DOMAIN_ORDER.map((key) => [
        key,
        overrideAdvance(key, (state, _f, _t) => {
          order.push(key);
          return state;
        }),
      ]),
    ) as typeof modules;

    const next = advanceContinuousAll(stubOnlyState, 0, 500, registry);

    expect(order).toEqual([...DOMAIN_ORDER]);
    expect(next.meta.tick).toBe(500);
  });
});

function overrideAdvance<K extends DomainKey>(
  key: K,
  advanceFn: DomainModule<GameState[K]>['advanceContinuous'],
): DomainModule<GameState[K]> {
  return { ...modules[key], advanceContinuous: advanceFn };
}

describe('buildAwayReport() (arch §5/§2.6)', () => {
  // Exercises the aggregation/severity/attribution LOGIC directly against
  // an injected fake SelectorBag — production selectors are still mostly
  // stub-bodied (economy.selectCashCents always 0, incidents.selectIncidentsSince
  // always [], pending Track 4), so this is the only way to test this logic
  // meaningfully today; buildAwayReport() itself is unchanged either way
  // (arch §5's "reads via selectors only" — real or fake, same code path).
  function fakeSelectors(overrides: Partial<SelectorBag>): SelectorBag {
    return { ...({} as SelectorBag), ...overrides };
  }

  test('cash delta, completed/expired counts, severity = worst incident, clean when none', () => {
    const before: GameState = { ...stubOnlyState, meta: { ...stubOnlyState.meta, tick: 100 } };
    const after: GameState = { ...stubOnlyState, meta: { ...stubOnlyState.meta, tick: 200 } };

    const selectors = fakeSelectors({
      economy: {
        selectCashCents: (s: Readonly<GameState>) => (s === after ? 5_000 : 1_000),
      } as SelectorBag['economy'],
      contracts: {
        selectContractHistorySince: () => [
          { contractId: 'c1', archetype: 'inference', outcome: 'completed', closedAtTick: 150, lifetimeRevenueCents: 0, breaches: 0 },
          { contractId: 'c2', archetype: 'batch', outcome: 'expired', closedAtTick: 160, lifetimeRevenueCents: 0, breaches: 0 },
          { contractId: 'c3', archetype: 'inference', outcome: 'completed', closedAtTick: 170, lifetimeRevenueCents: 0, breaches: 0 },
        ],
      } as unknown as SelectorBag['contracts'],
      incidents: {
        selectIncidentsSince: () => [{ severity: 'warn' }, { severity: 'breach' }],
      } as unknown as SelectorBag['incidents'],
      assets: { selectHazardousRacks: () => [] } as unknown as SelectorBag['assets'],
    });

    const report = buildAwayReport(before, after, 100, selectors);

    expect(report.netCashDeltaCents).toBe(4_000);
    expect(report.contractsCompleted).toBe(2);
    expect(report.contractsExpired).toBe(1);
    expect(report.severity).toBe('breach');
    expect(report.savesAndMisses).toEqual([]);
  });

  test('severity is "clean" when there are no incidents since departure', () => {
    const before = stubOnlyState;
    const after = stubOnlyState;
    const selectors = fakeSelectors({
      economy: { selectCashCents: () => 0 } as unknown as SelectorBag['economy'],
      contracts: { selectContractHistorySince: () => [] } as unknown as SelectorBag['contracts'],
      incidents: { selectIncidentsSince: () => [] } as unknown as SelectorBag['incidents'],
      assets: { selectHazardousRacks: () => [] } as unknown as SelectorBag['assets'],
    });

    const report = buildAwayReport(before, after, 0, selectors);

    expect(report.severity).toBe('clean');
  });

  test('savesAndMisses attributes a previously-hazardous rack to a save/miss via its asset history, responder = founder', () => {
    const before = stubOnlyState;
    const after = stubOnlyState;
    const founder = { id: staffId('staff-founder'), name: 'Alex Founder', role: 'founder' as const, skill: 3 as const, siteId: 'site' as never, salaryPerDayCents: 0, jobsCompleted: 0 };

    const selectors = fakeSelectors({
      economy: { selectCashCents: () => 0 } as unknown as SelectorBag['economy'],
      contracts: { selectContractHistorySince: () => [] } as unknown as SelectorBag['contracts'],
      incidents: { selectIncidentsSince: () => [] } as unknown as SelectorBag['incidents'],
      assets: {
        selectHazardousRacks: () => ['rack-1', 'rack-2'],
        selectRack: (_s: Readonly<GameState>, id: string) =>
          id === 'rack-1'
            ? { id, history: [{ atTick: 150, kind: 'repaired' }] }
            : { id, history: [{ atTick: 150, kind: 'failed' }] },
      } as unknown as SelectorBag['assets'],
      workforce: { selectFounder: () => founder } as unknown as SelectorBag['workforce'],
    });

    const report = buildAwayReport(before, after, 0, selectors);

    expect(report.savesAndMisses).toEqual([
      { rackId: 'rack-1', outcome: 'saved', responder: 'Alex Founder' },
      { rackId: 'rack-2', outcome: 'missed', responder: 'Alex Founder' },
    ]);
  });
});
