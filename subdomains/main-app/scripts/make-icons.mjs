// Renders the home-screen icons (dark square, light "W") with Playwright's Chromium.
import { chromium } from '@playwright/test'

const svg = (size) => `<body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100"><rect width="100" height="100" fill="#111"/><text x="50" y="69" font-family="Verdana, sans-serif" font-weight="700" font-size="58" text-anchor="middle" fill="#e8e8e8">W</text></svg></body>`
const browser = await chromium.launch()
for (const [file, size] of [['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512]]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } })
  await page.setContent(svg(size))
  await page.screenshot({ path: `public/words/${file}` })
}
await browser.close()
