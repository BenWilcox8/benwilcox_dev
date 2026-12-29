import { defineConfig } from 'vitest/config'

// Emulator-backed sync tests; run via `npm run test:emulator`, which starts the emulators.
export default defineConfig({ test: { include: ['test-emulator/**/*.test.ts'] } })
