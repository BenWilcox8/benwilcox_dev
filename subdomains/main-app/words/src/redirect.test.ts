import { readFileSync } from 'node:fs'
import { getTransformedRoutes, isHandler } from '@vercel/routing-utils'
import { expect, test } from 'vitest'

// Source: the ask that benwilcox.dev/words reach /words/ by a host redirect, with no loop against the host's trailing-slash rule.
// getTransformedRoutes is how Vercel compiles vercel.json into the rules its edge runs.
function redirectOf(path: string) {
  const config = JSON.parse(readFileSync('vercel.json', 'utf8')) as Parameters<typeof getTransformedRoutes>[0]
  const { routes, error } = getTransformedRoutes(config)
  expect(error).toBeNull()
  for (const r of routes ?? []) if (!isHandler(r) && r.status && new RegExp(r.src).test(path)) return { status: r.status, to: r.headers?.Location }
  return null
}

test('the host sends /words to /words/ and leaves /words/ and what is under it alone', () => {
  expect(redirectOf('/words')).toEqual({ status: 308, to: '/words/' })
  expect(redirectOf('/words/')).toBeNull()
  expect(redirectOf('/words/sw.js')).toBeNull()
  expect(redirectOf('/')).toBeNull()
})
