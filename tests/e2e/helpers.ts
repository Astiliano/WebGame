// Shared e2e helpers (task-I4-brief.md). Kept deliberately small: both
// specs need the same "start genuinely fresh" and "read live cash without
// relying on the whole-dollar-rounded StatsBar text" primitives.
import { expect, type Page } from '@playwright/test';

// Navigates with ?debug=1 (mounts DebugPanel — both specs read its
// GameState JSON dump) and explicitly clears localStorage before
// reloading, so the resulting boot is guaranteed fresh regardless of
// whatever Playwright's own per-test context isolation already provides
// (belt-and-suspenders — the brief calls out "cleared localStorage"
// explicitly as a precondition, not just an assumption).
export async function freshBoot(page: Page): Promise<void> {
  // Relative (no leading slash) — task-I6-brief.md: baseURL now includes
  // the /WebGame/ path (GitHub Pages project-site base). A leading-slash
  // URL resolves against the ORIGIN, discarding baseURL's own path
  // entirely (WHATWG URL / Playwright's own documented gotcha) — it would
  // silently 404 against http://host/ instead of http://host/WebGame/.
  await page.goto('./?debug=1');
  await page.evaluate(() => {
    localStorage.clear();
  });
  await page.reload();
  await expect(page.getByLabel('Site navigation')).toBeVisible();
}

// Reads live `economy.cashCents` off DebugPanel's collapsed GameState JSON
// dump (`.textContent()` returns hidden/collapsed content in a real
// browser regardless of the <details> element's open state — no need to
// expand it first). Deliberately NOT the StatsBar cash chip's rendered
// text: StatsBar formats cash with `maximumFractionDigits: 0` (whole
// dollars only), and the starter contract's revenue rate is ~1 cent/tick
// — a whole-dollar change would take well over a minute of real accrual
// to become visible there, making it useless for a "within ~10 sim
// seconds" assertion. This reads the same data at full precision instead,
// per the brief's own "use ?debug=1 ... if text-polling is brittle"
// guidance.
export async function readDebugCashCents(page: Page): Promise<number> {
  const dumpText = await page.locator('[data-testid="gamestate-dump"] pre').textContent();
  if (dumpText === null) throw new Error('gamestate-dump pre element not found or empty');
  const parsed: unknown = JSON.parse(dumpText);
  const cashCents = (parsed as { economy?: { cashCents?: unknown } }).economy?.cashCents;
  if (typeof cashCents !== 'number') throw new Error('gamestate-dump JSON did not contain a numeric economy.cashCents');
  return cashCents;
}

// Accepts the (exactly one, on a fresh boot) starter board offer via
// ContractBoard's Accept button, then Assigns it via the Assign button —
// the accessible, click-based control-floor path (as opposed to canvas
// drag-and-drop in Scene view). The Assign button's paired <select>
// defaults to the first online rack (ContractBoard.tsx:
// `data.onlineRackIds[0]`), which on a fresh boot is the one free starter
// AC1 rack — nothing else to pick, so Assign can be clicked directly with
// no prior <select> interaction needed.
export async function acceptAndAssignStarterOffer(page: Page): Promise<void> {
  await expect(page.locator('[data-testid^="offer-row-"]')).toBeVisible();
  await page.locator('button[data-testid^="accept-"]').first().click();
  await page.locator('button[data-testid^="assign-"]').first().click();
}

// Shared by the debug-dump readers below — DebugPanel's collapsed GameState
// JSON dump (`.textContent()` returns hidden/collapsed content in a real
// browser regardless of the <details> element's open state, per
// readDebugCashCents' own comment above).
async function readGameStateDumpText(page: Page): Promise<string> {
  const dumpText = await page.locator('[data-testid="gamestate-dump"] pre').textContent();
  if (dumpText === null) throw new Error('gamestate-dump pre element not found or empty');
  return dumpText;
}

// Loosely-typed full-state dump reader (growth-loop assertions, whole-
// branch review fix wave item #6): the two existing readers above each
// narrow to one specific field; this one hands back the parsed JSON as
// `unknown` for callers that need to count entities across a couple of
// domains (topology.rows/slots, assets.racks, workforce.queue) without a
// new single-purpose reader per field.
export async function readGameStateDump(page: Page): Promise<unknown> {
  return JSON.parse(await readGameStateDumpText(page)) as unknown;
}

// Closes the AwayReportModal if the current flow's own catch-up (e.g. the
// lastSeen-backdate trick) produced one — it renders as a real fixed-
// position overlay (App.css's `position: fixed`) that would otherwise
// intercept clicks on whatever's underneath it. A no-op when no report is
// showing (nothing else in this suite's flows ever leaves one open
// unexpectedly, so this is a defensive continuation helper, not a
// meaningful branch of its own).
export async function dismissAwayReportIfPresent(page: Page): Promise<void> {
  const closeButton = page.getByTestId('away-report-close');
  if (await closeButton.isVisible()) {
    await closeButton.click();
    await expect(closeButton).toBeHidden();
  }
}

// Finds the room this flow just started building. RoomAcquisitionDialog's
// own confirm() derives the new room's id internally (a before/after diff
// of selectRoomsForSite, task-B6.2-brief.md) but never surfaces it to the
// caller — reading the debug dump for the (on this flow, single) room
// with status 'underConstruction' is the only way to learn it from
// outside the dialog. Must be called right after the crew-assignment
// step's Assign Crew click, before anything else creates a second
// underConstruction room (nothing in this flow does, but the ambiguity
// check below is a real assertion, not defensive noise).
export async function findUnderConstructionRoomId(page: Page): Promise<string> {
  const parsed: unknown = JSON.parse(await readGameStateDumpText(page));
  const rooms = (parsed as { topology?: { rooms?: Record<string, { id?: unknown; status?: unknown }> } }).topology?.rooms ?? {};
  const underConstruction = Object.values(rooms).filter((room) => room.status === 'underConstruction');
  if (underConstruction.length !== 1) {
    throw new Error(`expected exactly one underConstruction room, found ${String(underConstruction.length)}`);
  }
  const [room] = underConstruction;
  if (typeof room?.id !== 'string') throw new Error('underConstruction room in gamestate-dump JSON had no string id');
  return room.id;
}

// Reads a room's live `status` field off the debug dump — RoomTable's own
// "under construction" row disappears entirely once status flips to
// 'active' (RoomTable.tsx's selectRoomBuildProgress returns null), so
// there's no single piece of rendered UI text that reads correctly in
// both the underConstruction and active states; the debug dump is the
// one place both are readable the same way (same pattern as
// readDebugCashCents' own "read live state, not rendered text" reasoning).
export async function readRoomStatus(page: Page, roomId: string): Promise<string> {
  const parsed: unknown = JSON.parse(await readGameStateDumpText(page));
  const room = (parsed as { topology?: { rooms?: Record<string, { status?: unknown }> } }).topology?.rooms?.[roomId];
  if (room === undefined || typeof room.status !== 'string') {
    throw new Error(`gamestate-dump JSON did not contain a room with id ${roomId}`);
  }
  return room.status;
}
