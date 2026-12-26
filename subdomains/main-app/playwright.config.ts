import { defineConfig, devices } from '@playwright/test'

// The journeys run in WebKit with an iPhone's screen, touch and user agent, against the built site.
export default defineConfig({
  testDir: 'test-e2e',
  fullyParallel: false,
  workers: 1,
  use: { ...devices['iPhone 14'], baseURL: 'http://localhost:4391', serviceWorkers: 'allow' },
  projects: [{ name: 'webkit-iphone', use: { browserName: 'webkit' } }],
  webServer: { command: 'npx vite preview --port 4391 --strictPort', url: 'http://localhost:4391/words/', reuseExistingServer: false },
})
