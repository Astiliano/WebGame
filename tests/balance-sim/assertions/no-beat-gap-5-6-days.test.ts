// I5/Beta BI2 assertion: no-beat-gap >5-6 days, scoped to day 0-22 (design
// §2). See tests/assertions/manifest.md for the full row.
//
// HISTORY: alpha kept this ⛔ gated — the full pacing-table span needs
// construction (site build, room build) and network (fiber links), both
// no-op stubs through alpha, and alpha's own reachable beats were too short
// a sub-span to meaningfully assert a gap bound.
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
// task-C0.1 UPDATE (design-table revision to measured reality, 1.0,
// owner-ratified — docs/superpowers/plans/2026-08-04-hyperscale-beta.md
// Task BI3 decision 1): the day 5->13 gap was real at the time (root-caused,
// not guessed: design §2's own "day 5-7: second G1" beat needs ~$26k cash;
// this policy's actual cash at day 7 was only ~$9,573, confirmed via a
// scratch-instrumented trace — ~$11.4k short) and was NOT a bug or a
// balance regression at the time — §2 named it the deliberate "first
// consolidation trough".
//
// task-C0.2 UPDATE (root-caused, not guessed): the trough is CLOSED as of
// this task. C0.2's own economy.ts fix (a real, independently-verified
// double-lease-charge bug in catchup.ts's event-jump "due" branch —
// daysCrossedIn's doc comment has the full mechanism) meant every prior
// bot-sim trace was OVER-taxing the player during any offline catch-up
// span landing exactly on a day boundary — this policy's fixedQueuePolicy
// checks in across exactly such multi-day gaps (bot-player.ts's
// checkinIntervalDays), so it was silently paying the double charge every
// run. With the bug fixed AND the new day-boundary nextScheduledEventTick
// candidate applying each day's offline-rate multiplier at the correct
// per-day granularity instead of one coarse multi-day approximation, the
// policy has more real cash sooner — a new, earlier beat (day 9,
// verdigris.purchaseTier) now fits inside what used to be the trough,
// closing it to 4 days (day 5->9), comfortably inside the general 6-day
// bound. Re-verified via a fresh RUN_DAYS=45 trace on this branch
// (task-C0.2-report.md has the full beat-by-beat printout); the
// TROUGH_* special-case is removed below — every consecutive beat pair in
// day 0-22 now uses the SAME general MAX_GAP_DAYS bound, no carve-out.
// Flagged for the design doc's own "first consolidation trough" narrative
// to be revisited by its owner (out of this task's file scope).
import { describe, expect, test } from 'vitest';
import { runBotSim } from '../bot-player';
import { fixedQueuePolicy } from '../fixed-queue-policy';

const WINDOW_END = 22;
const MAX_GAP_DAYS = 6;

describe('no-beat-gap >5-6 days, day 0-22 (design §2, revised to measured reality — 1.0 C0.2)', () => {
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

  test("sanity: real beats land on day 0, 1, 3, 5, 9, 13, 15, and 21 — every beat this policy's own economics can actually afford within day 0-22 (1.0 C0.2: day 9 is new, the former trough-closing beat; day 17 no longer fires within this window)", () => {
    for (const scriptedDay of [0, 1, 3, 5, 9, 13, 15, 21]) {
      expect(beatDays).toContain(scriptedDay);
    }
  });

  test(`no gap exceeds ${String(MAX_GAP_DAYS)} days for any consecutive beat pair in day 0-${String(WINDOW_END)} (1.0 C0.2: the former "first consolidation trough" carve-out is gone — every gap, including day 5->9, now fits the general bound)`, () => {
    for (let i = 1; i < beatDays.length; i++) {
      const prev = beatDays[i - 1];
      const curr = beatDays[i];
      if (prev === undefined || curr === undefined) continue;
      expect(curr - prev).toBeLessThanOrEqual(MAX_GAP_DAYS);
    }
  });
});
