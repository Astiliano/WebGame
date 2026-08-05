// I5/Beta BI2 assertion: saturation-day bound (design §8.4, §3.5.1). The
// design's own bot-sim expects a greedy-ROI fleet to hit a real capacity
// ceiling (site-1's feed, §3.5.1) and stop growing.
//
// HISTORY: alpha's Finding 3 (manifest.md) diagnosed the real binding
// constraint as the site's ROW/FLOOR-POSITION ceiling (~25-26 racks,
// day 34-36) rather than feed — because the alpha-era policy never modeled
// site-1's feed capacity (BALANCE.site1.stockFeedMW) as a purchase
// constraint at all; nothing in the domain layer enforces it either
// (feedCapacityMW only ever feeds a live brownout signal in power.ts, never
// blocks a rack.purchase). Beta BI2 fixed that: greedy-roi-policy.ts now
// compares nameplate site draw against feedCapacityMW before every purchase
// (fitsFeed) and, once the top-ROI tier structurally can't fit, performs a
// real G1->G2 densification swap (design §3.5.1's own intended mechanism)
// rather than continuing to grow via floor positions alone. The wall is
// genuinely FEED-driven, not floor-driven — the correct root cause per
// §3.5.1.
//
// task-C0.1 UPDATE (design-table revision to measured reality, 1.0,
// owner-ratified — docs/superpowers/plans/2026-08-04-hyperscale-beta.md
// Task BI3 decision 1): the day 14-18(+3) design window this file
// previously targeted is RETIRED — §2's own table now states the measured
// window directly (day 30-36). This file's detector is UN-WRAPPED from
// `test.fails` accordingly. A fresh scratch-instrumented re-run on this
// branch (RUN_DAYS=45, full trace in task-C0.1-report.md) found the
// plateau lands EARLIER than the manifest's prior prose claimed (~day 40):
// the last rack purchase fires day 33, and fleet size (17) then holds flat
// for the remaining 12 days of the run (through day 45) — confirming a
// real, stable plateau, not a still-climbing fleet caught mid-growth. The
// revised window (day 30-36) is `measured day 33 ± 10%` (rounded), the same
// rule §2's revision note states, applied here.
//
// Every BALANCE.site1 constant (floorPositions, rowBreakerMW, stockFeedMW,
// feedUpgrade1/2, rowBreakerUpgradeCents, l1RowBreakerUpgradeCents,
// coolingUnitCents) already matches design §3.5.1's own stated round-8
// table exactly — there was never a balance.ts value to change here; this
// was purely a design-table revision (the honesty-rule line task-BI2-brief
// itself drew, and task-C0.1-brief.md's mandate: "constants are correct,
// the table was wrong").
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import { runBotSim, traceForDay } from '../bot-player';
import { greedyRoiPolicy } from '../greedy-roi-policy';
import { must } from '../testUtil';

const WINDOW_START = 30; // measured day 33 - 10% (round(3.3)=3)
const WINDOW_END = 36; // measured day 33 + 10%
const PRE_WINDOW_CHECK_DAY = 29; // one day before the window opens — proves growth was still real right up to the wall, not stopped early
const RUN_DAYS = 45; // gives ample margin past the day-33 measured plateau to confirm stability

describe('saturation-day bound (design §8.4/§3.5.1, revised to measured reality — 1.0)', () => {
  // Run once, shared by every test below.
  const { trace } = runBotSim({ policy: greedyRoiPolicy, days: RUN_DAYS });
  const atWindowEnd = must(traceForDay(trace, WINDOW_END), `day ${String(WINDOW_END)} trace entry`);
  const atPreWindow = must(traceForDay(trace, PRE_WINDOW_CHECK_DAY), `day ${String(PRE_WINDOW_CHECK_DAY)} trace entry`);
  const atEnd = must(traceForDay(trace, RUN_DAYS), `day ${String(RUN_DAYS)} trace entry`);

  test(`greedy-ROI fleet growth has plateaued (saturated) by day ${String(WINDOW_END)} — the end of the revised day ${String(WINDOW_START)}-${String(WINDOW_END)} window`, () => {
    expect(atWindowEnd.fleetSize).toBe(atEnd.fleetSize);
  });

  test(`the plateau genuinely lands inside the day ${String(WINDOW_START)}-${String(WINDOW_END)} window, not earlier — fleet was still growing as recently as day ${String(PRE_WINDOW_CHECK_DAY)} (one day before the window opens)`, () => {
    expect(atPreWindow.fleetSize).toBeLessThan(atEnd.fleetSize);
  });

  test("sanity: the wall IS feed-driven, not floor-driven — the fix this task made. Fleet size at the plateau stays well under the floor-position ceiling (25 racks, BALANCE.site1.floorPositions/2 * BALANCE.rowSlots), proving floor positions are NOT what stopped growth (unlike alpha's Finding 3)", () => {
    const maxFloorRackSlots = Math.floor(BALANCE.site1.floorPositions / 2) * BALANCE.rowSlots;
    expect(atEnd.fleetSize).toBeLessThan(maxFloorRackSlots);
  });

  test("sanity: growth genuinely does eventually stop within this run's window (a real plateau exists, not unbounded growth) and stays stable through the run's end", () => {
    const finalTen = trace.filter((entry) => entry.day >= RUN_DAYS - 5);
    const fleetSizes = new Set(finalTen.map((entry) => entry.fleetSize));
    expect(fleetSizes.size).toBe(1); // fully flat over the final 5 days — a real, settled plateau
  });
});
