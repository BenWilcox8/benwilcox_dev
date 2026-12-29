import type { Definition } from './dictionary'
import { sparklinePath } from './extras'

const node = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

/** Fills the body of the definition view. `def` null means both dictionaries missed. `extras` is kept below the senses across repaints. */
export function renderDefinition(root: HTMLElement, word: string, def: Definition | null | undefined, extras?: HTMLElement): void {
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
  if (extras) root.append(extras)
  root.append(node('p', 'credit', 'Wiktionary (CC BY-SA), through Datamuse and Free Dictionary'))
}

const SVG = 'http://www.w3.org/2000/svg'

function sparkline(word: string, path: string) {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 300 56')
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.setAttribute('role', 'img')
  svg.setAttribute('aria-label', `How often “${word}” appears in books, 1800 to 2022`)
  const line = document.createElementNS(SVG, 'path')
  line.setAttribute('d', path)
  // The box stretches to the screen's width; the stroke must not stretch with it.
  line.setAttribute('vector-effect', 'non-scaling-stroke')
  svg.append(line)
  return svg
}

/** Fills the block below a definition. A part with nothing to show leaves no heading behind. */
export function renderExtras(box: HTMLElement, word: string, { synonyms, usage }: { synonyms: string[]; usage: number[] }): void {
  box.className = 'extras'
  box.replaceChildren()
  if (synonyms.length) {
    const list = node('div', 'syns')
    for (const s of synonyms) {
      const b = node('button', undefined, s)
      b.type = 'button'
      b.dataset.syn = s
      list.append(b)
    }
    box.append(node('h2', undefined, 'Synonyms'), list)
  }
  const path = sparklinePath(usage, 300, 56)
  if (path) {
    const years = node('p', 'years')
    years.append(node('span', undefined, '1800'), node('span', undefined, 'Google Books'), node('span', undefined, '2022'))
    box.append(node('h2', undefined, 'Use in books'), sparkline(word, path), years)
  }
}
