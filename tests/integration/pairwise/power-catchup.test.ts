// task-B2.1-brief.md Step 1's third required test: "catch-up across band
// boundaries exact (real catchUp())". power.test.ts (domain-owned tests)
// hand-assembles TickContext and calls powerRealModule.tick()/
// advanceContinuous() directly — it never drives the real event-jump
// scheduler (catchup.ts), so it can't prove the exactness guarantee holds
// once catchUp()'s own bucket-edge splitting (24h/72h offline-rate buckets,
// see catchup.ts's file header) chops a single logical span into several
// advanceContinuousAll() sub-calls. This test drives a REAL catchUp() over a
// span that crosses BOTH a tod-band edge (§3.4: off-peak/baseline/peak) AND
// catchup.ts's own 24h full-rate bucket edge, then checks the result against
// an independent tick-by-tick reference sum (not a reuse of production
// segment code) — same "drive the real mechanism, not just the reducer in
// isolation" rationale as economy-catchup.test.ts.
//
// Only a facility (cooling-unit) draw is used — no contracts/rack placement
// — so power's nextScheduledEventTick stays null throughout (no surge/
// brownout candidates), meaning the ENTIRE post-fine-resolution window
// resolves via advanceContinuous(), which is exactly what's under test here.
import { describe, expect, test } from 'vitest';
import { catchUp } from '@core/catchup';
import { BALANCE } from '@core/balance';
import { initialAssetsState } from '@core/domains/assets';
import { initialPowerState, type DrInterval } from '@core/domains/power';
import { gameStateMinimal, MINIMAL_ROW_ID, MINIMAL_SITE_ID } from '@core/fixtures/gameState.minimal';
import { coolingUnitId, roomId, siteId } from '@core/ids';
import { modules, tick } from '@core/reducer';
import { stubOnlyState } from '@core/fixtures/gameState.stubOnly';
import type { GameState } from '@core/types';

const SITE = siteId('site-a');
const ROOM = roomId('room-a');
const COOLING_UNIT = coolingUnitId('cooling-a');
const FACILITY_MW = 4;

function referenceTodMultiplier(tick: number): number {
  const hourOfDay = Math.floor((tick % 86_400) / 3600);
  if (hourOfDay >= 14 && hourOfDay < 20) return 1.35;
  if (hourOfDay >= 0 && hourOfDay < 6) return 0.8;
  return 1.0;
}

// Independent oracle: a plain tick-by-tick sum using the brief's verbatim
// band values, deliberately NOT calling any of power.ts's own segment code —
// this is the thing that must agree with the real reducer's output, not a
// restatement of it.
function referenceEnergyBilledCents(fromTick: number, toTick: number): number {
  let total = 0;
  for (let t = fromTick; t < toTick; t++) {
    total += (FACILITY_MW * BALANCE.powerRateCentsPerMWh * referenceTodMultiplier(t)) / 3600;
  }
  return total;
}

function stateWithFacilityDraw(): GameState {
  const topology: GameState['topology'] = {
    sites: { [SITE]: { id: SITE, name: 'Site A', feedCapacityMW: 1000, feedUpgradesPurchased: 0 } },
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
    rows: {},
    slots: {},
  };

  const assets: GameState['assets'] = {
    ...initialAssetsState(),
    coolingUnits: {
      [COOLING_UNIT]: {
        id: COOLING_UNIT,
        roomId: ROOM,
        floorPosition: 1,
        ratingMW: FACILITY_MW,
        condition: 100,
        online: true,
        scheduledFailure: null,
        history: [],
      },
    },
  };

  return { ...stubOnlyState, topology, assets, power: initialPowerState() };
}

describe('power x catchup pairwise — tod-pricing exactness across a real event-jump span (task-B2.1-brief.md)', () => {
  test('a real catchUp() spanning 30h from midnight (off-peak -> baseline -> peak -> baseline -> off-peak, crossing catchup.ts\'s own 24h bucket edge) bills exactly, matching an independent per-tick reference sum', () => {
    const departureTick = 0; // midnight — off-peak band starts immediately
    const state: GameState = { ...stateWithFacilityDraw(), meta: { ...stubOnlyState.meta, tick: departureTick } };

    const awaySeconds = 30 * 3600; // 30h: past the 1h fine-resolution window, crosses every tod band at least once, AND catchup.ts's 24h full-rate bucket edge
    const { state: after, report } = catchUp(state, awaySeconds);

    expect(after.meta.tick - departureTick).toBe(awaySeconds); // sanity: full span simulated, not short-circuited
    expect(report.simulatedSeconds).toBe(awaySeconds);

    const expected = referenceEnergyBilledCents(departureTick, departureTick + awaySeconds);
    expect(after.power.energyBilledCents).toBeCloseTo(expected, 6);
    expect(after.power.energyBilledCents).toBeGreaterThan(0);
  });
});

// task-B2.2-brief.md Step 1's last required test: "catch-up across a whole
// interval yields identical cash to fine ticking (real catchUp() — B0.2's
// handler credits it)". Drives the SAME real reducer two ways from the SAME
// starting state — plain tick()-by-tick() vs. one real catchUp() call — and
// compares the cash B0.2's economy.drPaymentEarned handler credited (the
// MonthlyPL.drPaymentsCents line), not overall economy.cashCents.
//
// Scoping note (see task-B2.2-report.md for the full writeup): overall
// cashCents is NOT used for the comparison because gameStateMinimal already
// exhibits a real, pre-existing, DR-unrelated coarse≡fine gap in economy's
// OWN revenue/power-cost crediting during a real catchUp() — reproducible
// with zero DR interval present at all, confirmed by direct experiment
// (fine vs. coarse cashCents already diverge over an 8000-tick catchUp() of
// the bare fixture). That gap is economy.ts's own domain and pre-dates this
// task; comparing overall cashCents here would make this test flaky against
// an unrelated, out-of-scope issue. drPaymentsCents isolates exactly the
// quantity this task owns.
//
// task-BI0 (fixes the masking flaw this test's comment used to document as
// "pre-existing, out of scope"): power's own nextScheduledEventTick now
// takes `(state, now)` and filters every candidate to `> now` before its
// internal min, so a continuously-drawing placement's permanently-stale
// SurgeWindow candidate (`startedAtTick + SURGE_DURATION_TICKS`, never
// invalidated by design — see that file's own comment) can no longer mask
// this domain's still-pending DR-end candidate. Retirement/payment was
// never INCORRECT before this fix (contracts.ts's unconditional board
// refresh backstopped it within <= 1800 ticks either way), but power now
// independently self-schedules its own DR end (and start) again, and the
// "power x catchup pairwise — DR start wakes catch-up" describe block below
// asserts this directly.
describe('power x catchup pairwise — a real catchUp() across a whole DR interval matches fine ticking (task-B2.2-brief.md)', () => {
  test('the drPaymentsCents credited by catchUp() equals the drPaymentsCents credited by the same number of live tick() calls', () => {
    const interval: DrInterval = {
      id: 'dr-catchup-fixture',
      siteId: MINIMAL_SITE_ID,
      startTick: 4000, // past catchup.ts's 3600-tick fine-resolution window — forces the event-jump path
      durationTicks: 1800,
      curtailFraction: BALANCE.dr.curtailFraction,
      paymentCentsPerMWhAvoided: BALANCE.dr.paymentCentsPerMWhAvoided,
    };
    const start: GameState = { ...gameStateMinimal, power: { ...gameStateMinimal.power, drCurtailment: [interval] } };
    const totalTicks = 8000; // past the interval's own end (5800) plus a full contracts-refresh cycle of margin

    let fine = start;
    for (let i = 0; i < totalTicks; i++) fine = tick(fine);

    const { state: coarse } = catchUp(start, totalTicks);

    expect(coarse.meta.tick).toBe(start.meta.tick + totalTicks);
    const coarseDrPaymentsCents = coarse.economy.plHistory.at(-1)?.drPaymentsCents ?? 0;
    const fineDrPaymentsCents = fine.economy.plHistory.at(-1)?.drPaymentsCents ?? 0;
    expect(coarseDrPaymentsCents).toBeGreaterThan(0); // sanity: not a vacuous 0 === 0 pass
    expect(fineDrPaymentsCents).toBeGreaterThan(0);
    expect(coarseDrPaymentsCents).toBeCloseTo(fineDrPaymentsCents, 6);
  });
});

// task-B2.3-brief.md Step 1's last required test: "works through catch-up
// (real catchUp() with tripped row + tier-3 site)". power.test.ts (domain-
// owned tests) hand-assembles TickContext and calls powerRealModule.tick()
// directly, tick-by-tick — it never proves the staggered restart survives a
// real event-jump span, where catchUp() may call tick() sparsely (or not at
// all, for a while) rather than once per tick. Same "drive the real
// mechanism" rationale as the other tests in this file.
describe('power x catchup pairwise — Orchestration staggered breaker auto-restart survives a real catchUp() (task-B2.3-brief.md)', () => {
  test('a tripped row on a tier-3 site ends fully restored (breaker reset, draw > 0) after a real catchUp()', () => {
    const trippedTier3State: GameState = {
      ...gameStateMinimal,
      power: { ...gameStateMinimal.power, rowDraw: { [MINIMAL_ROW_ID]: { instantaneousMW: 0, breakerTripped: true } } },
      verdigris: { perSite: { [MINIMAL_SITE_ID]: { tier: 3, trial: null } } },
    };

    // Past BALANCE.catchup.fineResolutionSeconds (3600) — exercises both the
    // fine-resolution (one real tick() per second) and event-jump phases,
    // not just the trivially-always-real-ticking fine window. The fixture's
    // single placement (gameStateMinimal's starter contract, tiny 0.3 MW
    // draw against a generously-sized starter row breaker) is comfortably
    // admitted on the very first tick() call regardless of phase, so this
    // is a wiring/end-to-end check, not a multi-window stagger stress test
    // (power.test.ts's own multi-placement fixture already covers exact
    // per-window pacing directly against powerRealModule.tick()).
    const { state: after } = catchUp(trippedTier3State, 5000);

    expect(after.power.rowDraw[MINIMAL_ROW_ID]?.breakerTripped).toBe(false);
    expect(after.power.rowDraw[MINIMAL_ROW_ID]?.instantaneousMW).toBeGreaterThan(0);
  });

  test('tier < 3 (the default, no verdigris purchase): the same tripped row stays tripped through the identical real catchUp() span', () => {
    const trippedTier0State: GameState = {
      ...gameStateMinimal,
      power: { ...gameStateMinimal.power, rowDraw: { [MINIMAL_ROW_ID]: { instantaneousMW: 0, breakerTripped: true } } },
    };

    const { state: after } = catchUp(trippedTier0State, 5000);

    expect(after.power.rowDraw[MINIMAL_ROW_ID]?.breakerTripped).toBe(true);
    expect(after.power.rowDraw[MINIMAL_ROW_ID]?.instantaneousMW).toBe(0);
  });
});

// task-BI0's own required regression: "DR start candidate wakes catch-up at
// interval start again" — a real catchUp() test, not just a direct
// nextScheduledEventTick(state, now) check (power.test.ts already covers
// that in isolation). Before this task, power's nextScheduledEventTick
// deliberately omitted the interval's OWN start candidate (B2.2's
// end-only workaround, reverted above) — this proves catchup.ts's
// event-jump loop now actually lands a discrete tick() call exactly at the
// interval's startTick again, not just its end.
describe('power x catchup pairwise — a real catchUp() wakes at a DR interval\'s START, not just its end (task-BI0)', () => {
  test('a scheduled-but-not-yet-active DR interval causes catchUp() to call power.tick() at exactly its startTick', () => {
    const interval: DrInterval = {
      id: 'dr-wake-start',
      siteId: MINIMAL_SITE_ID,
      startTick: 4000, // past the 3600-tick fine-resolution window — forces the event-jump path
      durationTicks: 5000, // ends at 9000 — well past this span's own end, so only START is exercised
      curtailFraction: BALANCE.dr.curtailFraction,
      paymentCentsPerMWhAvoided: BALANCE.dr.paymentCentsPerMWhAvoided,
    };
    const start: GameState = { ...gameStateMinimal, power: { ...gameStateMinimal.power, drCurtailment: [interval] } };

    const observedTicks: number[] = [];
    const registry = {
      ...modules,
      power: {
        ...modules.power,
        tick: (state: GameState['power'], ctx: Parameters<(typeof modules)['power']['tick']>[1]) => {
          observedTicks.push(ctx.tick);
          return modules.power.tick(state, ctx);
        },
      },
    };

    const awaySeconds = 4500; // past interval.startTick (4000) but well short of its end (9000)
    catchUp(start, awaySeconds, registry);

    // The dueTick+1 convention: nextScheduledEventTick(state, now) returns
    // startTick + 1, so catchup.ts's event-jump loop calls tick() with
    // ctx.tick = (startTick + 1) - 1 = startTick exactly.
    expect(observedTicks).toContain(interval.startTick);
  });
});
