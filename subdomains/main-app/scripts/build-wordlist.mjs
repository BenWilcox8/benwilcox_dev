// Builds public/words/wordlist.txt: dictionary words ranked by frequency.
// Usage: node scripts/build-wordlist.mjs [count_1w.txt]
// Dictionary: the `word-list` package (MIT). Frequency: Peter Norvig's
// count_1w.txt (Google Web Trillion Word Corpus counts), downloaded when no
// path is given. Licenses are recorded in public/words/LICENSES.txt.
import { readFileSync, writeFileSync } from 'node:fs'

const MAX_WORDS = 140_000
// Words the plan requires, kept even when the frequency list has never seen them.
const SUPPLEMENT = ['verst', 'droshky', 'kopeck', 'phthisis', 'effrontery', 'magnanimity', 'scrutinised']
// Dictionary words with no frequency are rare; keep a spread of them (ordered by a
// string hash so the choice is unbiased by spelling) up to this total.
const TARGET_TOTAL = 115_000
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
const unlisted = dictionary.filter((w) => !count.has(w)).sort((a, b) => hash(a) - hash(b))
const kept = ranked.slice(0, MAX_WORDS)
const keptSet = new Set(kept)
for (const w of SUPPLEMENT) if (!keptSet.has(w)) { kept.push(w); keptSet.add(w) }
for (const w of unlisted) { if (kept.length >= TARGET_TOTAL) break; if (!keptSet.has(w)) { kept.push(w); keptSet.add(w) } }

// One base-36 digit per word: z is the most frequent, 0 the rarest or unranked, about 5 steps per decade of rank.
const bucket = (rank) => Math.max(0, 35 - Math.floor(Math.log10(rank + 1) * 5.4))
const rankOf = (w, i) => (count.has(w) ? i : 999_999)
const withBucket = kept.map((w, i) => [w, bucket(rankOf(w, i))]).sort((a, b) => (a[0] < b[0] ? -1 : 1))
writeFileSync('public/words/wordlist.txt', withBucket.map(([w, b]) => w + b.toString(36)).join('\n') + '\n')
console.log(`${withBucket.length} words`)
