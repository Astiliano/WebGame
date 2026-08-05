// I5/Beta BI2 assertion: saturation-day bound, day 14-18 (+3 slack, i.e. by
// day 21) (design §8.4, §3.5.1). The design's own bot-sim expects a
// greedy-ROI fleet to hit a real capacity ceiling (site-1's feed, §3.5.1)
// and stop growing somewhere in the day 14-18 window.
//
// HISTORY: alpha's Finding 3 (manifest.md) diagnosed the real binding
// constraint as the site's ROW/FLOOR-POSITION ceiling (~25-26 racks,
// day 34-36) rather than feed — because the alpha-era policy never modeled
// site-1's feed capacity (BALANCE.site1.stockFeedMW) as a purchase
// constraint at all; nothing in the domain layer enforces it either
// (feedCapacityMW only ever feeds a live brownout signal in power.ts, never
// blocks a rack.purchase). This task (BI2) fixed that: greedy-roi-policy.ts
// now compares nameplate site draw against feedCapacityMW before every
// purchase (fitsFeed) and, once the top-ROI tier structurally can't fit,
// performs a real G1->G2 densification swap (design §3.5.1's own intended
// mechanism) rather than continuing to grow via floor positions alone. The
// wall is now genuinely FEED-driven, not floor-driven — the correct root
// cause per §3.5.1 — and lands far earlier than alpha's day 34-36.
//
// STILL FAILS the exact day 14-18(+3) window, for a materially different
// and better-understood reason than Finding 3: the observed wall is
// ~day 31 (fleet plateaus, last purchase around day 31, a G1->G2 swap
// around day 37 — task-anchor-fix update below). Root-caused (not guessed)
// via a scratch-instrumented trace to a real, additive cost the design's
// own day-by-day table doesn't itemize:
//   1. The anchor's own "2 dedicated racks" requirement (design §5.1) is a
//      genuine revenue tax while it's in effect — a bot that greedily fills
//      every slot with contract placements never has 2 idle racks for
//      anchor.sign to find, so greedy-roi-policy.ts reserves 2 qualifying
//      racks from ordinary assignment (staged: 1 as soon as any G1+ exists,
//      the 2nd once the fleet has grown to 5+ racks on its own, so the tax
//      is a bounded fraction of capacity, not most of a still-tiny fleet —
//      two more aggressive staging strategies were tried and empirically
//      failed, see greedy-roi-policy.ts's own anchorReserveRackIds comment
//      for the full account). This reservation window (~day 6-22 in the
//      current trace) directly delays the capital available to keep buying
//      G1 at the design's implied pace.
//   2. task-anchor-fix UPDATE (FIXED, was a live 2nd cost when this file was
//      first written): a real PRODUCTION BUG in anchor.sign — its 2
//      dedicated placements each read the FULL 2-rack
//      `contract.offer.maxDrawMW`/`computeSlots` instead of each
//      placement's own single-rack share (confirmed then:
//      `usedComputeSlotsOnRack` read 8 on a 4-slot G1 rack immediately
//      after signing), which overloaded and tripped the anchor's hosting
//      row's breaker the moment the anchor signed. Now fixed
//      (task-anchor-fix-report.md, contracts.ts's contractPlacementShare):
//      each placement carries its own rack's correct half, so signing an
//      anchor no longer trips the breaker at all — greedy-roi-policy.ts's
//      breakerRecoveryActions (still present, harmless) simply never has
//      anything to recover from this cause anymore. Removing the bug's
//      over-draw means the anchor's TRUE (smaller) power footprint takes a
//      few more days to hit the site's real feed ceiling than the buggy,
//      over-drawing version did — the plateau moved from ~day 30 to ~day 31
//      and the G1->G2 swap from ~day 33 to ~day 37, a small, expected,
//      correctly-directed shift now that cost (2) is gone and only cost (1)
//      remains.
// Every BALANCE.site1 constant (floorPositions, rowBreakerMW, stockFeedMW,
// feedUpgrade1/2, rowBreakerUpgradeCents, l1RowBreakerUpgradeCents,
// coolingUnitCents) already matches design §3.5.1's own stated round-8
// table exactly — verified against the design doc line by line before any
// tuning was attempted. There is no BALANCE.ts value to change here without
// silently overriding a number the design spec states explicitly (the
// honesty-rule line this task's brief itself draws) — the residual gap is
// a policy-reachable-behavior question entangled with a real domain bug,
// not a tunable. Kept `test.fails` with this updated root-cause note.
//
// growth-UI-follow-on UPDATE (coordinator-adjudicated fix-now, ratified —
// "the row cost is CORRECT and stays; design-mandated; pacing drift is
// under the ratified as-measured decision"): row.leaseOpen was wired to a
// real BALANCE.rowFitOutCents ($4,000) capex charge on success — design
// §3.5.1/BI2's lever list ("rows (fit-out)") always intended this; the
// constant existed and was tested for its literal value but was never
// wired to a spend anywhere before now. This is a THIRD additive cost on
// top of (1)/(2) above, same shape: every row this policy opens (roughly
// once per 5 racks, BALANCE.rowSlots) now also pays $4k before the rack
// purchases that follow can resume, pushing the plateau a few more days
// out. Confirmed via a scratch-instrumented full-length trace (not
// guessed): fleet size climbs 12->13->14->15 across days 30-33 (previously
// plateaued ~day 31 per the task-anchor-fix UPDATE above), holds at 15
// through day 39, then one more row-open + purchase cycle lands day 40,
// after which it holds flat at 16 through at least day 50. RUN_DAYS bumped
// 35->45 for margin (same "give the fixed, now-correctly-slower mechanism
// enough runway to fire" adjustment tier-window-organic-g2-l1.test.ts's own
// RUN_DAYS 35->45 bump made for the causally-downstream G1->G2 swap) — the
// exact design-window detector below (day 14-18(+3), `test.fails`) is
// otherwise unchanged; this is strictly an observation-window extension,
// not a balance retune (no balance.ts or policy file touched).
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import { runBotSim, traceForDay } from '../bot-player';
import { greedyRoiPolicy } from '../greedy-roi-policy';
import { must } from '../testUtil';

const SATURATION_DAY = 21; // design's day 14-18 window + the brief's own "+3" slack
const RUN_DAYS = 45; // growth-UI-follow-on UPDATE: bumped from 35 — the row.leaseOpen capex charge pushed the real plateau to ~day 40 (was ~day 31); 45 gives the same margin-past-plateau tier-window-organic-g2-l1.test.ts's own RUN_DAYS=45 gives its (causally downstream) day-37 swap

describe('saturation-day bound, day 14-18 (+3) (design §8.4/§3.5.1)', () => {
  // Run once, shared by every test below.
  const { trace } = runBotSim({ policy: greedyRoiPolicy, days: RUN_DAYS });
  const atSaturationDay = must(traceForDay(trace, SATURATION_DAY), `day ${String(SATURATION_DAY)} trace entry`);
  const atEnd = must(traceForDay(trace, RUN_DAYS), `day ${String(RUN_DAYS)} trace entry`);

  test.fails('greedy-ROI fleet growth has plateaued (saturated) by day 21 — FAILS today: the real feed-driven wall (see file header) lands around day 40, ~19 days past the design window, taxed by the anchor-reservation cost plus (growth-UI-follow-on) the now-real row.leaseOpen capex charge documented above', () => {
    expect(atEnd.fleetSize).toBe(atSaturationDay.fleetSize);
  });

  test('sanity: fleet growth from day 21 onward is genuinely still happening (not a fluke reading of two already-equal numbers) — proves the day-21 failure above is real, not a measurement artifact', () => {
    expect(atEnd.fleetSize).toBeGreaterThan(atSaturationDay.fleetSize);
  });

  test('sanity: the wall IS now feed-driven, not floor-driven — the fix this task made. Fleet size at the plateau stays well under the floor-position ceiling (25 racks, BALANCE.site1.floorPositions/2 * BALANCE.rowSlots), proving floor positions are NOT what stopped growth (unlike alpha\'s Finding 3)', () => {
    const maxFloorRackSlots = Math.floor(BALANCE.site1.floorPositions / 2) * BALANCE.rowSlots;
    expect(atEnd.fleetSize).toBeLessThan(maxFloorRackSlots);
  });

  test('sanity: growth genuinely does eventually stop within this run\'s window (a real plateau exists, not unbounded growth) — the wall is real, just later than targeted', () => {
    const finalTen = trace.filter((entry) => entry.day >= RUN_DAYS - 5);
    const fleetSizes = new Set(finalTen.map((entry) => entry.fleetSize));
    expect(fleetSizes.size).toBeLessThanOrEqual(2); // stable (allowing one more purchase mid-window) rather than still climbing every day
  });
});
