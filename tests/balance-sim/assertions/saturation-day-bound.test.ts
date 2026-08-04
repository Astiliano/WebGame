// I5 assertion: saturation-day bound, day 14-18 (+3 slack, i.e. by day 21)
// (design §8.4, task-I5-brief.md). The design's own bot-sim expects a
// greedy-ROI fleet to hit a real capacity ceiling (row/floor-position count
// × site feed MW, once G1's higher per-rack draw is in the mix) and stop
// growing somewhere in the day 14-18 window.
//
// See tests/assertions/manifest.md's Finding 1 (CRITICAL): G1 is
// permanently unreachable in this codebase — `AssetsState.unlockedTiers`
// never gains anything past `['AC1']`, so `rack.purchase({tier:'G1'})` is a
// silent no-op forever (assets.ts's own purchase gate). A greedy-ROI bot
// therefore keeps buying the ONLY tier it can (AC1 — cheaper, lower draw,
// so it fills the SAME row/feed-MW ceiling far more slowly than the
// design's G1-mixed trajectory assumed) and has NOT saturated anywhere
// near day 14-21 — confirmed below, wrapped in `test.fails(...)` (vitest's
// "this keeps failing, on purpose, until the root cause is fixed"
// primitive) per this task's own "BE HONEST... don't loosen an assertion
// to pass without flagging" instruction: the assertion body is the real,
// unweakened design claim, not a softened stand-in.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import { runBotSim, traceForDay } from '../bot-player';
import { greedyRoiPolicy } from '../greedy-roi-policy';
import { must } from '../testUtil';

const SATURATION_DAY = 21; // design's day 14-18 window + the brief's own "+3" slack

describe('saturation-day bound, day 14-18 (+3) (design §8.4)', () => {
  test.fails('greedy-ROI fleet growth has plateaued (saturated) by day 21 — FAILS today: AC1-only growth (Finding 1) has not hit any ceiling by then', () => {
    const { trace } = runBotSim({ policy: greedyRoiPolicy, days: 25 });
    const atSaturationDay = must(traceForDay(trace, SATURATION_DAY), `day ${String(SATURATION_DAY)} trace entry`);
    const atEnd = must(traceForDay(trace, 25), 'day 25 trace entry');
    // The real, unweakened claim: no more racks are added after the
    // saturation-day window closes. Today's actual trajectory keeps adding
    // racks every 1-2 check-ins straight through day 25 (17 racks vs. 14 at
    // day 21) — floor-position headroom (BALANCE.site1.floorPositions / 2
    // rows × BALANCE.rowSlots per row = 25 AC1 slots) isn't exhausted until
    // long after day 21 at AC1's per-rack draw/cost, which is exactly the
    // gap Finding 1 describes.
    expect(atEnd.fleetSize).toBe(atSaturationDay.fleetSize);
  }, 60_000);

  test('sanity: the REAL (AC1-only) floor-position ceiling this fleet is actually growing toward is well past the design\'s day-21 window, not merely late by a few days', () => {
    // Structural, not sim-derived: §3.5.1's own accounting (also duplicated
    // in greedy-roi-policy.ts's row-opening logic) — each row consumes 2
    // floor positions (row + its paired cooling unit), so the site's total
    // AC1-only slot ceiling is (floorPositions / 2) rows × rowSlots/row.
    const maxRows = Math.floor(BALANCE.site1.floorPositions / 2);
    const maxAc1Slots = maxRows * BALANCE.rowSlots;
    expect(maxAc1Slots).toBeGreaterThan(20); // 25 in current BALANCE — a materially higher target than "~14 racks by day 21" ever was
  });
});
