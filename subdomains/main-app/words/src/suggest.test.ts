import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { buildIndex, suggest, type Index } from './suggest'

// Source: the plan's word-list requirement - real words from 19th-century
// novels in translation that the shipped list must hold.
const FIXTURE = ['verst', 'droshky', 'kopeck', 'phthisis', 'effrontery', 'magnanimity', 'scrutinised']

let index: Index
const load = () => (index ??= buildIndex(readFileSync('public/words/wordlist.txt', 'utf8')))

describe('shipped word list', () => {
  test('holds every fixture word and is 100,000 to 150,000 words', () => {
    const i = load()
    for (const w of FIXTURE) expect(i.words.includes(w), w).toBe(true)
    expect(i.words.length).toBeGreaterThanOrEqual(100_000)
    expect(i.words.length).toBeLessThanOrEqual(150_000)
  })
})

describe('suggest order', () => {
  test('exact match first, then prefix matches by frequency', () => {
    const out = suggest(load(), 'magnanimity')
    expect(out[0]).toBe('magnanimity')
    const pre = suggest(load(), 'obseq')
    expect(pre).toHaveLength(5)
    expect(pre[0]).toBe('obsequious')
    // Only two listed words start with obseq; the rest are near-misses after them.
    expect(pre.slice(0, 2).sort()).toEqual(['obsequies', 'obsequious'])
  })

  test('repairs the typos the plan measured', () => {
    expect(suggest(load(), 'obsequeous')).toContain('obsequious')
    expect(suggest(load(), 'magnanimty')).toContain('magnanimity')
    expect(suggest(load(), 'phtisis')).toContain('phthisis')
    expect(suggest(load(), 'sanctimoneous')).toContain('sanctimonious')
    expect(suggest(load(), 'paroxism')).toContain('paroxysm')
  })

  test('words already in history rank above equally ranked ones', () => {
    const without = suggest(load(), 'obseq')
    const rare = without[4]
    const boosted = suggest(load(), 'obseq', new Set([rare]))
    expect(boosted.indexOf(rare)).toBeLessThan(without.indexOf(rare))
  })

  test('is case-insensitive and ignores surrounding spaces; empty gives nothing', () => {
    expect(suggest(load(), '  OBSEQ ')[0]).toBe('obsequious')
    expect(suggest(load(), '   ')).toEqual([])
  })

  test('answers in under 16 ms per key, worst case over the 4x-throttled budget', () => {
    const i = load()
    const queries = ['s', 'c', 'st', 'obsequeous', 'magnanimty', 'unconsciousnes', 'zzzz', 'th']
    suggest(i, 'warm')
    const times = queries.map((q) => {
      const t = performance.now()
      suggest(i, q)
      return performance.now() - t
    })
    expect(Math.max(...times)).toBeLessThan(16)
  })
})
