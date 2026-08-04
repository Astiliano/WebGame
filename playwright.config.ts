import { defineConfig, devices } from '@playwright/test'

// e2e suite (task-I4-brief.md; arch §7 gate 7 / §4 Level 3: "runs against
// the built artifact, blocks pre-deploy" — NOT the dev server). webServer
// always runs a fresh `npm run build` before `vite preview`, so a stale
// `dist/` can never mask (or fake-pass) a regression the e2e suite exists
// to catch. Finished out from F8's config-only stub (browsers installed,
// specs added, this task).
const PORT = 4173 // vite preview's own default — pinned explicitly (--strictPort) so baseURL is never ambiguous
// task-I6-brief.md: vite.config.ts now sets base '/WebGame/' (the GitHub
// Pages project-site path) unconditionally, so `vite preview` serves the
// built app there too, not at the origin root — baseURL must match.
const BASE_URL = `http://localhost:${String(PORT)}/WebGame/`

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // Per-test timeout (distinct from webServer.timeout below, which is
  // startup time) — specs mix real elapsed-time waits (spec 1's revenue
  // poll) and multi-page flows (spec 2's reload), comfortably inside 60s
  // but above Playwright's 30s default.
  timeout: 60_000,
  retries: 1,
  reporter: 'html',
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
  },
  webServer: {
    command: `npm run build && npm run preview -- --port ${String(PORT)} --strictPort`,
    url: BASE_URL,
    timeout: 120_000,
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    {
      name: 'chromium',
      // PW_CHANNEL=chrome runs against the installed Chrome instead of the
      // bundled chromium_headless_shell — needed on this dev machine, where
      // the shell binary crashes on Playwright's pipe CDP transport
      // (exit 0xC000041D at launch; TCP DevTools works, so it's a
      // transport/handle-inheritance quirk, not an app issue). CI keeps the
      // default bundled chromium.
      use: { ...devices['Desktop Chrome'], channel: process.env.PW_CHANNEL ?? undefined },
    },
  ],
})
