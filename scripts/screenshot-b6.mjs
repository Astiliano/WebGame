// Throwaway screenshot script (task-B6.0, Step 3): captures the running
// production preview at three widths for orchestrator visual review. Not
// part of the app/test suite — deleted-or-ignored after use is fine, but
// left in place for reproducibility.
import { chromium } from 'playwright';

const URL = 'http://localhost:4174/WebGame/';
const OUT_DIR = '.superpowers/sdd';
const WIDTHS = [1440, 1024, 768];

const browser = await chromium.launch({ channel: 'chrome' });
for (const width of WIDTHS) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await page.goto(URL, { waitUntil: 'networkidle' });
  // The app boots into a real game state (new-game or loaded save) — wait
  // for the shell to mount before shooting.
  await page.waitForSelector('.vg-app', { timeout: 15000 });
  await page.waitForTimeout(500); // let fonts/layout settle
  const path = `${OUT_DIR}/task-B6.0-screenshot-${width}.png`;
  await page.screenshot({ path, fullPage: true });
  console.log(`Saved ${path}`);
  await page.close();
}
await browser.close();
