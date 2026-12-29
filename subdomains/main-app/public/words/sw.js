// Keeps the page, its scripts, the font and the word list on the phone.
// Everything under /words/ and the shared /assets/ is answered from the cache
// at once and refreshed in the background; a new version of this file takes
// over the next time the app is opened. Dictionary requests are not cached
// here: the page keeps those itself.
const CACHE = 'words-v1'
const ASSET = /\/(?:assets|words\/workers)\/[A-Za-z0-9._-]+\.(?:js|css)/g

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
))

// A page names hashed files, and those name more (the worker script is only named inside the main script).
// After a deploy the new page must never be stored without them, or the next offline open has a page and no code.
async function cacheAssetsNamedIn(cache, text, seen) {
  for (const path of new Set(text.match(ASSET) ?? [])) {
    if (seen.has(path)) continue
    seen.add(path)
    const r = await fetch(path)
    if (!r.ok) throw new Error('asset ' + path + ' ' + r.status)
    await cache.put(path, r.clone())
    if (path.endsWith('.js')) await cacheAssetsNamedIn(cache, await r.text(), seen)
  }
}

async function store(cache, request, response, url) {
  if (request.mode !== 'navigate') return cache.put(request, response)
  await cacheAssetsNamedIn(cache, await response.clone().text(), new Set())
  // The looked-up word rides in ?w=, but every query is the same page.
  return cache.put(new Request(url.origin + url.pathname), response)
}

async function handle(e, url) {
  const cache = await caches.open(CACHE)
  const navigate = e.request.mode === 'navigate'
  const hit = await cache.match(e.request, { ignoreSearch: navigate })
  const refresh = () => fetch(e.request).then((r) => {
    if (r.ok) e.waitUntil(store(cache, e.request, r.clone(), url).catch(() => undefined))
    return r
  })
  if (hit) {
    e.waitUntil(refresh().catch(() => undefined))
    return hit
  }
  return refresh()
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  if (!url.pathname.startsWith('/words/') && !url.pathname.startsWith('/assets/')) return
  if (url.pathname === '/words/sw.js') return
  e.respondWith(handle(e, url))
})
