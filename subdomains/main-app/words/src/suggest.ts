export type Index = {
  words: string[]
  /** Frequency bucket per word: 35 most frequent, 9 the rarest counted word, 3 any word without a count. */
  buckets: Uint8Array
  /** First index of each first letter a-z, plus the end: letterStart[26] === words.length. */
  letterStart: Int32Array
}

export const SUGGESTION_COUNT = 5

/** Parses wordlist.txt: alphabetical lines of `word` + one base-36 bucket digit. */
export function buildIndex(text: string): Index {
  const lines = text.split('\n').filter(Boolean)
  const words = new Array<string>(lines.length)
  const buckets = new Uint8Array(lines.length)
  const letterStart = new Int32Array(27).fill(lines.length)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    words[i] = line.slice(0, -1)
    buckets[i] = parseInt(line[line.length - 1], 36)
    const letter = line.charCodeAt(0) - 97
    if (i === 0 || lines[i - 1].charCodeAt(0) !== line.charCodeAt(0)) letterStart[letter] = i
  }
  for (let l = 25; l >= 0; l--) letterStart[l] = Math.min(letterStart[l], letterStart[l + 1])
  return { words, buckets, letterStart }
}

function lowerBound(words: string[], target: string, lo = 0, hi = words.length): number {
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (words[mid] < target) lo = mid + 1
    else hi = mid
  }
  return lo
}

const INF = 99
const MAX_QUERY = 40
const rowA = new Int32Array(MAX_QUERY + 8)
const rowB = new Int32Array(MAX_QUERY + 8)

/**
 * Edit distance between q and the closest prefix of w (so a word with q typed
 * slightly wrong, or typed in full, both count), or d + 1 once it must exceed d.
 * Only the 2d+1 cells either side of the diagonal can hold a value of d or
 * less, and the two rows are reused, so a scan of thousands of words allocates nothing.
 */
function prefixDistance(q: string, w: string, d: number): number {
  const n = q.length
  const m = w.length
  if (m < n - d) return d + 1
  let prev = rowA
  let cur = rowB
  for (let j = 0; j <= d; j++) prev[j] = j
  prev[d + 1] = INF
  for (let i = 1; i <= n; i++) {
    const lo = Math.max(0, i - d)
    const hi = Math.min(m, i + d)
    const qc = q.charCodeAt(i - 1)
    if (lo > 0) cur[lo - 1] = INF
    let rowMin = INF
    for (let j = lo; j <= hi; j++) {
      let v = prev[j] + 1
      if (j > 0) {
        if (cur[j - 1] + 1 < v) v = cur[j - 1] + 1
        const sub = prev[j - 1] + (qc === w.charCodeAt(j - 1) ? 0 : 1)
        if (sub < v) v = sub
      }
      cur[j] = v
      if (v < rowMin) rowMin = v
    }
    cur[hi + 1] = INF
    if (rowMin > d) return d + 1
    const t = prev
    prev = cur
    cur = t
  }
  let best = INF
  for (let j = Math.max(0, n - d); j <= Math.min(m, n + d); j++) if (prev[j] < best) best = prev[j]
  return Math.min(best, d + 1)
}

/** The five best (score, id) pairs seen, best first; ties go to the smaller id. */
function topFive() {
  const scores: number[] = []
  const ids: number[] = []
  return {
    offer(score: number, id: number) {
      if (scores.length === SUGGESTION_COUNT && score <= scores[SUGGESTION_COUNT - 1]) return
      let k = scores.length
      while (k > 0 && scores[k - 1] < score) k--
      scores.splice(k, 0, score)
      ids.splice(k, 0, id)
      if (scores.length > SUGGESTION_COUNT) {
        scores.pop()
        ids.pop()
      }
    },
    ids: () => ids,
  }
}

/**
 * Up to five words for what has been typed: the exact word, then words that start
 * with it by frequency, then near-misses (one wrong letter, two from six letters).
 * Words in `history` rank above others within each group.
 */
export function suggest(index: Index, typed: string, history: ReadonlySet<string> = new Set()): string[] {
  const q = typed.toLowerCase().replace(/[^a-z]/g, '')
  if (!q) return []
  const { words, buckets, letterStart } = index
  const out: number[] = []
  const seen = new Set<number>()
  const add = (ids: number[]) => {
    for (const id of ids) {
      if (out.length < SUGGESTION_COUNT && !seen.has(id)) {
        seen.add(id)
        out.push(id)
      }
    }
  }
  const rank = (id: number) => (history.has(words[id]) ? 40 : 0) + buckets[id]

  const lo = lowerBound(words, q)
  if (words[lo] === q) add([lo])

  const hi = lowerBound(words, q + '{', lo)
  const prefixed = topFive()
  for (let i = lo; i < hi; i++) prefixed.offer(rank(i) * 100 - words[i].length, i)
  add(prefixed.ids())

  const d = q.length >= 6 ? 2 : q.length >= 3 ? 1 : 0
  if (out.length < SUGGESTION_COUNT && d > 0) {
    const first = q.charCodeAt(0) - 97
    const near = topFive()
    const typedCapped = q.slice(0, MAX_QUERY)
    for (let i = letterStart[first]; i < letterStart[first + 1]; i++) {
      if (seen.has(i)) continue
      const w = words[i]
      const dist = prefixDistance(typedCapped, w, d)
      if (dist <= d) near.offer((d + 1 - dist) * 100000 + rank(i) * 100 - Math.abs(w.length - q.length), i)
    }
    add(near.ids())
  }
  return out.map((id) => words[id])
}

/** Local rows and Datamuse rows for the same typed text: the exact word first (Search opens the first row), then local, then Datamuse, five at most. */
export function mergeSuggestions(typed: string, local: string[], remote: string[]): string[] {
  const q = typed.trim().toLowerCase()
  const exact = remote.includes(q) || local.includes(q) ? [q] : []
  return [...new Set([...exact, ...local, ...remote])].slice(0, SUGGESTION_COUNT)
}
