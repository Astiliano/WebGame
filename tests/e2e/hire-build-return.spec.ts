// e2e Spec 3 (task-BI3-brief.md; design §2's flagship offline-construction
// beat): fresh boot -> hire a technician (StaffPanel) -> open the
// room-acquisition dialog (SitePanel's "Add Room") -> start a Build with a
// 2-person crew (the hired technician + the founder, both idle at this
// point — workforce.ts's canClaim allows both onto a 'construction' job) ->
// rewind the 'hyperscale.lastSeen' marker 5h -> reload -> the away report
// shows a ~5h gap -> the room that was underConstruction is now 'active'.
//
// Feasibility, verified against core/balance.ts and core/domains/
// construction.ts's computeRequiredEffectiveTicks (not assumed): 1 tick = 1
// sim second (sim-time.ts). roomBuildBaselineTicks = 14_400 (4h) ÷
// (2 ^ crewScalingExponent[0.6] ≈ 1.516) ≈ 9_500 ticks (~2.64h) of required
// crew-effective time — comfortably under the 5h rewind, and the whole gap
// sits inside sim-time.ts's 24h full-rate (1.0x) offline-catchup window, so
// no offline-rate falloff eats into the margin either.
//
// The "5h rewind" itself, i.e. the v1.html localStorage-parking trick:
// main.tsx's pagehide handler unconditionally re-stamps 'hyperscale.lastSeen'
// to the REAL current time on every navigation away from index.html (same
// mechanism documented in save-reload-catchup.spec.ts's header comment) —
// so backdating the marker and then reloading index.html directly would
// just have that same reload's own pagehide overwrite the backdate right
// back to "now" before it ever took effect. Landing on `/v1.html` first
// sidesteps this: it's the preserved legacy v1 page (KICKOFF-V2.md: "index.html
// -> v1 (legacy); preserve as /v1.html"), same origin (shares localStorage)
// but carries none of main.tsx's wiring (confirmed: zero `localStorage`
// references in public/v1.html) — so once parked there, the marker can be
// backdated with nothing left to re-stamp it before the next real
// navigation, to index.html, boots fresh and reads the backdated value.
import { test, expect } from '@playwright/test';
import { findUnderConstructionRoomId, freshBoot, readRoomStatus } from './helpers';

const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;

test('hire a technician, start a 2-crew room build, rewind lastSeen 5h, reload: away report shows and the room is active', async ({
  page,
}) => {
  await freshBoot(page);

  // Hire a technician (StaffPanel, task-B6.1-brief.md: live from game
  // start in Beta — the "Staff" tab is visible immediately, no prior
  // unlock needed). RightRail defaults to the Contracts tab, so Staff
  // must be selected first.
  await page.getByRole('tab', { name: 'Staff' }).click();
  await expect(page.getByTestId('staff-panel')).toBeVisible();
  await page.getByTestId('hire-technician').click();
  await expect(page.getByTestId('staff-row-staff-founder')).toBeVisible(); // roster sanity: founder present alongside the new hire

  // Open the room-acquisition dialog via SitePanel's single "Add Room"
  // button (fresh boot has exactly one site, so `^=` needs no exact id).
  await page.locator('[data-testid^="add-room-"]').click();
  await expect(page.getByRole('dialog', { name: 'Acquire a room' })).toBeVisible();

  // Select Build, confirm (dispatches room.build -> a real 'underConstruction'
  // room), which flips the dialog to the crew-assignment step.
  await page.getByTestId('acquire-option-build').click();
  await page.getByTestId('acquire-confirm').click();
  await expect(page.getByRole('dialog', { name: 'Assign construction crew' })).toBeVisible();

  // 2-crew (the dialog's own default, task-B6.2-brief.md's recorded design
  // decision) — selected explicitly rather than relied upon, so this test
  // keeps passing if that default ever changes.
  await page.getByTestId('crew-count-2').click();
  await page.getByTestId('crew-assign-confirm').click();
  await expect(page.getByRole('dialog')).toBeHidden(); // dialog closes on Assign Crew (onClose())

  const buildingRoomId = await findUnderConstructionRoomId(page);
  expect(await readRoomStatus(page, buildingRoomId)).toBe('underConstruction');

  // The v1.html localStorage-parking trick (see header comment): park on
  // the legacy static page — its own navigation-away from index.html
  // already fires main.tsx's pagehide handler once, with the real,
  // unmocked clock, saving the just-built state and stamping an accurate
  // "now" lastSeen — then back-date that marker while parked somewhere
  // with no handler left to re-stamp it.
  await page.goto('./v1.html');
  await page.evaluate((fiveHoursMs) => {
    const current = Number(localStorage.getItem('hyperscale.lastSeen'));
    if (!Number.isFinite(current)) throw new Error('hyperscale.lastSeen was not a valid timestamp while parked on v1.html');
    localStorage.setItem('hyperscale.lastSeen', String(current - fiveHoursMs));
  }, FIVE_HOURS_MS);

  // Fresh boot reads the back-dated marker against the real, still-unmocked
  // Date.now() — a genuine ~5h catch-up runs, no clock mocking anywhere in
  // this test.
  await page.goto('./?debug=1');

  await expect(page.getByTestId('severity-headline')).toBeVisible();
  await expect(page.getByTestId('away-duration')).toBeVisible();
  await expect(page.getByTestId('away-duration')).toHaveText('0d 5h');

  expect(await readRoomStatus(page, buildingRoomId)).toBe('active');
});
