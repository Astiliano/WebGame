// I5 assertion: saturation-day bound, day 14-18 (+3 slack, i.e. by day 21)
// (design §8.4, task-I5-brief.md). The design's own bot-sim expects a
// greedy-ROI fleet to hit a real capacity ceiling (row/floor-position count
// × site feed MW) and stop growing somewhere in the day 14-18 window.
//
// UPDATED (orchestrator ruling, I5 follow-up): Finding 1 (G1 permanently
// unreachable) is RESOLVED — `src/core/new-game.ts` now seeds
// `unlockedTiers: ['AC1', 'G1']` per the ruling (design §9.1: alpha ships
// both tiers from game start; "G1 unlocked day 5-6" is an ECONOMIC beat —
// first G1 becomes affordable — not a gated mechanism in alpha). The
// greedy-ROI bot now genuinely buys G1 (confirmed: day-0 cash drops by
// exactly BALANCE.tiers.G1.costCents, the top-ranked `TIERS_BY_ROI` pick).
//
// With G1 real and reachable, this assertion's REAL body was re-run (not
// re-wrapped by default) — **it still fails, for a genuinely different
// reason than Finding 1**: fleet growth does not plateau by day 21. Fleet
// size at day 21 is 14 racks and still climbing at day 30 (21 racks) — an
// out-of-band 40-day exploration (not run here, for suite-runtime budget —
// see task-I5-report.md's follow-up notes) shows the fleet doesn't actually
// stop growing until ~day 34-36 (~25-26 racks), which is exactly
// `BALANCE.site1.floorPositions / 2` rows × `BALANCE.rowSlots` — the real
// binding constraint is the SITE'S ROW/FLOOR-POSITION CEILING, not a
// tier-mix effect, and it isn't reached until roughly 15+ days past the
// design's stated window. This is a genuine BALANCE-tunable pacing gap
// (`BALANCE.site1.floorPositions`, or the capital-deployment rate implied
// by `BALANCE.tiers`/`BALANCE.marginMultiplier`), not a missing mechanism —
// flagged as Finding 3 below rather than retuned unilaterally (a pacing
// change is a product/balance decision, task-I5-brief.md's own "tuning
// balance.hazard/board coefficients is expected here" allowance doesn't
// cover silently moving site-capacity numbers to make a test pass).
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import { runBotSim, traceForDay } from '../bot-player';
import { greedyRoiPolicy } from '../greedy-roi-policy';
import { must } from '../testUtil';

const SATURATION_DAY = 21; // design's day 14-18 window + the brief's own "+3" slack
const RUN_DAYS = 30; // long enough past SATURATION_DAY to prove continued growth without paying the full ~35-day-to-actual-plateau runtime cost

describe('saturation-day bound, day 14-18 (+3) (design §8.4)', () => {
  // Run once, shared by every test below — this file's real cost is "one
  // 30-day sim", not "one per test" (same pattern every other multi-test
  // file in this suite uses, e.g. daily-checkins-beat-3-day-gaps.test.ts).
  const { trace } = runBotSim({ policy: greedyRoiPolicy, days: RUN_DAYS });
  const atSaturationDay = must(traceForDay(trace, SATURATION_DAY), `day ${String(SATURATION_DAY)} trace entry`);
  const atEnd = must(traceForDay(trace, RUN_DAYS), `day ${String(RUN_DAYS)} trace entry`);

  test.fails('greedy-ROI fleet growth has plateaued (saturated) by day 21 — FAILS today: Finding 1 (G1 unreachable) is resolved, but the site\'s row/floor-position ceiling isn\'t hit until ~day 34-36 (Finding 3, a genuine pacing gap — see file header)', () => {
    // The real, unweakened claim: no more racks are added after the
    // saturation-day window closes. Today's actual trajectory keeps adding
    // racks well past day 21 (21 racks by day 30 vs. 14 at day 21).
    expect(atEnd.fleetSize).toBe(atSaturationDay.fleetSize);
  });

  test('sanity: fleet growth from day 21 to day 30 is genuinely still happening (not a fluke reading of two already-equal numbers)', () => {
    expect(atEnd.fleetSize).toBeGreaterThan(atSaturationDay.fleetSize);
  });

  test('sanity: the REAL row/floor-position ceiling this fleet is actually growing toward (§3.5.1: 2 floor positions per row, row+paired cooling)', () => {
    const maxRows = Math.floor(BALANCE.site1.floorPositions / 2);
    const maxRackSlots = maxRows * BALANCE.rowSlots;
    expect(maxRackSlots).toBeGreaterThan(20); // 25 in current BALANCE — matches the ~25-26 rack plateau observed in the out-of-band exploration run
  });
});
