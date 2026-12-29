import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { GET } from '../../api/ngram'

// Source: task goal - the Vercel function relays Google Books Ngram for 1800 to 2022 and caches each word for a year.
const saved = readFileSync('words/src/fixtures/ngram-obsequious.json', 'utf8')
const ask = (query: string) => GET(new Request(`https://benwilcox.dev/api/ngram${query}`))
const upstream = (status: number, body: string) => {
  const calls: URL[] = []
  vi.stubGlobal('fetch', (url: string | URL) => {
    calls.push(new URL(url))
    return Promise.resolve(new Response(body, { status }))
  })
  return calls
}
afterEach(() => vi.unstubAllGlobals())

describe('/api/ngram', () => {
  test('answers the yearly values from 1800 to 2022, cacheable for a year by the edge and the phone', async () => {
    const calls = upstream(200, saved)
    const r = await ask('?word=Obsequious')
    expect(r.status).toBe(200)
    expect(r.headers.get('cache-control')).toBe('public, max-age=31536000, s-maxage=31536000')
    expect(((await r.json()) as { values: number[] }).values).toHaveLength(223)
    expect(calls).toHaveLength(1)
    expect(calls[0].origin + calls[0].pathname).toBe('https://books.google.com/ngrams/json')
    expect(Object.fromEntries(calls[0].searchParams)).toMatchObject({ content: 'obsequious', year_start: '1800', year_end: '2022' })
  })

  test('a word the books do not hold is an empty series', async () => {
    upstream(200, '[]')
    expect(await (await ask('?word=zzzxqv')).json()).toEqual({ values: [] })
  })

  test('a refusal or a page instead of data is not cached', async () => {
    for (const [status, body] of [[429, 'Too many requests'], [200, '<!doctype html>']] as const) {
      upstream(status, body)
      const r = await ask('?word=obsequious')
      expect(r.status).toBe(502)
      expect(r.headers.get('cache-control')).toBe('no-store')
    }
  })

  test('only a word or short phrase is passed on', async () => {
    const calls = upstream(200, saved)
    for (const q of ['', '?word=', '?word=a,b', '?word=*', `?word=${'a'.repeat(51)}`]) expect((await ask(q)).status).toBe(400)
    expect(calls).toHaveLength(0)
  })
})
