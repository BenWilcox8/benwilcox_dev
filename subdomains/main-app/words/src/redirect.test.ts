import { readFileSync } from 'node:fs'
import { getTransformedRoutes, isHandler } from '@vercel/routing-utils'
import { expect, test } from 'vitest'

// Source: the ask that benwilcox.dev/words reach www.benwilcox.dev/words/ by one host redirect, with no loop against the host's trailing-slash rule.
// getTransformedRoutes is how Vercel compiles vercel.json into the rules its edge runs; the first matching redirect wins.
function redirectOf(address: string) {
  const { hostname, pathname } = new URL(address)
  const config = JSON.parse(readFileSync('vercel.json', 'utf8')) as Parameters<typeof getTransformedRoutes>[0]
  const { routes, error } = getTransformedRoutes(config)
  expect(error).toBeNull()
  for (const r of routes ?? []) {
    if (isHandler(r) || !r.status) continue
    // Only an equality condition is read: a plain string is a pattern, and one that also matched www would loop.
    if (r.has?.some((h) => h.type !== 'host' || typeof h.value !== 'object' || h.value.eq !== hostname)) continue
    const match = new RegExp(r.src).exec(pathname)
    if (match) return { status: r.status, to: (r.headers as Record<string, string>).Location.replace('$1', match[1] ?? '') }
  }
  return null
}

test('the typed address reaches the page in one redirect', () => {
  expect(redirectOf('https://benwilcox.dev/words')).toEqual({ status: 308, to: 'https://www.benwilcox.dev/words/' })
})

test('every other address on benwilcox.dev goes to the same path on www', () => {
  expect(redirectOf('https://benwilcox.dev/')).toEqual({ status: 307, to: 'https://www.benwilcox.dev/' })
  expect(redirectOf('https://benwilcox.dev/words/')).toEqual({ status: 307, to: 'https://www.benwilcox.dev/words/' })
  expect(redirectOf('https://benwilcox.dev/assets/main.js')).toEqual({ status: 307, to: 'https://www.benwilcox.dev/assets/main.js' })
})

test('www and preview hosts send /words to /words/ and leave /words/ and what is under it alone', () => {
  expect(redirectOf('https://www.benwilcox.dev/words')).toEqual({ status: 308, to: '/words/' })
  expect(redirectOf('https://preview.vercel.app/words')).toEqual({ status: 308, to: '/words/' })
  expect(redirectOf('https://www.benwilcox.dev/words/')).toBeNull()
  expect(redirectOf('https://www.benwilcox.dev/words/sw.js')).toBeNull()
  expect(redirectOf('https://www.benwilcox.dev/')).toBeNull()
})
