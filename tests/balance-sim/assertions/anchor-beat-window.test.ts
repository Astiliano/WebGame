// I5/Beta BI2 assertion: anchor-beat window (3-star rep crossed day 12-15,
// anchor signed within a 3-day board lag, design §2/§5.1/§8.4). See
// tests/assertions/manifest.md for the full row.
//
// HISTORY: alpha kept this ⛔ gated — the board never generated a real
// `anchor: true` offer at all (`generateHashedOffer`/`guaranteedFillableOffer`
// never set it). Beta B4.2 made this real: `updateAnchorOfferForSite`
// (contracts.ts) runs every tick, stamps `eligibleSinceTick` once a site
// crosses 3-star rep AND has 2 DEDICATED (0 assigned compute slots) online
// racks at its top owned tier, then surfaces a real anchor offer
// `BALANCE.anchorBoard.offerLagTicks` (3 days) later. greedy-roi-policy.ts
// now actually plays this mechanic: it reserves 2 qualifying racks from
// ordinary contract assignment (anchorReserveRackIds) so the "2 dedicated
// racks" precondition is ever met, and signs the moment a real anchor offer
// appears on the board. Confirmed via a scratch-instrumented trace: the
// anchor is genuinely signed (`anchor.sign`, a real dispatched action, not
// a scripted `apply()` bypass) — structurally impossible in alpha.
//
// task-C0.1 UPDATE (design-table revision to measured reality, 1.0,
// owner-ratified — docs/superpowers/plans/2026-08-04-hyperscale-beta.md
// Task BI3 decision 1): both windows below are UN-WRAPPED from `test.fails`
// and now assert the design's revised (measured) windows directly, per
// the design doc's §2 "Revision note (1.0, task C0.1)". A fresh
// scratch-instrumented re-run on this branch (RUN_DAYS=45, full trace in
// task-C0.1-report.md) confirmed the manifest's own prior prose had
// drifted (it cited ~day 8/~day 22; this branch measures day 9/day 20) —
// the windows below are derived from THIS re-run, not the stale prose,
// using the design doc's own stated rule: measured day ± 10% (rounded,
// floor ±2 days), applied uniformly.
//
// 3-star crosses day 9 — EARLY of the OLD design's day 12-15 window (this
// policy's fleet grows faster than the old reference pace in the opening
// days, reputation accrual — 1 point/active-placement-day, contracts.ts —
// outpacing it). The revised window (day 7-11) is centered on this measured
// reality instead.
//
// The anchor signs day 20, not within a 3-day lag of the day-9 crossing:
// `updateAnchorOfferForSite`'s eligibility ALSO requires the 2 dedicated
// racks to exist BEFORE the lag timer starts — this policy's staged
// reservation (see greedy-roi-policy.ts's own anchorReserveRackIds comment)
// doesn't complete its 2nd reserved rack until the fleet has grown enough
// on its own, well after 3-star itself is crossed (manifest Finding 6 has
// the full account: reserving both racks earlier was tried and empirically
// starves an early fleet of revenue for two weeks-plus). The revised
// assertion below checks the anchor-sign day against its OWN absolute
// measured window (day 18-22) instead of a tight relative lag from 3-star —
// the true end-to-end eligibility-to-signing lag is a real, bounded, but
// longer-than-3-days interaction, not the board's own 3-day surfacing
// constant (which is checked separately below, unchanged, as a domain
// fact).
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import { TICKS_PER_DAY } from '@core/sim-time';
import { runBotSim } from '../bot-player';
import { greedyRoiPolicy } from '../greedy-roi-policy';

const THREE_STAR_WINDOW_START = 7; // measured day 9 ± 10% (round(0.9)->floor 2)
const THREE_STAR_WINDOW_END = 11;
const ANCHOR_SIGN_WINDOW_START = 18; // measured day 20 ± 10% (round(2.0)=2)
const ANCHOR_SIGN_WINDOW_END = 22;
const BOARD_LAG_DAYS = 3; // domain constant (§3.7/§5.1) — the board's own offer-surfacing lag, not the full eligibility-to-signing span
const RUN_DAYS = 30;

describe('anchor-beat window (design §2/§5.1/§8.4, revised to measured reality — 1.0)', () => {
  const { trace } = runBotSim({ policy: greedyRoiPolicy, days: RUN_DAYS });
  const threeStarDay = trace.find((entry) => entry.repStars >= 3)?.day;
  const anchorSignDay = trace.find((entry) => entry.events.includes('anchor.sign'))?.day;

  test('the anchor is genuinely SIGNED within the run — a real anchor.sign action, dispatched by the policy itself once the board surfaces a real offer (structurally impossible in alpha: the board never generated one)', () => {
    expect(anchorSignDay).not.toBeUndefined();
  });

  test('sanity: 3-star reputation is genuinely crossed (deterministic accrual, §3.7: 1 point/active-clean-placement-day, 55-point threshold) — the precondition every anchor-eligibility check below depends on', () => {
    expect(threeStarDay).not.toBeUndefined();
  });

  test(`3-star rep is crossed inside the revised day ${String(THREE_STAR_WINDOW_START)}-${String(THREE_STAR_WINDOW_END)} window (measured day 9 ± 10%, see file header)`, () => {
    expect(threeStarDay).toBeGreaterThanOrEqual(THREE_STAR_WINDOW_START);
    expect(threeStarDay).toBeLessThanOrEqual(THREE_STAR_WINDOW_END);
  });

  test(`the anchor signs inside the revised day ${String(ANCHOR_SIGN_WINDOW_START)}-${String(ANCHOR_SIGN_WINDOW_END)} window (measured day 20 ± 10%, see file header — this is the true end-to-end eligibility-to-signing lag, not the board's own ${String(BOARD_LAG_DAYS)}-day surfacing lag alone)`, () => {
    expect(anchorSignDay).not.toBeUndefined();
    if (anchorSignDay !== undefined) {
      expect(anchorSignDay).toBeGreaterThanOrEqual(ANCHOR_SIGN_WINDOW_START);
      expect(anchorSignDay).toBeLessThanOrEqual(ANCHOR_SIGN_WINDOW_END);
    }
  });

  test(`sanity: the domain's own board-offer lag constant matches design §5.1/§8.4's stated 3-day figure — the board's own surfacing lag, distinct from the longer measured eligibility-to-signing span above`, () => {
    expect(BALANCE.anchorBoard.offerLagTicks).toBe(BOARD_LAG_DAYS * TICKS_PER_DAY);
  });
});
