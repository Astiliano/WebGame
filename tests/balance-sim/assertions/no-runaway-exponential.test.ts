// I5 assertion: no runaway exponential (design §8.4). Idle/management-game
// revenue growth should track fleet growth (roughly linear, driven by
// discrete rack purchases hitting real capacity ceilings — row slots, site
// feed MW), NOT compound exponentially the way an unconstrained
// reinvestment snowball would. Sim-level (not structural): drives the real
// greedy-ROI bot — the policy most likely to produce runaway reinvestment,
// since it plows every dollar above its cash reserve straight back into the
// highest-ROI purchase available every check-in — for 18 days and inspects
// the day-over-day revenue trajectory.
import { describe, expect, test } from 'vitest';
import { revenueBetween, runBotSim } from '../bot-player';
import { greedyRoiPolicy } from '../greedy-roi-policy';

const DAYS = 18;
// Days 0-2 are pure ramp-up noise (day-0/1 revenue is ~$0 — the very first
// contract has barely started accruing against its pattern curve — so any
// ratio against that denominator is meaningless, not a signal of runaway
// growth). Every assertion below starts its window at day 3, once revenue
// is a non-trivial, comparable quantity.
const WINDOW_START = 3;

describe('no-runaway-exponential (design §8.4)', () => {
  const { trace } = runBotSim({ policy: greedyRoiPolicy, days: DAYS });

  test('day-over-day revenue never more than triples once past the startup ramp', () => {
    const ratios: { day: number; ratio: number }[] = [];
    for (let day = WINDOW_START + 1; day <= DAYS; day++) {
      const prev = revenueBetween(trace, day - 2, day - 1);
      const cur = revenueBetween(trace, day - 1, day);
      if (prev === null || cur === null || prev <= 0) continue;
      ratios.push({ day, ratio: cur / prev });
    }
    expect(ratios.length).toBeGreaterThan(0); // sanity: the window actually produced comparable samples
    const runaway = ratios.filter((r) => r.ratio > 3);
    expect(runaway).toEqual([]);
  });

  test('the back half of the run does not grow revenue per day faster than ~4x the front half (fleet-size-driven, not compounding)', () => {
    const mid = WINDOW_START + Math.floor((DAYS - WINDOW_START) / 2);
    const frontRevenue = revenueBetween(trace, WINDOW_START, mid);
    const backRevenue = revenueBetween(trace, mid, DAYS);
    const frontDays = mid - WINDOW_START;
    const backDays = DAYS - mid;
    expect(frontRevenue).not.toBeNull();
    expect(backRevenue).not.toBeNull();
    const frontRatePerDay = (frontRevenue ?? 0) / frontDays;
    const backRatePerDay = (backRevenue ?? 0) / backDays;
    expect(frontRatePerDay).toBeGreaterThan(0); // sanity: the fleet is actually earning by the front window
    expect(backRatePerDay / frontRatePerDay).toBeLessThanOrEqual(4);
  });
});
