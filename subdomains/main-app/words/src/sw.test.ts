import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, test } from 'vitest'

// Source: review finding - after a deploy, an online open must cache the new page's hashed files before the new page,
// or the next offline open is a page with no script or style. Runs the shipped sw.js against an in-memory cache and site.
const source = readFileSync('public/words/sw.js', 'utf8')

function boot(site: Record<string, { status: number; body: string }>) {
  const store = new Map<string, string>()
  const key = (r: string | { url: string }, ignoreSearch = false) => {
    const u = new URL(typeof r === 'string' ? r : r.url, 'http://x')
    return ignoreSearch ? u.origin + u.pathname : u.href
  }
  const cache = {
    match: (r: { url: string }, o?: { ignoreSearch?: boolean }) => {
      const body = store.get(key(r, o?.ignoreSearch))
      return Promise.resolve(body === undefined ? undefined : new Response(body))
    },
    put: async (r: string | { url: string }, res: Response) => void store.set(key(r), await res.text()),
  }
  const handlers: Record<string, (e: unknown) => void> = {}
  const net = (url: string | { url: string }) => {
    const path = new URL(typeof url === 'string' ? url : url.url, 'http://x').pathname
    const f = site[path]
    return Promise.resolve(f ? new Response(f.body, { status: f.status }) : new Response('', { status: 404 }))
  }
  runInNewContext(source, {
    self: { addEventListener: (t: string, h: (e: unknown) => void) => (handlers[t] = h), skipWaiting: () => undefined, clients: { claim: () => undefined } },
    caches: { open: () => Promise.resolve(cache), keys: () => Promise.resolve([]) },
    fetch: (u: string | { url: string }) => net(u),
    location: { origin: 'http://x' },
    Request,
    URL,
    Set,
    Error,
  })
  async function navigate(path: string) {
    const waits: Promise<unknown>[] = []
    let answer: Promise<Response> = Promise.resolve(new Response())
    handlers.fetch({ request: { url: 'http://x' + path, method: 'GET', mode: 'navigate' }, respondWith: (p: Promise<Response>) => (answer = p), waitUntil: (p: Promise<unknown>) => waits.push(p) })
    const res = await answer
    await Promise.all(waits)
    return res.text()
  }
  return { store, navigate }
}


describe('service worker update', () => {
  test('stores the new page only together with every file it names, including the ones the script names', async () => {
    const v1 = { '/words/': { status: 200, body: '<script src="/assets/words-OLD.js"></script>' }, '/assets/words-OLD.js': { status: 200, body: 'import "/words/workers/worker-OLD.js"' }, '/words/workers/worker-OLD.js': { status: 200, body: '' } }
    const sw = boot(v1)
    await sw.navigate('/words/')
    expect(sw.store.get('http://x/words/')).toContain('words-OLD')

    const v2 = { '/words/': { status: 200, body: '<script src="/assets/words-NEW.js"></script>' }, '/assets/words-NEW.js': { status: 200, body: 'new Worker("/words/workers/worker-NEW.js")' }, '/words/workers/worker-NEW.js': { status: 200, body: '' } }
    const next = boot(v2)
    for (const [k, v] of sw.store) next.store.set(k, v)
    expect(await next.navigate('/words/?w=verst')).toContain('words-OLD')
    expect(next.store.get('http://x/words/')).toContain('words-NEW')
    expect([...next.store.keys()]).toEqual(expect.arrayContaining(['http://x/assets/words-NEW.js', 'http://x/words/workers/worker-NEW.js']))
  })

  test('a new page whose file cannot be fetched is not stored, so the old page keeps working offline', async () => {
    const sw = boot({ '/words/': { status: 200, body: '<script src="/assets/words-NEW.js"></script>' }, '/assets/words-NEW.js': { status: 500, body: '' } })
    sw.store.set('http://x/words/', '<script src="/assets/words-OLD.js"></script>')
    await sw.navigate('/words/')
    expect(sw.store.get('http://x/words/')).toContain('words-OLD')
  })
})
