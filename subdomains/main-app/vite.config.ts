import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      input: { main: resolve(import.meta.dirname, 'index.html'), words: resolve(import.meta.dirname, 'words/index.html') },
    },
  },
  // A worker's requests, its own script included, go through a service worker only when that script is inside the
  // service worker's scope. From /assets/ the /words/ page would open offline without its suggestions.
  worker: { rolldownOptions: { output: { entryFileNames: 'words/workers/[name]-[hash].js' } } },
  test: { include: ['src/**/*.test.{ts,tsx}', 'words/src/**/*.test.ts'] },
})
