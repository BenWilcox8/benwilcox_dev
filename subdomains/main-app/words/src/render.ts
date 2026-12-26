import type { Definition } from './dictionary'

const node = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

/** Fills the body of the definition view. `def` null means both dictionaries missed. */
export function renderDefinition(root: HTMLElement, word: string, def: Definition | null | undefined): void {
  const close = node('button', 'close', '×')
  close.type = 'button'
  close.setAttribute('aria-label', 'Close')
  const meta = node('p', 'meta', def?.baseOf ? `form of ${def.baseOf}` : def?.pron ?? '')
  root.replaceChildren(close, node('h1', undefined, word), meta)
  if (def === undefined) return
  if (!def) {
    const p = node('p', 'muted', 'No definition found. ')
    const a = node('a', undefined, 'Try Wiktionary')
    a.href = `https://en.wiktionary.org/wiki/${encodeURIComponent(word)}`
    p.append(a)
    root.append(p)
    return
  }
  let ol: HTMLOListElement | undefined
  let pos = ''
  for (const s of def.senses) {
    if (s.pos !== pos || !ol) {
      pos = s.pos
      root.append(node('p', 'pos', pos))
      ol = node('ol')
      root.append(ol)
    }
    const li = node('li')
    if (s.label) li.append(node('span', 'lab', s.label), ' ')
    li.append(s.text)
    if (s.example) li.append(node('p', 'ex', s.example))
    ol.append(li)
  }
  root.append(node('p', 'credit', 'Wiktionary (CC BY-SA), through Datamuse and Free Dictionary'))
}
