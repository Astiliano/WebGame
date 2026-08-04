// e2e Spec 2 (task-I4-brief.md; arch §4 Level 3 / §7 gate 7): boot -> play
// a few real seconds -> capture cash -> reload with the clock mocked +2h
// -> the away report modal shows with duration text and cash grew (the
// catch-up amount) -> dismiss -> the sim keeps running afterward (cash
// keeps rising).
//
// Clock-mocking approach: rather than advancing page.clock on the SAME
// live page before reloading, this closes that page (a real page close
// fires 'pagehide' using the REAL, unmocked clock — main.tsx's own
// pagehide handler stamps an accurate "last seen" timestamp) and opens a
// FRESH page in the same context (same origin -> shares localStorage),
// installing ITS clock +2h ahead BEFORE that page's first navigation —
// exactly the pattern Playwright's own docs recommend ("install the
// clock before navigating the page"). Mocking the clock forward on the
// still-live original page instead would have let ITS pagehide handler
// (which also reads Date.now() to stamp "last seen") re-stamp the
// timestamp using the ALREADY-advanced fake time right as it unloads for
// the reload — erasing the very gap this test means to simulate. Confirmed
// this by reading main.tsx's pagehide handler before writing the test,
// not by hitting the flake and guessing.
import { test, expect } from '@playwright/test';
import { acceptAndAssignStarterOffer, freshBoot, readDebugCashCents } from './helpers';

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

test('save/reload/catch-up: a mocked +2h gap shows the away report and grows cash; the sim continues after dismissal', async ({
  page,
  context,
}) => {
  await freshBoot(page);
  // A revenue-producing placement must exist, or a 2h catch-up produces
  // ~$0 net change and "cash grew" is untestable.
  await acceptAndAssignStarterOffer(page);

  // Let a few real seconds of live sim play out. This is a genuine sleep
  // on the actual thing under test (real elapsed wall-clock time driving
  // the fixed-timestep loop) — not a wait-for-condition substitute, so a
  // plain timeout is the right primitive here, not expect.poll/toPass.
  await page.waitForTimeout(5_000);

  const preReloadCashCents = await readDebugCashCents(page);

  await page.close();

  const twoHoursLaterMs = Date.now() + TWO_HOURS_MS;
  const page2 = await context.newPage();
  await page2.clock.install({ time: twoHoursLaterMs });
  // Relative (no leading slash) — see helpers.ts's freshBoot for why: a
  // leading-slash URL would discard baseURL's /WebGame/ path segment.
  await page2.goto('./?debug=1');

  // Away report modal visible with duration text — real catch-up ran.
  // AwayReportModal's formatDurationTicks renders "Nd HHh"; a ~2h gap
  // (with a few seconds of unavoidable test-harness slop on top, never
  // enough to round up to a 3rd hour) formats as exactly "0d 2h".
  await expect(page2.getByTestId('severity-headline')).toBeVisible();
  await expect(page2.getByTestId('away-duration')).toBeVisible();
  await expect(page2.getByTestId('away-duration')).toHaveText('0d 2h');

  const postReloadCashCents = await readDebugCashCents(page2);
  expect(postReloadCashCents).toBeGreaterThan(preReloadCashCents);

  await page2.getByTestId('away-report-close').click();
  await expect(page2.getByTestId('severity-headline')).toBeHidden();

  // Sim continues after dismissal — cash keeps rising (the clock keeps
  // flowing normally post-install(), per Playwright's own docs: "Date.now
  // will progress as the timers fire").
  await expect
    .poll(async () => readDebugCashCents(page2), {
      message: 'expected economy.cashCents to keep rising after the away report is dismissed',
      timeout: 15_000,
      intervals: [250, 500, 1_000],
    })
    .toBeGreaterThan(postReloadCashCents);
});

test('same-tab visibilitychange (no reload): a mocked 2h-ago lastSeen shows the away report on return to visible', async ({
  page,
}) => {
  await freshBoot(page);

  // Same-tab path (task-B0.1-brief.md, closing an ALPHA-FOLLOWUPS
  // §Testing item): the spec above proves the RELOAD path (page.close() +
  // a fresh page.clock-mocked navigation) shows the away report; this
  // proves the OTHER path through the same catch-up wiring (main.tsx's
  // handleVisibilityChange) — an already-open tab returning from the
  // background, with no reload at all. jsdom-level proof already exists
  // (src/ui/boot.test.tsx's own visibilitychange tests); this is the
  // real-browser confirmation.
  //
  // Can't page.clock.install() here (that's for mocking time BEFORE a
  // navigation, per the spec above's own comment) since this test
  // deliberately does no navigation. Instead, back-date the
  // 'hyperscale.lastSeen' marker directly — handleVisibilityChange reads
  // it back via core/save.ts's readLastSeenMs() and diffs against the
  // real Date.now() on the 'visible' transition, so back-dating the
  // marker has the same effect as if 2h of real backgrounding had
  // actually elapsed.
  //
  // Order matters: 'hidden' must be dispatched (and stamp its own
  // current-time lastSeen) BEFORE the back-date write, not after —
  // handleVisibilityChange's hidden branch unconditionally calls
  // recordLastSeen(now) (src/main.tsx), which would silently overwrite a
  // back-date written beforehand. All three steps run inside one
  // page.evaluate so there's no gap for another handler to intervene.
  await page.evaluate((twoHoursMs) => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));

    localStorage.setItem('hyperscale.lastSeen', String(Date.now() - twoHoursMs));

    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, TWO_HOURS_MS);

  await expect(page.getByTestId('severity-headline')).toBeVisible();
  await expect(page.getByTestId('away-duration')).toBeVisible();
  await expect(page.getByTestId('away-duration')).toHaveText('0d 2h');
});
