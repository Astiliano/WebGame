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
// STILL FAILS both exact windows: 3-star is crossed around day 8 (EARLY of
// the design's day 12-15 window — this policy's fleet grows faster than
// the design's own reference pace in the opening days, so reputation
// accrual — 1 point/active-placement-day, contracts.ts — outpaces the
// design's narrated curve) and the anchor signs around day 22, well past a
// 3-day lag from either the day-8 crossing or the design's own day 12-15
// window. Root cause differs from (but compounds with) saturation-day-
// bound.test.ts's: `updateAnchorOfferForSite`'s eligibility ALSO requires
// the 2 dedicated racks to exist BEFORE the lag timer starts — this
// policy's staged reservation (see greedy-roi-policy.ts's own
// anchorReserveRackIds comment) doesn't complete its 2nd reserved rack
// until the fleet has grown to 5+ racks on its own, which happens around
// day 17-20 in the current trace — so the 3-day lag effectively starts
// then, not at the day-8 rep crossing. Tightening the reservation earlier
// was tried (this file's sibling saturation-day-bound.test.ts's header
// documents the empirical failure: reserving both racks as soon as they
// exist starves an early fleet of most of its revenue for two weeks-plus).
// Kept `test.fails` for the exact windows; the mechanism itself (a real
// anchor genuinely gets signed, unwrapped) is asserted for real.
import { describe, expect, test } from 'vitest';
import { BALANCE } from '@core/balance';
import { TICKS_PER_DAY } from '@core/sim-time';
import { runBotSim } from '../bot-player';
import { greedyRoiPolicy } from '../greedy-roi-policy';

const THREE_STAR_WINDOW_START = 12;
const THREE_STAR_WINDOW_END = 15;
const SIGN_LAG_DAYS = 3;
const RUN_DAYS = 30;

describe('anchor-beat window (design §2/§5.1/§8.4)', () => {
  const { trace } = runBotSim({ policy: greedyRoiPolicy, days: RUN_DAYS });
  const threeStarDay = trace.find((entry) => entry.repStars >= 3)?.day;
  const anchorSignDay = trace.find((entry) => entry.events.includes('anchor.sign'))?.day;

  test('the anchor is genuinely SIGNED within the run — a real anchor.sign action, dispatched by the policy itself once the board surfaces a real offer (structurally impossible in alpha: the board never generated one)', () => {
    expect(anchorSignDay).not.toBeUndefined();
  });

  test('sanity: 3-star reputation is genuinely crossed (deterministic accrual, §3.7: 1 point/active-clean-placement-day, 55-point threshold) — the precondition every anchor-eligibility check below depends on', () => {
    expect(threeStarDay).not.toBeUndefined();
  });

  test.fails(`3-star rep is crossed inside the design's day ${String(THREE_STAR_WINDOW_START)}-${String(THREE_STAR_WINDOW_END)} window — FAILS today: crossed around day 8, EARLIER than targeted (this policy's opening-days pace outruns the design's own reference curve — see file header)`, () => {
    expect(threeStarDay).toBeGreaterThanOrEqual(THREE_STAR_WINDOW_START);
    expect(threeStarDay).toBeLessThanOrEqual(THREE_STAR_WINDOW_END);
  });

  test.fails(`the anchor signs within a ${String(SIGN_LAG_DAYS)}-day board lag of crossing 3-star — FAILS today: signs around day 22, ~14 days after the day-8 crossing (see file header's root-cause account: the 2-dedicated-rack precondition isn't met until the fleet's staged reservation completes, well after 3-star itself is crossed)`, () => {
    expect(anchorSignDay).not.toBeUndefined();
    expect(threeStarDay).not.toBeUndefined();
    if (anchorSignDay !== undefined && threeStarDay !== undefined) {
      expect(anchorSignDay - threeStarDay).toBeLessThanOrEqual(SIGN_LAG_DAYS);
    }
  });

  test('sanity: the domain\'s own board-offer lag constant matches design §5.1/§8.4\'s stated 3-day figure — the window target itself, not the observed timing, is what design intends', () => {
    expect(BALANCE.anchorBoard.offerLagTicks).toBe(SIGN_LAG_DAYS * TICKS_PER_DAY);
  });
});
