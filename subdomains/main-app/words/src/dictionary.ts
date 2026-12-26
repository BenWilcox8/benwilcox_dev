export type Sense = { pos: string; text: string; label?: string; example?: string }
export type Definition = { word: string; pron?: string; senses: Sense[]; baseOf?: string }

export type DatamuseResult = { kind: 'senses'; senses: Sense[] } | { kind: 'base'; base: string } | { kind: 'none' }
export type FreeResult = { pron?: string; senses: Sense[] }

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
  const entries = json as { phonetic?: string; phonetics?: { text?: string }[]; meanings?: { partOfSpeech: string; definitions: { definition: string; example?: string }[] }[] }[]
  if (!Array.isArray(entries) || !entries.length) return null
  const senses: Sense[] = []
  let pron: string | undefined
  for (const e of entries) {
    pron ??= e.phonetic ?? e.phonetics?.find((p) => p.text)?.text
    for (const m of e.meanings ?? []) {
      for (const d of m.definitions) senses.push(d.example ? { pos: m.partOfSpeech, text: d.definition, example: d.example } : { pos: m.partOfSpeech, text: d.definition })
    }
  }
  return senses.length ? { pron, senses } : null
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
    return { word, ...(free?.pron ? { pron: free.pron } : {}), senses }
  }
  if (free) return { word, ...(free.pron ? { pron: free.pron } : {}), senses: free.senses }
  return null
}

export type LookupDeps = {
  fetch: typeof fetch
  cache: { get(word: string): Promise<Definition | null | undefined>; set(word: string, d: Definition): Promise<void> }
  now: () => number
  sleep: (ms: number) => Promise<void>
}

const FREE_GAP_MS = 1000

export function createLookup(deps: LookupDeps) {
  let nextFree = 0
  const inflight = new Map<string, Promise<Definition | null>>()

  const getJson = async (url: string): Promise<unknown> => {
    try {
      const r = await deps.fetch(url)
      return r.ok ? await r.json() : null
    } catch {
      return null
    }
  }
  const datamuse = (w: string) => getJson(`https://api.datamuse.com/words?sp=${encodeURIComponent(w)}&md=d&max=3`)
  // Free Dictionary answered 429 to bursts, so its requests start a second apart.
  const free = async (w: string) => {
    const wait = nextFree - deps.now()
    nextFree = Math.max(nextFree, deps.now()) + FREE_GAP_MS
    if (wait > 0) await deps.sleep(wait)
    return getJson(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(w)}`)
  }

  async function fetchWord(word: string, onUpdate?: (d: Definition) => void): Promise<Definition | null> {
    const dmP = datamuse(word).then((j) => parseDatamuse(word, j))
    const fdP = free(word).then(parseFree)
    const pushed = (d: Definition | null) => d && onUpdate?.(d)
    // The first usable answer shows at once; the other merges in when it lands.
    let dm: DatamuseResult | undefined
    let fd: FreeResult | null | undefined
    const settle = () => pushed(mergeDefinitions(word, dm ?? { kind: 'none' }, fd ?? null))
    void dmP.then((r) => { dm = r; if (r.kind === 'senses') settle() })
    void fdP.then((r) => { fd = r; if (dm?.kind !== 'base') settle() })
    const [dmR, fdR] = await Promise.all([dmP, fdP])
    if (dmR.kind === 'base') {
      const base = await fetchWord(dmR.base, onUpdate)
      if (base) return { ...base, word, baseOf: dmR.base }
    }
    return mergeDefinitions(word, dmR, fdR)
  }

  return async function lookup(raw: string, onUpdate?: (d: Definition) => void): Promise<Definition | null> {
    const word = raw.trim().toLowerCase()
    const cached = await deps.cache.get(word)
    if (cached) return cached
    const running = inflight.get(word)
    if (running) return running
    const p = fetchWord(word, onUpdate).then(async (d) => {
      if (d) await deps.cache.set(word, d)
      return d
    })
    inflight.set(word, p)
    try {
      return await p
    } finally {
      inflight.delete(word)
    }
  }
}
