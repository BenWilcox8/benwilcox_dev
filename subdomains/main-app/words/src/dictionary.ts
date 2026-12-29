export type Sense = { pos: string; text: string; label?: string; example?: string }
export type Definition = { word: string; pron?: string; senses: Sense[]; synonyms?: string[]; baseOf?: string }

export type DatamuseResult = { kind: 'senses'; senses: Sense[] } | { kind: 'base'; base: string } | { kind: 'none' }
export type FreeResult = { pron?: string; senses: Sense[]; synonyms: string[] }

const POS: Record<string, string> = { n: 'noun', v: 'verb', adj: 'adjective', adv: 'adverb', u: 'word' }
const GRAMMAR = new Set(['uncountable', 'countable', 'transitive', 'intransitive', 'ambitransitive', 'plural', 'singular', 'usually', 'often', 'in the plural'])
const LABEL = /^\(([a-z ,]+)\)\s+/i

/** Splits a leading "(archaic) " style label off a sense. */
function toSense(pos: string, raw: string): Sense {
  let text = raw.trim()
  const m = LABEL.exec(text)
  let label: string | undefined
  if (m) {
    const kept = m[1].toLowerCase().split(/\s*,\s*/).filter((l) => !GRAMMAR.has(l))
    label = kept.length ? kept.join(', ') : undefined
    text = text.slice(m[0].length)
  }
  // "Alternative spelling of kopek. [A Russian monetary unit ...]": the bracket is the sense.
  const bracket = /\[([^\]]+)\]\s*$/.exec(text)
  if (bracket && /^(alternative|obsolete|archaic|dated|variant)/i.test(text)) text = bracket[1].trim()
  return label ? { pos, label, text } : { pos, text }
}

export function parseDatamuse(word: string, json: unknown): DatamuseResult {
  const hit = (json as { word: string; defs?: string[] }[] | null)?.find((e) => e.word.toLowerCase() === word.toLowerCase())
  if (!hit?.defs?.length) return { kind: 'none' }
  const senses = hit.defs.map((d) => {
    const [tag, ...rest] = d.split('\t')
    return rest.length ? toSense(POS[tag] ?? 'word', rest.join('\t')) : toSense('word', tag)
  })
  const only = senses[0].text
  if (senses.length === 1 && !/\s/.test(only) && senses[0].pos === 'verb') return { kind: 'base', base: only }
  return { kind: 'senses', senses }
}

export function parseFree(json: unknown): FreeResult | null {
  const entries = json as { phonetic?: string; phonetics?: { text?: string }[]; meanings?: { partOfSpeech: string; synonyms?: string[]; definitions: { definition: string; example?: string; synonyms?: string[] }[] }[] }[]
  if (!Array.isArray(entries)) return null
  const senses: Sense[] = []
  const synonyms = new Set<string>()
  let pron: string | undefined
  for (const e of entries) {
    pron ??= e.phonetic ?? e.phonetics?.find((p) => p.text)?.text
    for (const m of e.meanings ?? []) {
      for (const w of [m, ...m.definitions].flatMap((x) => x.synonyms ?? [])) synonyms.add(w)
      for (const d of m.definitions) senses.push(d.example ? { pos: m.partOfSpeech, text: d.definition, example: d.example } : { pos: m.partOfSpeech, text: d.definition })
    }
  }
  return { pron, senses, synonyms: [...synonyms] }
}

/** Datamuse leads (it keeps sense labels and puts the current sense first); Free Dictionary adds pronunciation and examples. */
export function mergeDefinitions(word: string, dm: DatamuseResult, free: FreeResult | null): Definition | null {
  const norm = (t: string) => t.toLowerCase().replace(/[^a-z]/g, '')
  if (dm.kind === 'senses') {
    const examples = new Map(free?.senses.filter((s) => s.example).map((s) => [norm(s.text), s.example]))
    const senses = dm.senses.map((s) => {
      const example = examples.get(norm(s.text))
      return example ? { ...s, example } : s
    })
    return { word, ...(free?.pron ? { pron: free.pron } : {}), senses, ...(free ? { synonyms: free.synonyms } : {}) }
  }
  if (free?.senses.length) return { word, ...(free.pron ? { pron: free.pron } : {}), senses: free.senses, synonyms: free.synonyms }
  return null
}

export type LookupDeps = {
  fetch: typeof fetch
  cache: { get(word: string): Promise<Definition | null | undefined>; set(word: string, d: Definition): Promise<void> }
  now: () => number
  sleep: (ms: number) => Promise<void>
}

const FREE_GAP_MS = 1000
const CACHE_GRACE_MS = 100

type Listener = (d: Definition) => void
type Running = { promise: Promise<Definition | null>; listeners: Set<Listener>; latest?: Definition }

export function createLookup(deps: LookupDeps) {
  let nextFree = 0
  const running = new Map<string, Running>()
  // Datamuse answers by word, kept for the page's life so a prefetch and the open after it share one request.
  const datamuseAnswers = new Map<string, Promise<DatamuseResult>>()
  const datamuseFailed = new Set<string>()

  // `missing` is what a 404 stands for; any other failure is null.
  const getJson = async (url: string, missing: unknown = null): Promise<unknown> => {
    try {
      const r = await deps.fetch(url)
      if (r.status === 404) return missing
      return r.ok ? await r.json() : null
    } catch {
      return null
    }
  }
  const datamuse = (w: string) => {
    let p = datamuseAnswers.get(w)
    if (!p) {
      const q = p = getJson(`https://api.datamuse.com/words?sp=${encodeURIComponent(w)}&md=d&max=3`).then((j) => {
        // A failed request is forgotten so the next prefetch or open asks again instead of keeping a thinner answer for good.
        if (j === null) {
          if (datamuseAnswers.get(w) === q) datamuseAnswers.delete(w)
          datamuseFailed.add(w)
        } else datamuseFailed.delete(w)
        return parseDatamuse(w, j)
      })
      datamuseAnswers.set(w, p)
    }
    return p
  }
  // Free Dictionary answered 429 to bursts, so its requests start a second apart.
  const free = async (w: string) => {
    const wait = nextFree - deps.now()
    nextFree = Math.max(nextFree, deps.now()) + FREE_GAP_MS
    if (wait > 0) await deps.sleep(wait)
    // A word it does not hold is an answer with nothing in it, kept so that it is not asked again.
    return getJson(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(w)}`, [])
  }
  // The cache is a speed-up only: a failing one reads as a miss and writes as nothing.
  const cacheGet = async (w: string) => {
    try {
      return await deps.cache.get(w)
    } catch {
      return undefined
    }
  }
  const cacheSet = async (w: string, d: Definition) => {
    try {
      await deps.cache.set(w, d)
    } catch {
      /* see above */
    }
  }

  async function fetchWord(word: string, emit: Listener, run: { thin: boolean }): Promise<Definition | null> {
    const dmP = datamuse(word)
    const fdP = free(word).then(parseFree)
    // The first usable answer shows at once; the other merges in when it lands.
    let dm: DatamuseResult | undefined
    let fd: FreeResult | null | undefined
    const settle = () => {
      const d = mergeDefinitions(word, dm ?? { kind: 'none' }, fd ?? null)
      if (d) emit(d)
    }
    void dmP.then((r) => {
      dm = r
      if (r.kind === 'senses') settle()
    })
    void fdP.then((r) => {
      fd = r
      if (dm?.kind !== 'base') settle()
    })
    const [dmR, fdR] = await Promise.all([dmP, fdP])
    if (datamuseFailed.has(word)) run.thin = true
    if (dmR.kind === 'base') {
      const base = await fetchWord(dmR.base, (d) => emit({ ...d, word, baseOf: dmR.base }), run)
      if (base) return { ...base, word, baseOf: dmR.base }
    }
    return mergeDefinitions(word, dmR, fdR)
  }

  async function lookup(raw: string, onUpdate?: Listener): Promise<Definition | null> {
    const word = raw.trim().toLowerCase()
    // WebKit can leave an IndexedDB open hanging for seconds; a cache that is slower than this is treated as a miss.
    const cached = await Promise.race([cacheGet(word), new Promise<undefined>((r) => setTimeout(r, CACHE_GRACE_MS))])
    if (cached) {
      // Definitions kept before synonyms were stored, or while Free Dictionary was unreachable, are renewed behind the answer.
      if (!cached.synonyms) void start(word, cached).promise
      return cached
    }
    const run = start(word)
    // A caller that joins a lookup already under way still gets the answer so far.
    if (onUpdate) {
      run.listeners.add(onUpdate)
      if (run.latest) onUpdate(run.latest)
    }
    return run.promise
  }

  function start(word: string, old?: Definition): Running {
    let run = running.get(word)
    if (!run) {
      const r: Running = { promise: undefined as unknown as Promise<Definition | null>, listeners: new Set() }
      const made = { thin: false }
      r.promise = fetchWord(
        word,
        (d) => {
          r.latest = d
          for (const l of r.listeners) l(d)
        },
        made,
      ).then((d) => {
        // An answer made while any Datamuse request of this lookup failed, the base form's included, is shown but not kept.
        // A renewal without Free Dictionary's answer would be thinner than what is kept.
        if (d && !made.thin && (!old || d.synonyms)) void cacheSet(word, d)
        return d
      })
      running.set(word, r)
      void r.promise.finally(() => running.delete(word))
      run = r
    }
    return run
  }

  /** Warms the Datamuse answer only; it never takes one of Free Dictionary's one-a-second slots ahead of an open. */
  async function prefetch(raw: string): Promise<void> {
    const word = raw.trim().toLowerCase()
    if (!word || (await cacheGet(word))) return
    await datamuse(word)
  }

  return { lookup, prefetch }
}
