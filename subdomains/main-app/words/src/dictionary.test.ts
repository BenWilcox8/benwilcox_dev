import { readFileSync } from 'node:fs'
import { describe, expect, test, vi } from 'vitest'
import { createLookup, mergeDefinitions, parseDatamuse, parseFree, type Definition } from './dictionary'

// Responses saved from the live Datamuse and Free Dictionary APIs on 2026-12-26.
const fx = (name: string): unknown => JSON.parse(readFileSync(`words/src/fixtures/${name}.json`, 'utf8'))

describe('parseDatamuse', () => {
  test('keeps parts of speech and sense labels, current sense first', () => {
    const r = parseDatamuse('obsequious', fx('dm-obsequious'))
    expect(r.kind).toBe('senses')
    if (r.kind !== 'senses') return
    expect(r.senses).toEqual([
      { pos: 'adjective', text: 'Excessively eager and attentive to please or to obey instructions; fawning, subservient, servile.' },
      { pos: 'adjective', label: 'archaic', text: "Obedient; compliant with someone else's orders or wishes." },
      { pos: 'adjective', label: 'obsolete', text: 'Of or pertaining to obsequies, funereal.' },
    ])
  })

  test('when only the base form is given (scrutinised) it asks to follow it', () => {
    expect(parseDatamuse('scrutinised', fx('dm-scrutinised'))).toEqual({ kind: 'base', base: 'scrutinise' })
  })

  test('shows the bracketed sense when another spelling carries it (kopeck)', () => {
    const r = parseDatamuse('kopeck', fx('dm-kopeck'))
    expect(r).toEqual({ kind: 'senses', senses: [{ pos: 'noun', text: 'A Russian monetary unit equal to one hundredth of a ruble.' }] })
  })

  test('drops grammar-only labels but keeps sense labels', () => {
    const r = parseDatamuse('ennui', [{ word: 'ennui', defs: ['n\t(uncountable) A feeling of listlessness.', 'n\t(archaic, uncountable) Boredom.', 'n\t(countable, informal) A bore.'] }])
    expect(r).toEqual({
      kind: 'senses',
      senses: [
        { pos: 'noun', text: 'A feeling of listlessness.' },
        { pos: 'noun', label: 'archaic', text: 'Boredom.' },
        { pos: 'noun', label: 'informal', text: 'A bore.' },
      ],
    })
  })

  test('a miss, or a different closest spelling, is none', () => {
    expect(parseDatamuse('zzzxq', fx('dm-zzzxq'))).toEqual({ kind: 'none' })
    expect(parseDatamuse('obsequiou', fx('dm-obsequious'))).toEqual({ kind: 'none' })
  })
})

describe('parseFree', () => {
  test('reads pronunciation, parts of speech and senses', () => {
    const r = parseFree(fx('fd-obsequious'))
    expect(r?.pron).toBe('/əbˈsiːkwi.əs/')
    expect(r?.senses).toHaveLength(3)
    expect(r?.senses[0]).toEqual({ pos: 'adjective', text: "Obedient; compliant with someone else's orders or wishes." })
  })
  test('the not-found answer is null', () => {
    expect(parseFree(fx('fd-zzzxq'))).toBeNull()
  })
})

describe('mergeDefinitions', () => {
  test('uses Datamuse senses and labels and takes pronunciation from Free Dictionary', () => {
    const d = mergeDefinitions('obsequious', parseDatamuse('obsequious', fx('dm-obsequious')), parseFree(fx('fd-obsequious')))
    expect(d?.pron).toBe('/əbˈsiːkwi.əs/')
    expect(d?.senses.map((s) => s.label)).toEqual([undefined, 'archaic', 'obsolete'])
    expect(d?.senses[0].text).toMatch(/^Excessively eager/)
  })
  test('falls back to Free Dictionary alone, and to nothing when both miss', () => {
    const d = mergeDefinitions('verst', { kind: 'none' }, parseFree(fx('fd-verst')))
    expect(d?.senses.length).toBeGreaterThan(0)
    expect(mergeDefinitions('zzzxq', { kind: 'none' }, null)).toBeNull()
  })
})

function harness(routes: Record<string, unknown>) {
  const calls: string[] = []
  const times: number[] = []
  let clock = 0
  const fetchFn = (url: string) => {
    calls.push(url)
    times.push(clock)
    const key = Object.keys(routes).find((k) => url.includes(k))
    return Promise.resolve(key ? { ok: true, status: 200, json: () => Promise.resolve(routes[key]) } : { ok: false, status: 404, json: () => Promise.resolve({}) })
  }
  const store = new Map<string, Definition | null>()
  const dict = createLookup({
    fetch: fetchFn as unknown as typeof fetch,
    cache: { get: (w) => Promise.resolve(store.get(w)), set: (w, d) => (store.set(w, d), Promise.resolve()) },
    now: () => clock,
    sleep: (ms) => ((clock += ms), Promise.resolve()),
  })
  return { lookup: dict.lookup, prefetch: dict.prefetch, calls, times, store }
}

describe('lookup', () => {
  test('fetches both dictionaries, merges them, caches, and a repeat touches no network', async () => {
    const h = harness({ 'datamuse.com/words?sp=obsequious': fx('dm-obsequious'), 'entries/en/obsequious': fx('fd-obsequious') })
    const seen: Definition[] = []
    const d = await h.lookup('obsequious', (x) => seen.push(x))
    expect(d?.pron).toBe('/əbˈsiːkwi.əs/')
    expect(seen.length).toBeGreaterThanOrEqual(1)
    expect(h.calls).toHaveLength(2)
    await h.lookup('obsequious')
    expect(h.calls).toHaveLength(2)
  })

  test('follows the base form Datamuse gives (scrutinised -> scrutinise)', async () => {
    const h = harness({
      'sp=scrutinised': fx('dm-scrutinised'),
      'sp=scrutinise&': [{ word: 'scrutinise', defs: ['v\tTo examine closely. '] }],
      'entries/en/scrutinised': fx('fd-scrutinised'),
    })
    const d = await h.lookup('scrutinised')
    expect(d?.baseOf).toBe('scrutinise')
    expect(d?.senses[0].text).toBe('To examine closely.')
  })

  // Source: review finding - one dropped connection must not leave a word without Datamuse until reload.
  test('a failed Datamuse request is asked again by the next open, and the thin answer is not what stays', async () => {
    let dmCalls = 0
    const store = new Map<string, Definition | null>()
    const dict = createLookup({
      fetch: ((url: string) => {
        if (url.includes('datamuse')) {
          dmCalls++
          if (dmCalls === 1) return Promise.reject(new Error('offline'))
          return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(fx('dm-obsequious')) })
        }
        return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) })
      }) as unknown as typeof fetch,
      cache: { get: (w) => Promise.resolve(store.get(w)), set: (w, d) => (store.set(w, d), Promise.resolve()) },
      now: () => 0,
      sleep: () => Promise.resolve(),
    })
    await dict.prefetch('obsequious')
    expect(dmCalls).toBe(1)
    const d = await dict.lookup('obsequious')
    expect(dmCalls).toBe(2)
    expect(d?.senses).toHaveLength(3)
    expect(store.has('obsequious')).toBe(true)
  })

  test('an answer made while Datamuse failed is shown but not kept', async () => {
    const store = new Map<string, Definition | null>()
    const dict = createLookup({
      fetch: ((url: string) => (url.includes('datamuse') ? Promise.reject(new Error('offline')) : Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(fx('fd-obsequious')) }))) as unknown as typeof fetch,
      cache: { get: (w) => Promise.resolve(store.get(w)), set: (w, d) => (store.set(w, d), Promise.resolve()) },
      now: () => 0,
      sleep: () => Promise.resolve(),
    })
    expect((await dict.lookup('obsequious'))?.senses.length).toBeGreaterThan(0)
    expect(store.size).toBe(0)
  })

  // Source: review finding - the base form's own Datamuse request counts too.
  test('an answer made after the base form Datamuse request failed is not kept', async () => {
    const store = new Map<string, Definition | null>()
    const dict = createLookup({
      fetch: ((url: string) => {
        const ok = (b: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(b) })
        if (url.includes('sp=scrutinised')) return ok(fx('dm-scrutinised'))
        if (url.includes('datamuse')) return Promise.reject(new Error('offline'))
        return ok(fx('fd-scrutinised'))
      }) as unknown as typeof fetch,
      cache: { get: (w) => Promise.resolve(store.get(w)), set: (w, d) => (store.set(w, d), Promise.resolve()) },
      now: () => 0,
      sleep: () => Promise.resolve(),
    })
    const d = await dict.lookup('scrutinised')
    expect(d?.baseOf).toBe('scrutinise')
    expect(store.size).toBe(0)
  })

  test('sends Free Dictionary at most one request a second', async () => {
    const h = harness({ 'sp=obsequious': fx('dm-obsequious'), 'entries/en/': fx('fd-obsequious') })
    await h.lookup('obsequious')
    await h.lookup('verst')
    const free = h.calls.map((c, i) => [c, h.times[i]] as const).filter(([c]) => c.includes('entries/en'))
    expect(free[1][1] - free[0][1]).toBeGreaterThanOrEqual(1000)
  })

  // Source: review finding - a tap after a prefetch must still show the first answer, not wait for Free Dictionary.
  test('a tap that joins a running lookup gets the answer so far, then the rest', async () => {
    const h = harness({ 'sp=obsequious': fx('dm-obsequious'), 'entries/en/': fx('fd-obsequious') })
    const first = h.lookup('obsequious')
    const seen: Definition[] = []
    const second = h.lookup('obsequious', (d) => seen.push(d))
    await Promise.all([first, second])
    expect(seen.length).toBeGreaterThanOrEqual(1)
    expect(seen.at(-1)?.pron).toBe('/əbˈsiːkwi.əs/')
    expect(h.calls).toHaveLength(2)
  })

  test('a late joiner is replayed what already arrived while Free Dictionary is still out', async () => {
    let releaseFree: () => void = () => undefined
    const gate = new Promise<void>((r) => (releaseFree = r))
    const ok = (body: unknown) => ({ ok: true, status: 200, json: () => Promise.resolve(body) })
    const lookup = createLookup({
      fetch: ((url: string) => (url.includes('datamuse') ? Promise.resolve(ok(fx('dm-obsequious'))) : gate.then(() => ok(fx('fd-obsequious'))))) as unknown as typeof fetch,
      cache: { get: () => Promise.resolve(undefined), set: () => Promise.resolve() },
      now: () => 0,
      sleep: () => Promise.resolve(),
    })
    const running = lookup.lookup('obsequious')
    await new Promise((r) => setTimeout(r, 0))
    const seen: Definition[] = []
    const late = lookup.lookup('obsequious', (d) => seen.push(d))
    await new Promise((r) => setTimeout(r, 0))
    expect(seen).toHaveLength(1)
    expect(seen[0].pron).toBeUndefined()
    releaseFree()
    await Promise.all([running, late])
    expect(seen.at(-1)?.pron).toBe('/əbˈsiːkwi.əs/')
  })

  test('a prefetch asks only Datamuse, and the open that follows reuses that answer', async () => {
    const h = harness({ 'sp=obsequious': fx('dm-obsequious'), 'entries/en/': fx('fd-obsequious') })
    await h.prefetch('obsequious')
    expect(h.calls).toHaveLength(1)
    expect(h.calls[0]).toContain('datamuse')
    const d = await h.lookup('obsequious')
    expect(d?.pron).toBe('/əbˈsiːkwi.əs/')
    expect(h.calls.filter((c) => c.includes('datamuse'))).toHaveLength(1)
    expect(h.calls.filter((c) => c.includes('entries/en'))).toHaveLength(1)
  })

  test('typing-pace prefetches never push a tapped word behind Free Dictionary slots', async () => {
    const h = harness({ 'sp=': fx('dm-obsequious'), 'entries/en/': fx('fd-obsequious') })
    for (const w of ['a', 'ab', 'abs', 'abse']) await h.prefetch(w)
    await h.lookup('obsequious')
    const free = h.calls.map((c, i) => [c, h.times[i]] as const).filter(([c]) => c.includes('entries/en'))
    expect(free).toHaveLength(1)
    expect(free[0][1]).toBe(0)
  })

  test('a failing cache is a miss on read and a no-op on write', async () => {
    const calls: string[] = []
    const lookup = createLookup({
      fetch: ((url: string) => {
        calls.push(url)
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(url.includes('datamuse') ? fx('dm-obsequious') : fx('fd-obsequious')) })
      }) as unknown as typeof fetch,
      cache: { get: () => Promise.reject(new Error('idb')), set: () => Promise.reject(new Error('idb')) },
      now: () => 0,
      sleep: () => Promise.resolve(),
    })
    const d = await lookup.lookup('obsequious')
    expect(d?.senses).toHaveLength(3)
  })

  test('a cache that never answers (IndexedDB hanging open) does not hold the network back', async () => {
    const lookup = createLookup({
      fetch: ((url: string) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(url.includes('datamuse') ? fx('dm-obsequious') : fx('fd-obsequious')) })) as unknown as typeof fetch,
      cache: { get: () => new Promise(() => undefined), set: () => new Promise(() => undefined) },
      now: () => 0,
      sleep: () => Promise.resolve(),
    })
    const d = await Promise.race([lookup.lookup('obsequious'), new Promise<null>((r) => setTimeout(() => r(null), 1000))])
    expect(d?.senses).toHaveLength(3)
  })

  test('when both miss it resolves null and the miss is not cached', async () => {
    const h = harness({})
    expect(await h.lookup('zzzxq')).toBeNull()
    expect(h.store.has('zzzxq')).toBe(false)
  })

  // Source: task goal - Free Dictionary's synonyms show with Datamuse's, for words looked up before this existed too.
  test('keeps Free Dictionary synonyms with the definition', async () => {
    const h = harness({ 'sp=obsequious': fx('dm-obsequious'), 'entries/en/': fx('fd-obsequious') })
    expect((await h.lookup('obsequious'))?.synonyms).toEqual(['asskissing', 'fawning', 'ingratiating', 'servile', 'slavish', 'smarmy', 'sycophantic', 'truckling'])
  })

  test('a definition cached without synonyms shows at once and is renewed behind it', async () => {
    const h = harness({ 'sp=obsequious': fx('dm-obsequious'), 'entries/en/': fx('fd-obsequious') })
    const old: Definition = { word: 'obsequious', senses: [{ pos: 'adjective', text: 'Old.' }] }
    h.store.set('obsequious', old)
    expect(await h.lookup('obsequious')).toBe(old)
    await vi.waitFor(() => expect(h.store.get('obsequious')?.synonyms).toContain('slavish'))
  })

  test('renewing never replaces a cached definition with a thinner one', async () => {
    const old: Definition = { word: 'obsequious', pron: '/x/', senses: [{ pos: 'adjective', text: 'Old.' }] }
    let kept: Definition = old
    const lookup = createLookup({
      // Free Dictionary refuses, as it does to bursts.
      fetch: ((url: string) => Promise.resolve(url.includes('datamuse') ? { ok: true, status: 200, json: () => Promise.resolve(fx('dm-obsequious')) } : { ok: false, status: 429, json: () => Promise.resolve({}) })) as unknown as typeof fetch,
      cache: { get: () => Promise.resolve(kept), set: (_, d) => ((kept = d), Promise.resolve()) },
      now: () => 0,
      sleep: () => Promise.resolve(),
    })
    await lookup.lookup('obsequious')
    await new Promise((r) => setTimeout(r, 0))
    expect(kept).toBe(old)
  })

  // Source: review finding - a word Free Dictionary does not hold is an answer, so reopening it touches no network.
  test('a word Free Dictionary answers 404 is kept with no synonyms and not asked again', async () => {
    const h = harness({ 'sp=obsequious': fx('dm-obsequious') })
    await h.lookup('obsequious')
    expect(h.store.get('obsequious')?.synonyms).toEqual([])
    await h.lookup('obsequious')
    await new Promise((r) => setTimeout(r, 0))
    expect(h.calls).toHaveLength(2)
  })

  test('answers shown for an inflected word name its base form from the first one', async () => {
    const h = harness({ 'sp=scrutinised': fx('dm-scrutinised'), 'sp=scrutinise&': fx('dm-scrutinise'), 'entries/en/scrutinise': fx('fd-scrutinise') })
    const seen: Definition[] = []
    await h.lookup('scrutinised', (d) => seen.push(d))
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.map((d) => [d.word, d.baseOf])).toEqual(seen.map(() => ['scrutinised', 'scrutinise']))
  })
})
