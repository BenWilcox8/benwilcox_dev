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
  test: { include: ['src/**/*.test.{ts,tsx}', 'words/src/**/*.test.ts'] },
})
