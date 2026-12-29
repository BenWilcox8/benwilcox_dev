// Synonyms and usage over time: loaded only once a definition is on screen, and absent on any failure.

const MAX_SYNONYMS = 12

export type ExtrasDeps = {
  fetch: typeof fetch
  cache: { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void> }
}

/** Earlier lists keep their order, so a late source never moves a word from under a finger. Words in `not` are left out. */
export function mergeSynonyms(not: string[], ...lists: string[][]): string[] {
  const seen = new Set(not.map((w) => w.toLowerCase()))
  const out: string[] = []
  for (const w of lists.flat()) {
    const key = w.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(w)
  }
  return out.slice(0, MAX_SYNONYMS)
}

/** An SVG path across `width` by `height`, zero at the bottom and the series' peak at the top; empty when there is nothing to draw. */
export function sparklinePath(values: number[], width: number, height: number): string {
  const max = Math.max(0, ...values)
  if (!max || values.length < 2) return ''
  const round = (n: number) => Math.round(n * 10) / 10
  // One unit of margin keeps the stroke from being cut off at the peak and the floor.
  return 'M' + values.map((v, i) => `${round((i / (values.length - 1)) * width)} ${round(height - 1 - (v / max) * (height - 2))}`).join('L')
}

export function createExtras(deps: ExtrasDeps) {
  const memo = new Map<string, unknown>()

  async function kept<T>(key: string, url: string, read: (json: unknown) => T | null): Promise<T | null> {
    if (memo.has(key)) return memo.get(key) as T
    try {
      // The store is a speed-up only: WebKit can leave it hanging, so a slow one reads as a miss.
      const stored = await Promise.race([deps.cache.get(key).catch(() => undefined), new Promise<undefined>((r) => setTimeout(r, 100))])
      if (stored !== undefined) {
        memo.set(key, stored)
        return stored as T
      }
      const r = await deps.fetch(url)
      const value = r.ok ? read(await r.json()) : null
      if (value !== null) {
        memo.set(key, value)
        void deps.cache.set(key, value).catch(() => undefined)
      }
      return value
    } catch {
      return null
    }
  }

  return {
    synonyms: (word: string) =>
      kept(`syn:${word}`, `https://api.datamuse.com/words?rel_syn=${encodeURIComponent(word)}&max=${MAX_SYNONYMS}`, (j) =>
        Array.isArray(j) ? (j as { word: string }[]).map((e) => e.word) : null,
      ),
    usage: (word: string) =>
      kept(`use:${word}`, `/api/ngram?word=${encodeURIComponent(word)}`, (j) => {
        const values = (j as { values?: unknown } | null)?.values
        return Array.isArray(values) ? (values as number[]) : null
      }),
  }
}
