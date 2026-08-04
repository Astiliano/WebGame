// I5 assertion: daily check-ins out-earn 3-day gaps (design §3.2). Between
// check-ins, `catchUp()` bridges the gap continuously (offers still expire,
// power/thermal/hazard still accrue, revenue still ticks per §3.2's offline
// curve) — but PURCHASE and ACCEPT/ASSIGN decisions only ever happen at an
// actual check-in (a policy's `decide()` call). A player (or bot) checking
// in less often therefore deploys capital more slowly and lets accepted-
// but-unassigned capacity/board offers sit idle longer between passes —
// this should show up as strictly lower cumulative revenue and slower fleet
// growth over the same elapsed wall-clock span, not merely "the same
// outcome delivered later".
import { describe, expect, test } from 'vitest';
import { runBotSim, traceForDay } from '../bot-player';
import { greedyRoiPolicy } from '../greedy-roi-policy';
import { must } from '../testUtil';

const DAYS = 12; // divisible by the 3-day gap, so both runs land on day 12 exactly

describe('daily check-ins beat 3-day gaps (design §3.2)', () => {
  const daily = runBotSim({ policy: greedyRoiPolicy, days: DAYS, checkinIntervalDays: 1 });
  const gapped = runBotSim({ policy: greedyRoiPolicy, days: DAYS, checkinIntervalDays: 3 });

  test('same elapsed span (day 0-12): daily check-ins earn strictly more cumulative revenue than 3-day gaps', () => {
    const dailyFinal = must(traceForDay(daily.trace, DAYS), 'daily day-12 entry');
    const gappedFinal = must(traceForDay(gapped.trace, DAYS), 'gapped day-12 entry');
    expect(dailyFinal.cumulativeRevenueCents).toBeGreaterThan(gappedFinal.cumulativeRevenueCents);
  });

  test('same elapsed span: daily check-ins grow the fleet at least as fast as 3-day gaps (faster capital deployment)', () => {
    const dailyFinal = must(traceForDay(daily.trace, DAYS), 'daily day-12 entry');
    const gappedFinal = must(traceForDay(gapped.trace, DAYS), 'gapped day-12 entry');
    expect(dailyFinal.fleetSize).toBeGreaterThanOrEqual(gappedFinal.fleetSize);
  });

  test('the gap is not trivial — daily earns meaningfully more (>25% more revenue), not a rounding-noise difference', () => {
    const dailyFinal = must(traceForDay(daily.trace, DAYS), 'daily day-12 entry');
    const gappedFinal = must(traceForDay(gapped.trace, DAYS), 'gapped day-12 entry');
    expect(dailyFinal.cumulativeRevenueCents).toBeGreaterThan(gappedFinal.cumulativeRevenueCents * 1.25);
  });
});
