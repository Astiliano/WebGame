import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import preact from '@preact/preset-vite'

export default defineConfig({
  plugins: [preact()],
  resolve: {
    alias: {
      '@core': fileURLToPath(new URL('./src/core', import.meta.url)),
      '@ui': fileURLToPath(new URL('./src/ui', import.meta.url)),
      '@scene': fileURLToPath(new URL('./src/scene', import.meta.url)),
      '@charts': fileURLToPath(new URL('./src/charts', import.meta.url)),
      '@audio': fileURLToPath(new URL('./src/audio', import.meta.url)),
    },
  },
  test: {
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      thresholds: {
        'src/core/**': { lines: 90 },
      },
    },
    typecheck: {
      enabled: true,
      include: ['**/*.test-d.ts'],
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'ui',
          // 'src/charts/**' added by task-T6.7-brief.md: uPlot chart
          // wrappers mount into a real DOM element (a ref'd <div>) same as
          // any other Preact component, so their tests need jsdom too —
          // uPlot itself is mocked per-test-file (vi.mock('uplot', ...)),
          // never actually invoked against jsdom's absent canvas support.
          // 'src/audio/**' added by task-T6.8-brief.md: sfx.ts's arming
          // mechanism listens for real `document` pointerdown/keydown
          // gesture events — needs jsdom's `document` global, same as any
          // other DOM-touching test; AudioContext itself is mocked
          // per-test-file (vi.stubGlobal('AudioContext', ...)).
          include: ['src/ui/**/*.test.{ts,tsx}', 'src/charts/**/*.test.{ts,tsx}', 'src/audio/**/*.test.{ts,tsx}'],
          environment: 'jsdom',
          setupFiles: ['./src/ui/test-setup.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'node',
          // 'tests/**' added by task-T5.2-brief.md for tests/integration/
          // (perf tests, dedicated-file convention per that brief) — makes
          // it runnable by the same `npm test`/`npm run test:coverage` as
          // everything else. 'tests/balance-sim/**' explicitly excluded
          // here (task-I6-brief.md) and given its own 'balance-sim' project
          // below instead of just being globbed in: arch §7 gate 8 is
          // deliberately path-filtered (PRs touching core/domains/**|
          // balance.ts only) + nightly, NOT every push/PR — the bot-sim
          // traces take 30-90s+ per file (some individual assertions alone
          // exceed vitest's default 30s test timeout), which the default
          // `npm run test:coverage` run (gate 3, unconditional on every
          // push/PR, and everyday local `npm test`) must never silently
          // absorb, or gate 8's whole "not every PR" design is defeated.
          // A CLI `--exclude` flag was tried first and rejected: it's
          // additive on top of config and, worse, proved unreliable across
          // shells here (unquoted glob got shell-expanded into extra
          // positional include args by one shell, and even quoted didn't
          // reproduce consistently) — a real, separately-named project
          // selected by exact-string `--project` is unambiguous and has no
          // glob-quoting failure mode.
          include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.{ts,tsx}'],
          exclude: ['src/ui/**', 'src/charts/**', 'src/audio/**', 'tests/balance-sim/**'],
          environment: 'node',
        },
      },
      {
        extends: true,
        test: {
          // Selected by name, never by the default project sweep — see the
          // 'node' project's own comment above for why this is separate.
          // package.json's test:balance-sim script runs
          // `vitest run --project=balance-sim`; test/test:watch/
          // test:coverage select `--project=ui --project=node` explicitly,
          // so this project is never picked up by a bare `vitest run`.
          name: 'balance-sim',
          include: ['tests/balance-sim/**/*.test.{ts,tsx}'],
          environment: 'node',
        },
      },
    ],
  },
})
