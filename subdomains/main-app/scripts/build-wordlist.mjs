// Builds public/words/wordlist.txt: dictionary words ranked by frequency.
// Usage: node scripts/build-wordlist.mjs [count_1w.txt]
// Dictionary: the `word-list` package (MIT). Frequency: Peter Norvig's
// count_1w.txt (Google Web Trillion Word Corpus counts), downloaded when no
// path is given. Licenses are recorded in public/words/LICENSES.txt.
import { readFileSync, writeFileSync } from 'node:fs'

const MAX_WORDS = 140_000
// Words the plan requires, kept even when the frequency list has never seen them.
const SUPPLEMENT = ['verst', 'droshky', 'kopeck', 'phthisis', 'effrontery', 'magnanimity', 'scrutinised']
// The dictionary holds about 185,000 words the frequency list has never counted. They fill the
// slots up to this total: first plain forms (-ly, -ness, -s, -ed, -ing...) of words already kept,
// rarest stem first (a reader is likelier to meet unctuously than abstractedly), then any others in hash order.
const TARGET_TOTAL = 125_000
// A word can also be the base of a kept form: obsequy, from the kept obsequies.
const BASES = [['y', 'ies']]
const SUFFIXES = [['ly', ''], ['ies', 'y'], ['ily', 'y'], ['ness', ''], ['iness', 'y'], ['es', ''], ['s', ''], ['ied', 'y'], ['ed', ''], ['d', ''], ['ing', ''], ['er', ''], ['ers', ''], ['est', '']]
// Plural abstract nouns of rare words (sententiousnesses) are never what a reader looks up.
const SKIP = /(nesses|ities)$/
const MIN_LENGTH = 2

const freqText = process.argv[2]
  ? readFileSync(process.argv[2], 'utf8')
  : await (await fetch('https://norvig.com/ngrams/count_1w.txt')).text()

const count = new Map()
for (const line of freqText.split('\n')) {
  const [w, n] = line.split('\t')
  if (w && n) count.set(w, Number(n))
}

const dictionary = readFileSync('node_modules/word-list/words.txt', 'utf8').split('\n').filter((w) => /^[a-z]+$/.test(w) && w.length >= MIN_LENGTH)
const ranked = dictionary.filter((w) => count.has(w)).sort((a, b) => count.get(b) - count.get(a) || (a < b ? -1 : 1))
const hash = (w) => { let h = 2166136261; for (const c of w) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0 }
const kept = ranked.slice(0, MAX_WORDS)
const keptSet = new Set(kept)
for (const w of SUPPLEMENT) if (!keptSet.has(w)) { kept.push(w); keptSet.add(w) }
const stemRank = new Map(kept.map((w, i) => [w, i]))
const unlisted = dictionary.filter((w) => !count.has(w) && !keptSet.has(w) && !SKIP.test(w))
const formRank = (w) => {
  let best = Infinity
  for (const [suffix, repl] of SUFFIXES) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 3) best = Math.min(best, stemRank.get(w.slice(0, -suffix.length) + repl) ?? Infinity)
  }
  for (const [tail, plural] of BASES) {
    if (w.endsWith(tail) && w.length >= 4) best = Math.min(best, stemRank.get(w.slice(0, -tail.length) + plural) ?? Infinity)
  }
  return best
}
// Two passes, so a form of a form (sententiously from sententious from sententiousness) is reached.
const forms = []
let pending = unlisted
for (let pass = 0; pass < 2; pass++) {
  const next = []
  const found = []
  for (const w of pending) {
    const r = formRank(w)
    if (r < Infinity) found.push([w, r])
    else next.push(w)
  }
  found.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
  for (const [w, r] of found) {
    forms.push(w)
    stemRank.set(w, r)
  }
  pending = next
}
const formSet = new Set(forms)
const rest = unlisted.filter((w) => !formSet.has(w)).sort((a, b) => hash(a) - hash(b))
for (const w of [...forms, ...rest]) {
  if (kept.length >= TARGET_TOTAL) break
  kept.push(w)
  keptSet.add(w)
}

// One base-36 digit per word: z is the most frequent, about 5 steps per decade of rank. The rarest
// counted word gets 9 and every word without a count gets 3 (rank 999,999).
const bucket = (rank) => Math.max(0, 35 - Math.floor(Math.log10(rank + 1) * 5.4))
const rankOf = (w, i) => (count.has(w) ? i : 999_999)
const withBucket = kept.map((w, i) => [w, bucket(rankOf(w, i))]).sort((a, b) => (a[0] < b[0] ? -1 : 1))
writeFileSync('public/words/wordlist.txt', withBucket.map(([w, b]) => w + b.toString(36)).join('\n') + '\n')
console.log(`${withBucket.length} words`)
