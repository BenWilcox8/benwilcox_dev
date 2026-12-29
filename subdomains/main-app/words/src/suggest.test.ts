import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { buildIndex, mergeSuggestions, suggest, type Index } from './suggest'

// Source: the plan's word-list requirement - real words from 19th-century
// novels in translation that the shipped list must hold.
const FIXTURE = ['verst', 'droshky', 'kopeck', 'phthisis', 'effrontery', 'magnanimity', 'scrutinised']

let index: Index
const load = () => (index ??= buildIndex(readFileSync('public/words/wordlist.txt', 'utf8')))

// Source: review finding - plain forms of words the list holds must not be lost to the rare-word fill. None of these are named by the build script.
const HELD_OUT = ['droshkies', 'versts', 'obsequiously', 'obsequiousness', 'sententiously', 'superciliously', 'kopecks', 'samovar', 'magnanimously', 'effronteries', 'unctuously', 'sanctimoniously', 'boyar']

describe('shipped word list', () => {
  test('holds words from 19th-century novels that the build script does not name', () => {
    const have = new Set(load().words)
    expect(HELD_OUT.filter((w) => !have.has(w))).toEqual([])
  })

  test('obseq offers its prefix words before any near-miss', () => {
    const out = suggest(load(), 'obseq')
    expect(out).toEqual(expect.arrayContaining(['obsequious', 'obsequiously', 'obsequiousness', 'obsequies']))
    expect(out.every((w) => w.startsWith('obseq'))).toBe(true)
  })

  test('does not spend slots on plural abstract nouns of rare words', () => {
    const have = new Set(load().words)
    expect(have.has('sententiousnesses')).toBe(false)
  })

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

// Source: review finding - Search opens the first row, so a correctly typed word that only Datamuse knows must lead, and rows left over from an earlier keystroke must not linger.
describe('mergeSuggestions', () => {
  test('an exact Datamuse match leads the local near-misses', () => {
    expect(mergeSuggestions('obsequiously', ['obsequious', 'obsequies'], ['obsequiously', 'obsequiousness'])).toEqual(['obsequiously', 'obsequious', 'obsequies', 'obsequiousness'])
  })
  test('without an exact match the local rows keep their order, then Datamuse fills up to five', () => {
    expect(mergeSuggestions('obseq', ['a1', 'a2'], ['b1', 'a2', 'b2', 'b3', 'b4'])).toEqual(['a1', 'a2', 'b1', 'b2', 'b3'])
  })
  test('with no local rows (list still loading) only this query\'s Datamuse rows show', () => {
    expect(mergeSuggestions('ob', [], ['obey', 'object'])).toEqual(['obey', 'object'])
  })
})
