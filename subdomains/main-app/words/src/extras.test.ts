import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { createExtras, mergeSynonyms, sparklinePath } from './extras'

// Source: task goal - synonyms from Free Dictionary plus Datamuse rel_syn, and a Google Books usage line, both hidden on failure.
// The answers are real ones saved from the live services.
const fx = (n: string) => JSON.parse(readFileSync(`words/src/fixtures/${n}.json`, 'utf8')) as unknown
const usageBody = { values: (fx('ngram-obsequious') as { timeseries: number[] }[])[0].timeseries }

function harness(answer: (url: string) => { status: number; body: unknown }) {
  const calls: string[] = []
  const store = new Map<string, unknown>()
  const extras = createExtras({
    fetch: ((url: string) => {
      calls.push(url)
      const a = answer(url)
      return Promise.resolve({ ok: a.status === 200, status: a.status, json: () => Promise.resolve(a.body) })
    }) as unknown as typeof fetch,
    cache: { get: (k) => Promise.resolve(store.get(k)), set: (k, v) => (store.set(k, v), Promise.resolve()) },
  })
  return { extras, calls, store }
}

describe('synonyms', () => {
  test('Datamuse rel_syn gives the words, and a second open asks nobody', async () => {
    const h = harness(() => ({ status: 200, body: fx('dm-syn-obsequious') }))
    expect(await h.extras.synonyms('obsequious')).toEqual(['bootlicking', 'fawning', 'insincere', 'servile', 'sycophantic', 'toadyish'])
    expect(await h.extras.synonyms('obsequious')).toHaveLength(6)
    expect(h.calls).toEqual(['https://api.datamuse.com/words?rel_syn=obsequious&max=12'])
  })

  test('a failure gives nothing and is asked again next time', async () => {
    let status = 500
    const h = harness(() => ({ status, body: fx('dm-syn-obsequious') }))
    expect(await h.extras.synonyms('obsequious')).toBeNull()
    status = 200
    expect(await h.extras.synonyms('obsequious')).toHaveLength(6)
  })

  test('words already shown keep their places, new ones follow, without repeats or the word itself', () => {
    expect(mergeSynonyms(['obsequious'], ['fawning', 'servile'], ['Servile', 'obsequious', 'slavish'])).toEqual(['fawning', 'servile', 'slavish'])
  })

  test('no more than 12 show', () => {
    expect(mergeSynonyms(['x'], Array.from({ length: 30 }, (_, i) => `w${i}`))).toHaveLength(12)
  })
})

describe('usage', () => {
  test('asks the site relay once per word and keeps the answer on the phone', async () => {
    const h = harness(() => ({ status: 200, body: usageBody }))
    expect(await h.extras.usage('obsequious')).toHaveLength(223)
    expect(await h.extras.usage('obsequious')).toHaveLength(223)
    expect(h.calls).toEqual(['/api/ngram?word=obsequious'])
  })

  test('a relay failure, or an answer that is not a series, gives nothing and is not kept', async () => {
    for (const a of [{ status: 502, body: {} }, { status: 200, body: '<!doctype html>' }]) {
      const h = harness(() => a)
      expect(await h.extras.usage('obsequious')).toBeNull()
      expect(h.store.size).toBe(0)
    }
  })
})

describe('sparklinePath', () => {
  test('spreads the years across the width with the peak at the top and zero at the bottom', () => {
    expect(sparklinePath([0, 2, 1], 100, 40)).toBe('M0 39L50 1L100 20')
  })

  test('nothing to draw for a word the books never use', () => {
    expect(sparklinePath([0, 0, 0], 100, 40)).toBe('')
    expect(sparklinePath([], 100, 40)).toBe('')
  })
})
