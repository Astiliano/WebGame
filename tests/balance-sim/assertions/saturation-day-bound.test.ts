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
// ~day 30 (fleet plateaus, last purchase around day 30, a G1->G2 swap
// around day 33). Root-caused (not guessed) via a scratch-instrumented
// trace to two real, additive costs the design's own day-by-day table
// doesn't itemize:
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
//   2. A genuine PRODUCTION BUG, found and root-caused while building this
//      policy (flagged, not fixed — out of this task's balance.ts/policy-
//      only file scope, contracts.ts is Track 4-owned): anchor.sign's 2
//      dedicated placements each read the FULL 2-rack
//      `contract.offer.maxDrawMW`/`computeSlots` instead of each
//      placement's own single-rack share (confirmed:
//      `usedComputeSlotsOnRack` reads 8 on a 4-slot G1 rack immediately
//      after signing). This overloads and trips the anchor's hosting row's
//      breaker the moment the anchor signs — greedy-roi-policy.ts's
//      breakerRecoveryActions recovers it (escalating the row's breaker,
//      same mechanism a real player would use), but the recovery itself
//      costs real capex+time, another tax stacked on top of (1).
// Every BALANCE.site1 constant (floorPositions, rowBreakerMW, stockFeedMW,
// feedUpgrade1/2, rowBreakerUpgradeCents, l1RowBreakerUpgradeCents,
// coolingUnitCents) already matches design §3.5.1's own stated round-8
// table exactly — verified against the design doc line by line before any
// tuning was attempted. There is no BALANCE.ts value to change here without
// silently overriding a number the design spec states explicitly (the
// honesty-rule line this task's brief itself draws) — the residual gap is
// a policy-reachable-behavior question entangled with a real domain bug,
// not a tunable. Kept `test.fails` with this updated root-cause note.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import { runBotSim, traceForDay } from '../bot-player';
import { greedyRoiPolicy } from '../greedy-roi-policy';
import { must } from '../testUtil';

const SATURATION_DAY = 21; // design's day 14-18 window + the brief's own "+3" slack
const RUN_DAYS = 35; // long enough past SATURATION_DAY to observe the real plateau (~day 30) without paying the full ~40-day runtime cost

describe('saturation-day bound, day 14-18 (+3) (design §8.4/§3.5.1)', () => {
  // Run once, shared by every test below.
  const { trace } = runBotSim({ policy: greedyRoiPolicy, days: RUN_DAYS });
  const atSaturationDay = must(traceForDay(trace, SATURATION_DAY), `day ${String(SATURATION_DAY)} trace entry`);
  const atEnd = must(traceForDay(trace, RUN_DAYS), `day ${String(RUN_DAYS)} trace entry`);

  test.fails('greedy-ROI fleet growth has plateaued (saturated) by day 21 — FAILS today: the real feed-driven wall (see file header) lands around day 30, ~9 days past the design window, taxed by the anchor-reservation + breaker-trip-recovery costs documented above', () => {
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
