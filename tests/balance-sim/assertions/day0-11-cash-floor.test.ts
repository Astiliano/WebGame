// I5 assertion: day 0-11 cash floor >= $4k, loaded scenario (design §8.4).
// "Loaded" = the starter lease's daily charge (economy.ts's dailyLeaseCents,
// fires every day unconditionally — no extra setup needed) PLUS two forced
// repair events (day 3, day 7), simulating the worst-case early-game hazard
// hits the design's own bot-sim scenario names. Checked across BOTH named
// policies (greedy-ROI and fixed-queue) — the floor must hold regardless of
// purchase strategy.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import type { GameState } from '@core/types';
import { minCashCentsInRange, runBotSim } from '../bot-player';
import { fixedQueuePolicy } from '../fixed-queue-policy';
import { greedyRoiPolicy } from '../greedy-roi-policy';
import type { Policy } from '../bot-player';

const CASH_FLOOR_CENTS = 400_000; // $4,000, task-I5-brief.md's own figure

// Forces whichever rack is currently online offline — a real "asset just
// failed" state rewrite (Rack.online: false, same field assets.ts's own
// hazard-roll failure path sets), NOT a synthetic cash deduction. Both
// policies already include repairActions() (shared-policy-actions.ts) in
// their normal decision loop, so the very next check-in genuinely enqueues
// and eventually pays for a real repair work order — the same path a live
// hazard-driven failure would take.
function forceRackFailure(state: GameState): GameState {
  const target = Object.values(state.assets.racks).find((rack) => rack.online && rack.location.kind === 'slot');
  if (!target) return state;
  return { ...state, assets: { ...state.assets, racks: { ...state.assets.racks, [target.id]: { ...target, online: false } } } };
}

function runScenario(policy: Policy) {
  return runBotSim({
    policy,
    days: 11,
    scriptedMutations: {
      3: forceRackFailure,
      7: forceRackFailure,
    },
  });
}

describe('day 0-11 cash floor >= $4k, loaded scenario (design §8.4)', () => {
  test('greedy-ROI: cash never drops below $4k across day 0-11 with two forced repairs', () => {
    const { trace } = runScenario(greedyRoiPolicy);
    expect(trace.some((entry) => entry.events.includes('job.enqueue'))).toBe(true); // sanity: the forced failures actually produced a repair job
    expect(minCashCentsInRange(trace, 0, 11)).toBeGreaterThanOrEqual(CASH_FLOOR_CENTS);
  }, 30_000);

  test('fixed-queue: cash never drops below $4k across day 0-11 with two forced repairs (day-0 double-AC1 buy + day-1 EV2 + day-3 hire are the loaded scenario\'s own scripted capex, stacked on top of the forced repairs)', () => {
    const { trace } = runScenario(fixedQueuePolicy);
    expect(minCashCentsInRange(trace, 0, 11)).toBeGreaterThanOrEqual(CASH_FLOOR_CENTS);
  }, 30_000);

  test('sanity: a forced repair actually costs money (repairCostCents > 0 for every tier) — the scenario is genuinely loaded, not a no-op', () => {
    for (const tier of Object.values(BALANCE.tiers)) {
      expect(tier.repairCostCents).toBeGreaterThan(0);
    }
  });
});
