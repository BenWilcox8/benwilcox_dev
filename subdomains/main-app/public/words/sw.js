// Keeps the page, its scripts, the font and the word list on the phone.
// Everything under /words/ and the shared /assets/ is answered from the cache
// at once and refreshed in the background; a new version of this file takes
// over the next time the app is opened. Dictionary requests are not cached
// here: the page keeps those itself.
const CACHE = 'words-v1'

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
))

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  if (!url.pathname.startsWith('/words/') && !url.pathname.startsWith('/assets/')) return
  if (url.pathname === '/words/sw.js') return
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      // The looked-up word rides in ?w=, but every query is the same page.
      const hit = await cache.match(e.request, { ignoreSearch: e.request.mode === 'navigate' })
      const fresh = fetch(e.request).then((r) => {
        if (r.ok) void cache.put(e.request.mode === 'navigate' ? new Request(url.origin + url.pathname) : e.request, r.clone())
        return r
      })
      if (hit) {
        void fresh.catch(() => undefined)
        return hit
      }
      return fresh
    }),
  )
})
