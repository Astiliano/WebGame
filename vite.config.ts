import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import preact from '@preact/preset-vite'

export default defineConfig({
  // GitHub Pages project-site URL (task-I6-brief.md):
  // https://astiliano.github.io/WebGame/ — the app is NOT served from the
  // domain root, so every asset reference vite emits (and the dev/preview
  // server's own routing) must be prefixed with this path. Set
  // unconditionally (not gated by mode/command) — the coordinator's own
  // "simplest robust choice": `npm run dev` also serves under /WebGame/
  // now (a minor, accepted local-dev inconvenience) in exchange for zero
  // risk of build/preview/prod disagreeing on the base path. `base` only
  // affects URL paths, never localStorage (origin-scoped, not path-scoped
  // — the `hyperscale.save`/`hyperscale.lastSeen` keys are unaffected),
  // and `public/v1.html` is unaffected too: Vite copies `public/**`
  // verbatim to the dist root, and the preview/Pages server mounts the
  // whole dist tree under this base — so it's reachable at
  // /WebGame/v1.html, exactly matching the legacy-file requirement.
  base: '/WebGame/',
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
})
