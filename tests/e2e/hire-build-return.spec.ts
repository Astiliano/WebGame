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
import { dismissAwayReportIfPresent, findUnderConstructionRoomId, freshBoot, readDebugCashCents, readGameStateDump, readRoomStatus } from './helpers';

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

  // Whole-branch review fix wave, item #6 (closes the verification blind
  // spot that let finding A1 — row.leaseOpen's zero UI dispatch surface —
  // slip past this exact spec: BI3's own e2e case only ever asserted the
  // built room reaches status 'active', never that it has usable rack
  // slots). The active room just built above has ZERO rows (topology.ts:
  // room.build creates a room with no rows at all — row.leaseOpen is the
  // only action that ever adds one), so the player-driven growth loop
  // continues here: select the room, open a row in it, buy an AC1 rack,
  // install it into the new row's slot, and assert the fleet actually grew
  // — the full loop, through real clicks, in a real browser.
  await dismissAwayReportIfPresent(page);
  await page.getByTestId(`room-${buildingRoomId}`).click();
  await page.getByRole('tab', { name: 'Table' }).click();

  // Fix-now follow-on (post-growth-UI review adjudication): row.leaseOpen
  // now charges real capex (BALANCE.rowFitOutCents, $4,000) on success —
  // checked here, not assumed: cash at this point in the flow is ~$27,000
  // (hire technician ~$2k, room build $16k, plus ~5h of accrued opex/
  // revenue since boot), comfortably covering both this $4,000 charge and
  // the AC1 rack purchase ($8,000) still to come below.
  const cashBeforeOpenRow = await readDebugCashCents(page);
  const openRowButton = page.getByTestId(`open-row-${buildingRoomId}`);
  await expect(openRowButton).toBeEnabled();
  await openRowButton.click();

  const ROW_FIT_OUT_CENTS = 400_000; // BALANCE.rowFitOutCents ($4,000) — literal, e2e intentionally never imports @core/* (browser-driven only, per every other reader in this suite)
  const cashAfterOpenRow = await readDebugCashCents(page);
  expect(cashBeforeOpenRow - cashAfterOpenRow).toBe(ROW_FIT_OUT_CENTS);

  // Deterministic id (topology.ts's nextRowId/slotIdsForRow scheme, same
  // derivation RoomTable.test.tsx's own row-leasing tests rely on): the
  // just-built room had 0 rows, so the row Open Row created is its 1st,
  // with 5 slots (BALANCE.rowSlots).
  const newRowId = `${buildingRoomId}-row-1`;
  const newSlotId = `${newRowId}-slot-1`;
  await expect(page.getByTestId(`table-row-${newRowId}`)).toBeVisible();
  await expect(page.getByTestId(`table-slot-${newSlotId}`)).toBeVisible();

  const beforeBuy = (await readGameStateDump(page)) as { assets?: { racks?: Record<string, unknown> } };
  const rackCountBeforeBuy = Object.keys(beforeBuy.assets?.racks ?? {}).length;

  await page.getByTestId('nav-asset-ledger').click();
  const buyAc1Button = page.getByTestId('buy-rack-AC1');
  await expect(buyAc1Button).toBeEnabled();
  await buyAc1Button.click();

  const afterBuy = (await readGameStateDump(page)) as { assets?: { racks?: Record<string, unknown> } };
  const rackCountAfterBuy = Object.keys(afterBuy.assets?.racks ?? {}).length;
  // The fleet grew: a fresh boot's only rack is the free starter AC1 —
  // this is the SECOND rack ever, and it exists only because row.leaseOpen
  // (finding A1) and rack.purchase (the earlier BI3 fix) are both reachable
  // through the real UI, not just the domain/bot-sim layer.
  expect(rackCountAfterBuy).toBe(rackCountBeforeBuy + 1);

  // Back to the room's Table view (AssetLedger's Buy Hardware swapped the
  // center stage away from it). activeRoomId survives (App-level state,
  // untouched by the destination swap) but ScreenRouter's OWN view toggle
  // does not: CenterStage only renders <ScreenRouter/> while destination
  // === 'stage', so navigating to Asset Ledger and back unmounts/remounts
  // it, resetting its local Scene/Table choice back to the 'scene' default
  // — Table must be reselected explicitly, same as the very first
  // selection above.
  await page.getByTestId('center-destination-back').click();
  await page.getByRole('tab', { name: 'Table' }).click();
  await expect(page.getByTestId(`table-slot-${newSlotId}`)).toBeVisible();

  const installButton = page.getByTestId(`install-${newSlotId}`);
  await expect(installButton).toBeEnabled();
  await installButton.click();

  const afterInstallDispatch = (await readGameStateDump(page)) as {
    workforce?: { queue?: { payload?: { kind?: string; slotId?: string } }[] };
  };
  const installJob = (afterInstallDispatch.workforce?.queue ?? []).find(
    (order) => order.payload?.kind === 'install' && order.payload.slotId === newSlotId,
  );
  // The full growth loop closes here: a real install work order now
  // targets the row.leaseOpen-created slot with the rack.purchase-bought
  // rack — reachable end to end through real clicks, not just dispatchable
  // at the reducer/bot-sim level.
  expect(installJob).toBeTruthy();
});
