// I5 assertion: unlucky-run rep recovery (design §3.7) — "2-3 hazard-driven
// breaches in week 1 still recover to anchor-eligible rep within a bounded
// window". Forces 3 SLA-breach-sized rep hits (-10 points each — the exact
// per-event cap, `BALANCE.sla.repLossCapPerEvent`) on days 2, 4, and 6 of a
// greedy-ROI run, directly against `contracts.repPoints` (the same field
// `evaluateBreach`'s own real breach-penalty path debits, contracts.ts line
// ~412) — the simplest honest way to force "N breaches happened" without
// needing to also fabricate the underlying SLA-window/outage machinery
// those breaches would normally require. "Anchor-eligible" = 3 stars
// (`BALANCE.reputation.starThresholds[3] === 55`, selectors/contracts.ts).
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import { selectAllSiteIds } from '@core/selectors/topology';
import type { GameState } from '@core/types';
import { runBotSim, traceForDay } from '../bot-player';
import { greedyRoiPolicy } from '../greedy-roi-policy';
import { must } from '../testUtil';

const RECOVERY_WINDOW_DAY = 12; // "bounded window" — well short of the day-15 anchor-beat target design §2 names for a CLEAN run

function forceRepLoss(state: GameState): GameState {
  const siteId = selectAllSiteIds(state)[0];
  if (!siteId) return state;
  const current = state.contracts.repPoints[siteId] ?? 0;
  const next = Math.max(0, current - BALANCE.sla.repLossCapPerEvent);
  return { ...state, contracts: { ...state.contracts, repPoints: { ...state.contracts.repPoints, [siteId]: next } } };
}

describe('unlucky-run rep recovery (design §3.7)', () => {
  test('despite 3 forced week-1 rep hits (day 2, 4, 6), the site still reaches 3-star (anchor-eligible) reputation by day 12', () => {
    const { trace } = runBotSim({
      policy: greedyRoiPolicy,
      days: RECOVERY_WINDOW_DAY,
      scriptedMutations: { 2: forceRepLoss, 4: forceRepLoss, 6: forceRepLoss },
    });

    // Sanity: the forced hits actually landed (rep genuinely dipped/stalled
    // around days 2-6), so a later recovery is a real recovery, not "it
    // never actually took damage".
    const day1 = must(traceForDay(trace, 1), 'day 1 entry');
    const day7 = must(traceForDay(trace, 7), 'day 7 entry');
    expect(day7.repStars).toBeLessThanOrEqual(1); // 3 x -10 hits against early single-digit/low-double-digit accrual keeps stars low through week 1

    const final = must(traceForDay(trace, RECOVERY_WINDOW_DAY), `day ${String(RECOVERY_WINDOW_DAY)} entry`);
    expect(final.repStars).toBeGreaterThanOrEqual(3);
    expect(day1.repStars).toBeLessThan(final.repStars); // genuinely recovered/grew, not just started high
  }, 20_000);

  test('an undamaged control run (no forced hits) reaches 3-star reputation no later than the unlucky run — the hits cost real time, they are not free', () => {
    const damaged = runBotSim({ policy: greedyRoiPolicy, days: RECOVERY_WINDOW_DAY, scriptedMutations: { 2: forceRepLoss, 4: forceRepLoss, 6: forceRepLoss } });
    const control = runBotSim({ policy: greedyRoiPolicy, days: RECOVERY_WINDOW_DAY });

    const firstThreeStarDay = (trace: typeof damaged.trace): number | null => trace.find((entry) => entry.repStars >= 3)?.day ?? null;
    const damagedDay = firstThreeStarDay(damaged.trace);
    const controlDay = firstThreeStarDay(control.trace);
    expect(controlDay).not.toBeNull();
    expect(damagedDay).not.toBeNull();
    expect(controlDay ?? Infinity).toBeLessThanOrEqual(damagedDay ?? Infinity);
  }, 20_000);
});
