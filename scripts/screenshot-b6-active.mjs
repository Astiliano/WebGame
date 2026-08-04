// Throwaway screenshot script (task-B6.0 fix round 1): attempts to reach a
// state where NowPanel/AssetLedger have actionable items so the reviewer
// can see the newly-styled Snooze/Acknowledge buttons in context, using
// the same clock-mock + reload catch-up pattern as
// tests/e2e/save-reload-catchup.spec.ts (a 3-day/72h jump — the exact
// window the perf gate already guarantees completes fast). Falls back to
// a plain fresh-game screenshot if nothing actionable materializes (the
// coordinator's explicit "fresh-game is fine" escape hatch) — either way
// this always writes the PNG.
import { chromium } from 'playwright';

const BASE_URL = 'http://localhost:4174/WebGame/';
const OUT_PATH = '.superpowers/sdd/task-B6.0-screenshot-1440.png';
const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

const browser = await chromium.launch({ channel: 'chrome' });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });

let page = await context.newPage();
await page.goto(`${BASE_URL}?debug=1`, { waitUntil: 'networkidle' });
// `localStorage` resolves in the page context, not this Node script.
/* global localStorage */
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await page.waitForSelector('.vg-app', { timeout: 15000 });

// Accept + assign the starter offer so the fleet has real economic
// activity for the catch-up to act on (same as acceptAndAssignStarterOffer
// in tests/e2e/helpers.ts, inlined here since this script doesn't import
// the @playwright/test fixture-bound helpers).
try {
  await page.waitForSelector('[data-testid^="offer-row-"]', { timeout: 5000 });
  await page.locator('button[data-testid^="accept-"]').first().click();
  await page.locator('button[data-testid^="assign-"]').first().click();
} catch {
  console.log('No starter offer to accept — continuing anyway.');
}

await page.close();

// Fresh page, clock installed 3 days ahead BEFORE navigation (Playwright's
// documented pattern) — the reload's catch-up scheduler fast-forwards the
// sim across the gap in well under a second (72h catch-up <2s, global
// constraints), not a real 3-day wait.
page = await context.newPage();
await page.clock.install({ time: Date.now() + THREE_DAYS_MS });
await page.goto(BASE_URL, { waitUntil: 'networkidle' }); // no ?debug=1 — keep DebugPanel's JSON dump out of the screenshot
await page.waitForSelector('.vg-app', { timeout: 15000 });

// Dismiss the away-report modal if it appeared (it should, after a 3-day gap).
const closeButton = page.locator('[data-testid="away-report-close"]');
if (await closeButton.isVisible({ timeout: 5000 }).catch(() => false)) {
  await closeButton.click();
}

await page.waitForTimeout(500);

const blockedJobCount = await page.locator('[data-testid^="blocked-job-"]').count();
const envelopeCount = await page.locator('[data-testid^="envelope-prompt-"]').count();
const expiringCount = await page.locator('[data-testid^="expiring-offer-"]').count();
const incidentCount = await page.locator('[data-testid^="incident-"]').count();
console.log(`NowPanel state: blockedJobs=${blockedJobCount} envelopes=${envelopeCount} expiring=${expiringCount} incidents=${incidentCount}`);

// Viewport-only (not fullPage): 3 days of un-accepted board offers pile up
// (30+ rows) — a fullPage capture would be a very long, low-signal image.
// The viewport crop keeps StatsBar/AlertFeed/NowPanel (with the now-styled
// Snooze buttons) plus the top of the board in one reviewable frame.
await page.screenshot({ path: OUT_PATH, fullPage: false });
console.log(`Saved ${OUT_PATH}`);

await browser.close();
