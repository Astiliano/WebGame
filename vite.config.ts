import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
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
})
