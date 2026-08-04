// I5 assertion: tier-window-organic G1 (design §8.4 round-8) — "a greedy-ROI
// bot organically buys its first G1 rack in the day 5-7 window" (the
// design's own bot-sim beat). Split into two tests, deliberately:
//
// 1. A genuine, currently-PASSING structural test: G1 really IS the
//    highest-margin-per-$1000-capex tier per the live BALANCE table (the
//    design's own claim that motivates this whole assertion in the first
//    place — §3.5.1's round-7/8 capacity-ceiling revision exists
//    specifically to keep an ROI-maximizing bot from stacking G1 forever).
// 2. A genuine, currently-FAILING sim-level test, wrapped in
//    `test.fails(...)`: the greedy-ROI bot never actually buys one, in the
//    day 5-7 window or ever, because `AssetsState.unlockedTiers` never
//    gains 'G1' (tests/assertions/manifest.md's Finding 1 — a missing
//    unlock MECHANISM, not a BALANCE tuning gap: `rack.purchase({tier:
//    'G1'})` is a real, permanent, silent no-op). Per this task's own "BE
//    HONEST... don't loosen an assertion to pass without flagging"
//    instruction, this asserts the real, unweakened claim rather than a
//    softened stand-in.
import { describe, expect, test } from 'vitest';
import { runBotSim } from '../bot-player';
import { greedyRoiPolicy, marginPerThousandCapex, TIERS_BY_ROI } from '../greedy-roi-policy';

describe('tier-window-organic G1 (design §8.4 round-8)', () => {
  test('G1 genuinely IS the highest margin-per-$1000-capex tier, live off BALANCE — the design claim this whole assertion exists to exercise', () => {
    expect(TIERS_BY_ROI[0]).toBe('G1');
    expect(marginPerThousandCapex('G1')).toBeGreaterThan(marginPerThousandCapex('AC1'));
    expect(marginPerThousandCapex('G1')).toBeGreaterThan(marginPerThousandCapex('G2'));
    expect(marginPerThousandCapex('G1')).toBeGreaterThan(marginPerThousandCapex('L1'));
  });

  test.fails('greedy-ROI actually owns >=1 G1 rack by day 7 — FAILS today: G1 is permanently unreachable (Finding 1), so the ROI-optimal purchase this bot WANTS to make (see the passing test above) is silently rejected every single check-in', () => {
    const { finalState } = runBotSim({ policy: greedyRoiPolicy, days: 7 });
    const ownsAnyG1 = Object.values(finalState.assets.racks).some((rack) => rack.tier === 'G1');
    expect(ownsAnyG1).toBe(true);
  }, 30_000);
});
