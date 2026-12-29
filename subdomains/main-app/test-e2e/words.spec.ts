import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { createServer, type Server } from 'node:http'
import { extname, join } from 'node:path'
import { expect, test, type Page, type Route } from '@playwright/test'

// Dictionary answers are real responses saved from the live APIs (words/src/fixtures); the page itself,
// its worker, its word list, its service worker and IndexedDB are the real build.
const fx = (n: string) => readFileSync(`words/src/fixtures/${n}.json`, 'utf8')

async function stubDictionaries(page: Page) {
  await page.route('https://api.datamuse.com/**', (route) => {
    const url = new URL(route.request().url())
    const sp = url.searchParams.get('sp') ?? ''
    const body = ['obsequious', 'scrutinised', 'verst', 'kopeck'].includes(sp) ? fx(`dm-${sp}`) : '[]'
    void route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body })
  })
  await page.route('https://api.dictionaryapi.dev/**', (route) => {
    const w = route.request().url().split('/').pop() ?? ''
    const known = ['obsequious', 'scrutinised', 'verst', 'kopeck'].includes(w)
    void route.fulfill({ status: known ? 200 : 404, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: known ? fx(`fd-${w}`) : fx('fd-zzzxq') })
  })
}

async function ready(page: Page) {
  await page.goto('/words/')
  await page.locator('#q').pressSequentially('o')
  await expect(page.locator('#sugg li').first()).toBeVisible()
  await page.locator('#q').fill('')
}

const LIVE = process.env.LIVE === '1'

test.beforeEach(async ({ page }) => {
  if (!LIVE) await stubDictionaries(page)
})

// Opt-in (LIVE=1): the real Datamuse and Free Dictionary, nothing replayed.
test('live dictionaries: a real lookup of obsequious shows a definition', async ({ page }) => {
  test.skip(!LIVE, 'set LIVE=1 to call the live dictionary APIs')
  await ready(page)
  await page.locator('#q').pressSequentially('obsequious')
  await page.locator('#sugg button[data-word="obsequious"]').click()
  await expect(page.locator('#def')).toContainText(/eager|fawning|servile/, { timeout: 5000 })
})

// Source: review finding - at phone typing pace the tapped word must show Datamuse's answer without waiting for a slow Free Dictionary,
// and typing must not spend Free Dictionary requests.
test('first tap at typing pace shows the definition while Free Dictionary is slow', async ({ page }) => {
  test.skip(LIVE, 'needs the replayed, slowed dictionaries')
  let freeRequests = 0
  await page.unrouteAll()
  await page.route('https://api.datamuse.com/**', (route) => {
    const sp = new URL(route.request().url()).searchParams.get('sp') ?? ''
    void route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: sp === 'obsequious' ? fx('dm-obsequious') : '[]' })
  })
  await page.route('https://api.dictionaryapi.dev/**', async (route) => {
    freeRequests++
    await new Promise((r) => setTimeout(r, 3000))
    await route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: fx('fd-obsequious') })
  })
  await ready(page)
  await page.locator('#q').pressSequentially('obsequious', { delay: 90 })
  await expect(page.locator('#sugg button[data-word="obsequious"]')).toBeVisible()
  expect(freeRequests).toBe(0)
  const t = Date.now()
  await page.locator('#sugg button[data-word="obsequious"]').click()
  await expect(page.locator('#def')).toContainText('Excessively eager', { timeout: 1500 })
  const ms = Date.now() - t
  console.log(`first tap to definition with Free Dictionary at 3 s: ${ms} ms`)
  expect(ms).toBeLessThan(1000)
  await expect.poll(() => freeRequests).toBe(1)
})

// Source: the captain's address is benwilcox.dev/words. Whether the host serves this page at the bare path or at /words/ is the host's choice
// (checked after the project is resumed); if it serves the page at /words, the page must move itself to /words/ so its scope and service worker apply.
test('the page served at the bare path /words moves itself to /words/', async ({ page }) => {
  const html = readFileSync('dist/words/index.html', 'utf8')
  await page.route(/\/words(\?.*)?$/, (route) => route.fulfill({ contentType: 'text/html', body: html }))
  await page.goto('/words?w=verst')
  await expect(page).toHaveURL(/\/words\/\?w=verst$/)
  await expect(page.locator('#q')).toBeVisible()
})


// Source: the ask for the page - five suggestions to tap, a full-page definition, and a history with swipe left to delete.
test('type, tap, read, return, see it in history, swipe it away, undo', async ({ page }) => {
  await ready(page)
  await page.locator('#q').pressSequentially('obseq')
  await expect(page.locator('#sugg li')).toHaveCount(5)
  await expect(page.locator('#sugg li').first()).toHaveText('obsequious')
  await page.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/suggestions.png` : undefined })

  await page.locator('#sugg button[data-word="obsequious"]').click()
  await expect(page.locator('#def h1')).toHaveText('obsequious')
  await expect(page.locator('#def')).toContainText('Excessively eager and attentive to please')
  await expect(page.locator('#def .lab').first()).toHaveText('archaic')
  await page.waitForFunction(() => document.getAnimations().length === 0)
  await page.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/definition.png` : undefined })

  await page.locator('#def .close').click()
  await expect(page.locator('#def')).toBeHidden()
  const row = page.locator('#hist .row').first()
  await expect(row.locator('.w')).toHaveText('obsequious')
  await expect(row.locator('.s')).toContainText('Excessively eager')
  await page.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/history.png` : undefined })

  const box = (await row.boundingBox())!
  await page.mouse.move(box.x + box.width - 20, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator('#hist .row')).toHaveCount(0)
  await expect(page.locator('#toast')).toContainText('Deleted obsequious')

  await page.locator('#undo').click()
  await expect(page.locator('#hist .row .w').first()).toHaveText('obsequious')
})

// Source: review finding - a tap while the history store is still opening must open the word.
test('a tap opens the definition while IndexedDB is still hanging open', async ({ page }) => {
  await page.addInitScript(() => {
    indexedDB.open = () => new EventTarget() as unknown as IDBOpenDBRequest
  })
  await stubDictionaries(page)
  await page.goto('/words/')
  await page.locator('#q').pressSequentially('obseq')
  await page.locator('#sugg button[data-word="obsequious"]').click()
  await expect(page.locator('#def')).toContainText('Excessively eager and attentive to please')
})

// Source: the ask for the page - swipe left deletes while the same history scrolls.
test('a short or vertical drag does not delete', async ({ page }) => {
  await ready(page)
  await page.locator('#q').fill('verst')
  await page.locator('#sugg button[data-word="verst"]').click()
  await expect(page.locator('#def')).toContainText('Russian')
  await page.locator('#def .close').click()
  const row = page.locator('#hist .row').first()
  const box = (await row.boundingBox())!
  await page.mouse.move(box.x + box.width - 20, box.y + 20)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 60, box.y + 20, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('#hist .row')).toHaveCount(1)
  await page.mouse.move(box.x + 100, box.y + 10)
  await page.mouse.down()
  await page.mouse.move(box.x + 60, box.y + 60, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('#hist .row')).toHaveCount(1)
})

// Source: the plan's speed budget - a cached definition in under 100 ms.
test('a cached definition is on screen in under 100 ms', async ({ page }) => {
  await ready(page)
  await page.locator('#q').fill('kopeck')
  await page.locator('#sugg button[data-word="kopeck"]').click()
  await expect(page.locator('#def')).toContainText('Russian monetary unit')
  await page.locator('#def .close').click()
  await page.locator('#hist .row').first().click()
  await expect(page.locator('#def')).toContainText('Russian monetary unit')
  const ms = await page.evaluate(() => {
    const m = performance.getEntriesByName('open-to-definition')
    return m[m.length - 1].duration
  })
  console.log(`cached open-to-definition ${ms.toFixed(1)} ms`)
  expect(ms).toBeLessThan(100)
})

// Source: the plan's speed budget - suggestions in under 16 ms a key.
test('suggestions come from the worker in under 16 ms a key', async ({ page }) => {
  await ready(page)
  for (const q of ['s', 'st', 'str', 'obsequeous', 'magnanimty']) {
    await page.locator('#q').fill('')
    await page.locator('#q').fill(q)
    await expect(page.locator('#sugg li').first()).toBeVisible()
  }
  const times = await page.evaluate(() => performance.getEntriesByName('suggest-worker').map((e) => e.duration))
  console.log(`worker ms per key: ${times.map((t) => t.toFixed(1)).join(', ')}`)
  expect(times.length).toBeGreaterThan(3)
  expect(Math.max(...times)).toBeLessThan(16)
})

// A server of the built site that the test can stop, so "offline" is real: nothing answers but the phone's own cache.
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' }
function serveDist(port: number): Promise<Server> {
  const server = createServer((req, res) => {
    let path = new URL(req.url ?? '/', 'http://x').pathname
    if (path.endsWith('/')) path += 'index.html'
    try {
      const body = readFileSync(join('dist', path))
      res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'text/javascript', 'cache-control': 'public, max-age=0, must-revalidate' }).end(body)
    } catch {
      res.writeHead(404).end()
    }
  })
  return new Promise((ok) => server.listen(port, () => ok(server)))
}

// An active service worker takes the page's requests out of Playwright's routing, so only this journey lets one run.
test.describe('with the service worker', () => {
  // Every other host is a closed port, so a dictionary's answer cannot stand in for a word list that is missing.
  test.use({ serviceWorkers: 'allow', proxy: { server: 'http://127.0.0.1:9', bypass: 'localhost' } })

  // Source: bug report - the live page opened offline, but typing obseq showed no suggestions.
  test('after two online opens the page works offline, suggestions included', async ({ page }) => {
    const server = await serveDist(4392)
    try {
      await page.goto('http://localhost:4392/words/')
      await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
      await page.reload()
      // The worker script is stored before the page that needs it, so these two mean that all files are there.
      await expect
        .poll(() => page.evaluate(async () => [await caches.match('/words/'), await caches.match('/words/wordlist.txt')].map(Boolean)), {
          message: 'the page and the word list are in the service worker cache',
        })
        .toEqual([true, true])
    } finally {
      await new Promise((ok) => server.close(ok))
    }
    const t = Date.now()
    await page.goto('http://localhost:4392/words/?w=obsequious')
    await expect(page.locator('#q')).toBeVisible()
    console.log(`offline reload ${Date.now() - t} ms`)
    await page.locator('#def .close').click()
    await page.locator('#q').pressSequentially('obseq')
    await expect(page.locator('#sugg li')).toHaveCount(5)
    await expect(page.locator('#sugg li').first()).toHaveText('obsequious')
  })
})

// Source: the ask for the page - a history that scrolls without end and stays fast.
test('2,000 entries: only rows near the screen exist, and scrolling keeps loading', async ({ page }) => {
  await ready(page)
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        const open = indexedDB.open('words', 1)
        open.onsuccess = () => {
          const tx = open.result.transaction('entries', 'readwrite')
          for (let i = 0; i < 2000; i++) tx.objectStore('entries').put({ word: `word${i}`, sense: `sense of word ${i}`, lookups: 1, created: i, updated: i + 1 })
          tx.oncomplete = () => done()
        }
      }),
  )
  await page.reload()
  await expect(page.locator('#hist .row').first().locator('.w')).toHaveText('word1999')
  expect(await page.locator('#hist .row').count()).toBeLessThan(40)
  for (let i = 0; i < 30; i++) {
    await page.evaluate(() => window.scrollBy(0, 2000))
    await page.waitForTimeout(30)
  }
  const last = await page.evaluate(() => Number(document.getElementById('hist')!.style.height.replace('px', '')) / 42)
  expect(last).toBeGreaterThan(500)
  expect(await page.locator('#hist .row').count()).toBeLessThan(40)
})

// Source: the plan's speed budget - under 20 KB of script (compressed) before first paint, and no monospace face.
test('script before first paint is under 20 KB compressed and the page uses no monospace', async ({ page, request }) => {
  const html = await (await request.get('/words/')).text()
  const scripts = [...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1])
  expect(scripts.length).toBeGreaterThan(0)
  let total = 0
  for (const src of scripts) total += gzipSync(Buffer.from(await (await request.get(src)).body())).length
  console.log(`script before first paint: ${total} bytes gzipped in ${scripts.length} file(s)`)
  expect(total).toBeLessThan(20 * 1024)
  await page.goto('/words/')
  expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily.toLowerCase())).not.toMatch(/mono|courier/)
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(17, 17, 17)')
})

// Source: task goal - synonyms (Free Dictionary's plus Datamuse rel_syn), each opening its own definition, and a usage line;
// both arrive after the definition, sit below it, and hide on any failure. The answers are real ones saved from the live services.
async function stubExtras(page: Page, asked: string[] = []) {
  const json = { contentType: 'application/json', headers: { 'access-control-allow-origin': '*' } }
  await page.route('https://api.datamuse.com/words?rel_syn=*', (route) => {
    asked.push('synonyms')
    const w = new URL(route.request().url()).searchParams.get('rel_syn')
    void route.fulfill({ ...json, body: w === 'obsequious' ? fx('dm-syn-obsequious') : '[]' })
  })
  await page.route('**/api/ngram?*', (route) => {
    asked.push('usage')
    const values = (JSON.parse(fx('ngram-obsequious')) as { timeseries: number[] }[])[0].timeseries
    void route.fulfill({ ...json, body: JSON.stringify({ values }) })
  })
}

async function open(page: Page, word: string) {
  await page.locator('#q').fill(word)
  await page.locator(`#sugg button[data-word="${word}"]`).click()
}

test('synonyms and usage sit below the definition; a synonym opens its own, back returns, close ends on the list', async ({ page }) => {
  await stubExtras(page)
  await ready(page)
  await open(page, 'obsequious')
  // Eight from Free Dictionary and six from Datamuse, three of them the same.
  await expect(page.locator('#def .syns button')).toHaveCount(11)
  await expect(page.locator('#def svg path')).toBeVisible()
  await expect(page.locator('#def h2').first()).toHaveCSS('text-transform', 'none')
  const sense = (await page.locator('#def li').last().boundingBox())!
  expect((await page.locator('#def .extras').boundingBox())!.y).toBeGreaterThan(sense.y + sense.height)

  await page.locator('#def [data-syn="servile"]').click()
  await expect(page.locator('#def h1')).toHaveText('servile')
  await expect(page).toHaveURL(/\?w=servile$/)
  await page.goBack()
  await expect(page.locator('#def h1')).toHaveText('obsequious')

  await page.locator('#def [data-syn="fawning"]').click()
  await expect(page.locator('#def h1')).toHaveText('fawning')
  await page.locator('#def .close').click()
  await expect(page.locator('#def')).toBeHidden()
  await expect(page).toHaveURL(/\/words\/$/)
})

test('close after a synonym on a page opened straight at a word ends on the list', async ({ page }) => {
  await stubExtras(page)
  await page.goto('/words/?w=obsequious')
  await page.locator('#def [data-syn="servile"]').click()
  await expect(page.locator('#def h1')).toHaveText('servile')
  await page.locator('#def .close').click()
  await expect(page.locator('#def')).toBeHidden()
  await expect(page).toHaveURL(/\/words\/$/)
})

test('synonyms and usage are asked for only after the definition is on screen', async ({ page }) => {
  const asked: string[] = []
  await stubExtras(page, asked)
  let release: () => void = () => undefined
  const gate = new Promise<void>((r) => (release = r))
  await page.route('https://api.datamuse.com/words?sp=obsequious*', async (route) => {
    await gate
    await route.fallback()
  })
  await page.route('https://api.dictionaryapi.dev/api/v2/entries/en/obsequious', async (route) => {
    await gate
    await route.fallback()
  })
  await ready(page)
  await open(page, 'obsequious')
  await expect(page.locator('#def h1')).toHaveText('obsequious')
  await page.waitForTimeout(500)
  expect(asked).toEqual([])
  release()
  await expect(page.locator('#def svg path')).toBeVisible()
})

test('a failing relay and synonym source leave the definition alone, with no empty heading or error', async ({ page }) => {
  let failed = 0
  const fail = (route: Route) => {
    failed++
    return route.fulfill({ status: 502, headers: { 'access-control-allow-origin': '*' }, body: '<html>bad gateway</html>' })
  }
  await page.route('https://api.datamuse.com/words?rel_syn=*', fail)
  await page.route('**/api/ngram?*', fail)
  // Free Dictionary's answer for verst carries no synonyms, so neither part has anything to show.
  await ready(page)
  await open(page, 'verst')
  await expect(page.locator('#def')).toContainText('Russian')
  await expect.poll(() => failed).toBe(2)
  await expect(page.locator('#def h2')).toHaveCount(0)
  await expect(page.locator('#def .extras > *')).toHaveCount(0)
  await expect(page.locator('#def .credit')).toBeVisible()
})

// Source: approved plan - "through the View Transitions API (Safari 18 and later), else a 200 ms transform".
test('a word opens and closes where there are no view transitions', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Document.prototype, 'startViewTransition', { value: undefined })
  })
  await ready(page)
  await open(page, 'verst')
  await expect(page.locator('#def')).toContainText('Russian')
  await page.locator('#def .close').click()
  await expect(page.locator('#def')).toBeHidden()
})

// Source: review finding - an inflected verb shows its base form's senses, so its first open asks for the base form's synonyms too.
test('the first open of an inflected verb asks for synonyms of its base form', async ({ page }) => {
  const asked: (string | null)[] = []
  await page.route('https://api.datamuse.com/words?*', (route) => {
    const q = new URL(route.request().url()).searchParams
    if (q.has('rel_syn')) asked.push(q.get('rel_syn'))
    else if (q.get('sp') !== 'scrutinise') return route.fallback()
    return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: fx(q.has('rel_syn') ? 'dm-syn-scrutinise' : 'dm-scrutinise') })
  })
  await page.route('https://api.dictionaryapi.dev/api/v2/entries/en/scrutinise', (route) => route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: fx('fd-scrutinise') }))
  await ready(page)
  await open(page, 'scrutinised')
  await expect(page.locator('#def .meta')).toHaveText('form of scrutinise')
  await expect.poll(() => asked).toContain('scrutinise')
})

// Source: review finding - close travels back through history, and a second tap before it lands must not travel again.
test('a double tap on close after a synonym ends on the list, still on the page', async ({ page }) => {
  await stubExtras(page)
  await ready(page)
  await open(page, 'obsequious')
  await page.locator('#def [data-syn="servile"]').click()
  await expect(page.locator('#def h1')).toHaveText('servile')
  // WebKit folds two journeys made in one go into one, so what the page asked for is counted.
  const journeys = await page.locator('#def .close').evaluate((b: HTMLElement) => {
    const asked: (number | undefined)[] = []
    const go = history.go.bind(history)
    history.go = (delta) => {
      asked.push(delta)
      go(delta)
    }
    b.click()
    b.click()
    return asked
  })
  expect(journeys).toEqual([-2])
  await expect(page.locator('#def')).toBeHidden()
  await expect(page).toHaveURL(/\/words\/$/)
  await expect(page.locator('#hist .row').first()).toBeVisible()
})
