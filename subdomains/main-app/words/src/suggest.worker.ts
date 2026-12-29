import { buildIndex, suggest, type Index } from './suggest'

type In = { type: 'init'; url: string } | { type: 'history'; words: string[] } | { type: 'q'; id: number; q: string }
export type Out = { type: 'ready' } | { type: 'result'; id: number; words: string[]; ms: number }

let index: Index | undefined
let history = new Set<string>()
const post = (m: Out) => postMessage(m)

onmessage = async (ev: MessageEvent<In>) => {
  const m = ev.data
  if (m.type === 'history') history = new Set(m.words)
  else if (m.type === 'init') {
    index = buildIndex(await (await fetch(m.url)).text())
    post({ type: 'ready' })
  } else if (index) {
    const t = performance.now()
    post({ type: 'result', id: m.id, words: suggest(index, m.q, history), ms: performance.now() - t })
  }
}
