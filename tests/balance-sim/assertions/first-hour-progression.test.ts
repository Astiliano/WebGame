// I5 assertion: first-hour progression hits its milestones (design §8.4/§2
// — a review-round-1 addition to close a manifest gap: this row was
// missing entirely from the original manifest.md). Design §2's own pacing
// table starts with "first revenue 5min day 0" — this drives the
// FIXED-QUEUE policy (the tutorial-faithful one: a scripted day-keyed
// order matching design §2's own beats, not greedy-ROI's live ranking) for
// day 0's decide() call, then inspects fine-grained (minute-level, not
// day-level) progress through the first game hour, since the milestones
// this checks all fire well inside a single day and `runBotSim`'s own
// check-in granularity (whole days) is too coarse to observe them at the
// resolution the design's own "5min" figure needs.
//
// Bounds are deliberately loose (a fixed number of MINUTES, not an exact
// tick, and "within 5 minutes" rather than "within a narrow band around 5
// minutes") — real enough to catch an actual regression (a milestone that
// stops firing, or fires absurdly late), but not so tight that reasonable
// future policy/balance tuning breaks this file for no real reason.
//
// REAL BUG FOUND while validating this file, FIXED (not test.fails-wrapped
// — a genuine, small, well-understood production bug, not a design
// ambiguity): `progression.ts`'s `firstContractRevenue` check read
// `selectTrailing30dRevenueCents` (economy.ts), which is a once-a-MONTH
// snapshot (written only by `closeMonth()`), not a continuously-updated
// rolling window despite its name — confirmed via a scratch run: a
// starter-contract accept+assign at game start still showed
// `firstContractRevenue: null` a full in-game HOUR later, with cash
// visibly climbing from real revenue the whole time. This is the exact
// same latent bug tests/balance-sim/bot-player.ts's own
// `cumulativeRevenueCents` field hit and fixed (I5's original commit) —
// `progression.ts` (Track 6-owned; cross-track touch, flagged in this
// round's report) now reads `plHistory`'s live open-month accumulator
// instead, the same fix. `progression.test.ts` updated with a companion
// test proving the OLD signal alone is correctly NOT sufficient.
import { describe, expect, test } from 'vitest';
import { catchUp } from '@core/catchup';
import { initialGameState } from '@core/new-game';
import { apply } from '@core/reducer';
import { selectActivePlacements } from '@core/selectors/contracts';
import { selectMilestoneReachedTick, selectTutorialStep } from '@core/selectors/progression';
import { selectAllSiteIds } from '@core/selectors/topology';
import { selectTrialRemainingTicks } from '@core/selectors/verdigris';
import { TICKS_PER_DAY } from '@core/sim-time';
import type { GameState } from '@core/types';
import { fixedQueuePolicy } from '../fixed-queue-policy';
import { hireCount, runBotSim } from '../bot-player';
import { must } from '../testUtil';

const FIVE_MINUTES_TICKS = 5 * 60; // design §2: "first revenue 5min day 0"
const ONE_HOUR_TICKS = 60 * 60;

describe('first-hour progression hits its milestones (design §2/§8.4)', () => {
  // day-0 decide(), applied once — the fixed-queue policy's own scripted
  // day-0 beat (fixed-queue-policy.ts: 2x AC1 purchase) PLUS its baseline
  // acceptAndAssignActions (shared-policy-actions.ts, included in every
  // check-in) accepting+assigning the starter offer — exactly what a
  // player following the design's own tutorial-faithful script does at
  // t=0, before any time has elapsed at all.
  let bootedState: GameState = initialGameState('bot-sim');
  const siteId = must(selectAllSiteIds(bootedState)[0], 'starter site');
  for (const action of fixedQueuePolicy.decide(bootedState, 0)) bootedState = apply(bootedState, action);

  test('sanity: the starter contract is accepted+assigned by fixed-queue\'s own day-0 decide(), before any time elapses — the precondition every timed check below depends on', () => {
    expect(selectActivePlacements(bootedState).length).toBeGreaterThan(0);
  });

  test('firstRackPost milestone fires almost immediately — the free starter rack is online from game start, needs no purchase or elapsed time to detect', () => {
    const { state } = catchUp(bootedState, 60); // one minute is enough for progression's tick-poll to observe it
    expect(selectMilestoneReachedTick(state, 'firstRackPost')).not.toBeNull();
  });

  test('firstContractRevenue milestone fires within 5 game-minutes of day 0 (design §2: "first revenue 5min day 0")', () => {
    const { state } = catchUp(bootedState, FIVE_MINUTES_TICKS);
    const reachedTick = selectMilestoneReachedTick(state, 'firstContractRevenue');
    expect(reachedTick).not.toBeNull();
    expect(reachedTick ?? Infinity).toBeLessThanOrEqual(FIVE_MINUTES_TICKS);
  });

  test('the EV2 trial is active throughout the first hour (a genuine grant, not something that lapses from mere elapsed time — the trial is a play-time-only countdown, catchUp never burns it, per verdigris.ts\'s own design)', () => {
    const { state } = catchUp(bootedState, ONE_HOUR_TICKS);
    expect(selectTrialRemainingTicks(state, siteId)).toBeGreaterThan(0);
  });

  test('tutorialStep has genuinely advanced past its initial acceptStarterContract step within the first hour (progression is detecting real early-game actions, not stuck at boot)', () => {
    const { state } = catchUp(bootedState, ONE_HOUR_TICKS);
    expect(selectTutorialStep(state)).not.toBe('acceptStarterContract');
  });

  test('sanity: none of the above requires waiting a full day — every checked milestone/beat lands well inside the first game hour, not merely "eventually by day 1"', () => {
    const { state } = catchUp(bootedState, ONE_HOUR_TICKS);
    expect(ONE_HOUR_TICKS).toBeLessThan(TICKS_PER_DAY);
    expect(selectMilestoneReachedTick(state, 'firstRackPost')).not.toBeNull();
    expect(selectMilestoneReachedTick(state, 'firstContractRevenue')).not.toBeNull();
  });

  // Beta BI2 extension (task-BI2-brief.md: "first-hour extends through hire
  // day 3-4", design §2's own "First hire, ~100 min, Day 3-4" beat) — runs
  // the full fixed-queue bot-sim (not just day-0's own decide() call, this
  // file's own precondition above) through day 4, since a real hire needs
  // the workforce queue/hiring pipeline to actually run over several
  // check-ins, not just t=0's own instantaneous state.
  describe('extends through the first-hire beat (design §2: Day 3-4)', () => {
    const { trace } = runBotSim({ policy: fixedQueuePolicy, days: 4 });

    test('the founder-only fleet gains its first paid hire by day 3 — fixed-queue-policy.ts\'s own scripted day-3 staff.hire beat, dispatched for real', () => {
      const atDay3 = trace.find((entry) => entry.day === 3);
      expect(atDay3).not.toBeUndefined();
      expect(atDay3?.hires).toBeGreaterThanOrEqual(1);
    });

    test('sanity: the hire genuinely lands inside design\'s own day 3-4 window, not earlier (a scripted trigger, not an emergent one) and not later than day 4', () => {
      const beforeHireDay = trace.find((entry) => entry.day === 2);
      expect(beforeHireDay?.hires).toBe(0);
      const atOrAfterDay4 = trace.find((entry) => entry.day === 4);
      expect(atOrAfterDay4?.hires).toBeGreaterThanOrEqual(1);
    });

    test('sanity: hireCount reads paid technicians only, not the free founder — a fleet with zero paid staff correctly reads 0, not 1', () => {
      const day0State = runBotSim({ policy: fixedQueuePolicy, days: 0 }).finalState;
      expect(hireCount(day0State)).toBe(0);
    });
  });
});
