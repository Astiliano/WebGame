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
          include: ['src/ui/**/*.test.{ts,tsx}'],
          environment: 'jsdom',
          setupFiles: ['./src/ui/test-setup.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'node',
          // 'tests/**' added by task-T5.2-brief.md for tests/integration/
          // (perf tests, dedicated-file convention per that brief) — CI
          // wiring for this specific file is I7's job; this just makes it
          // runnable by the same `npm test`/`npm run test:coverage` as
          // everything else.
          include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.{ts,tsx}'],
          exclude: ['src/ui/**'],
          environment: 'node',
        },
      },
    ],
  },
})
