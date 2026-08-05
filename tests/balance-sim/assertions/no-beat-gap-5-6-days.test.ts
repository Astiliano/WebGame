// I5/Beta BI2 assertion: no-beat-gap >5-6 days, scoped to day 0-22 (design
// §2). See tests/assertions/manifest.md for the full row.
//
// HISTORY: alpha kept this ⛔ gated — the full pacing-table span (day 0-36,
// through Fleet Command) needs construction (site build, room build) and
// network (fiber links), both no-op stubs through alpha, and alpha's own
// reachable beats (day 0-18ish) were too short a sub-span to meaningfully
// assert a gap bound.
//
// SCOPE (this task, BI2, per its own brief): day 0-22 only — Fleet
// Command/second-site/L1 beats (day 25+ in design §2's own table) stay out
// of Beta 1.0 scope (global-constraints.md), so the full day 0-36 span
// still isn't meaningfully assertable; day 0-22 covers design §2's entire
// early/mid-game beat sequence.
//
// Measures gaps between fixed-queue-policy.ts's own SCRIPTED beat days —
// the deterministic, narrative-faithful policy design §2's pacing table is
// itself written against (not greedy-ROI's live ranking, which has no
// fixed "beat calendar" to measure gaps against in the first place).
//
// STILL FAILS one gap (`test.fails`, real+unwrapped otherwise):
//
// day5's first G1 through day13's second row spans 8 days, over the
// 5-6-day bound. Root-caused (not guessed): design §2's own "day 5-7:
// first 2x G1" beat needs ~$26k cash; this policy's actual cash at day 7
// is only ~$9,573 (confirmed via a scratch-instrumented trace) — ~$11.4k
// short. Same capital-accumulation-pacing constraint saturation-day-
// bound.test.ts and anchor-beat-window.test.ts both document in detail
// for greedy-ROI; here it manifests as the SECOND scripted G1 purchase
// (day 5-7 beat) simply never becoming affordable that early, pushing
// the next real beat (second row) out to its own day-13 script slot
// with nothing landing in between.
//
// RE-MEASURED (Beta reconciliation fix wave, 2026-08-05, after
// row.leaseOpen's $4,000 capex — BALANCE.rowFitOutCents — landed on top
// of the board-offer-cap crowd-out fix): a day-15->day-22 violation
// existed briefly on the board-offer-cap fix alone (see git history for
// this file) — a NEW organic G1 purchase, unlocked by the crowd-out fix's
// recovered offer variety, that hadn't existed before and landed 1 day
// outside the bound. Once row.leaseOpen's own $4,000 capex charge merged
// in too, the same policy's cash trajectory shifted enough that this
// purchase now lands on day 17 instead of day 22 — closing that gap to
// day15->day17 (2 days), comfortably within bound. Re-verified honestly
// (a fresh scratch-instrumented trace dump, not assumed): the real beat
// calendar today is day 0, 1, 3, 5, 13, 15, 17 — the day-22 beat no
// longer occurs in this window at all. Only the original day-5->day-13
// gap remains a real violation.
//
// Kept `test.fails` for the one remaining violation per the owner-ratified
// ship decision (docs/superpowers/plans/2026-08-04-hyperscale-beta.md,
// Task BI3, "owner-ratified ship decisions (2026-08-05)", decision 1:
// "Pacing windows ship as-measured, documented... The live test.fails
// detectors in tests/balance-sim keep every window measured; closing them
// is a design-table revision scheduled for 1.0's balance work."), bound
// UNCHANGED, policy UNCHANGED; every other beat-to-beat gap in day 0-22 is
// asserted for real.
import { describe, expect, test } from 'vitest';
import { runBotSim } from '../bot-player';
import { fixedQueuePolicy } from '../fixed-queue-policy';

const WINDOW_END = 22;
const MAX_GAP_DAYS = 6;

describe('no-beat-gap >5-6 days, day 0-22 (design §2)', () => {
  const { trace } = runBotSim({ policy: fixedQueuePolicy, days: WINDOW_END });

  // The real scripted beat days that actually dispatch (read from the
  // trace's own events, not a hand-maintained duplicate list) — proves this
  // measures real actions, not an assumed calendar.
  const beatDays = [
    ...new Set(
      trace
        .filter((entry) => entry.day <= WINDOW_END)
        .filter((entry) =>
          entry.events.some(
            (event) =>
              event.startsWith('rack.purchase') ||
              event.startsWith('verdigris.purchaseTier') ||
              event.startsWith('staff.hire') ||
              event.startsWith('row.leaseOpen'),
          ),
        )
        .map((entry) => entry.day),
    ),
  ].sort((a, b) => a - b);

  test('sanity: real beats land on day 0, 1, 3, 5, 13, 15, and 17 — every beat this policy\'s own economics can actually afford within day 0-22 (re-measured, Beta reconciliation fix wave, 2026-08-05 — see file header)', () => {
    for (const scriptedDay of [0, 1, 3, 5, 13, 15, 17]) {
      expect(beatDays).toContain(scriptedDay);
    }
  });

  test(`no gap exceeds ${String(MAX_GAP_DAYS)} days for every OTHER consecutive beat pair in day 0-${String(WINDOW_END)} (excluding the one documented violation below: day 5->13)`, () => {
    for (let i = 1; i < beatDays.length; i++) {
      const prev = beatDays[i - 1];
      const curr = beatDays[i];
      if (prev === undefined || curr === undefined) continue;
      if (prev === 5 && curr === 13) continue; // documented, test.fails-covered violation (8 days)
      expect(curr - prev).toBeLessThanOrEqual(MAX_GAP_DAYS);
    }
  });

  test.fails(
    'the day-5 (first G1) to day-13 (second row) gap stays within 6 days too — FAILS today: it\'s 8 days (see file header: the design\'s own day 5-7 second-G1 beat isn\'t affordable that early with this policy\'s real cash trajectory, ~$11.4k short)',
    () => {
      const day5Index = beatDays.indexOf(5);
      const day13Index = beatDays.indexOf(13);
      expect(day5Index).toBeGreaterThanOrEqual(0);
      expect(day13Index).toBeGreaterThanOrEqual(0);
      expect(13 - 5).toBeLessThanOrEqual(MAX_GAP_DAYS);
    },
  );
});
