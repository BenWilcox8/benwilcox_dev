import type { Entry } from './db'
import { axisLock, swipeOutcome } from './swipe'

export const ROW_HEIGHT = 42
export const PAGE = 50
const BUFFER = 6

export function visibleRange({ scrollTop, viewport, rowHeight, total, buffer }: { scrollTop: number; viewport: number; rowHeight: number; total: number; buffer: number }): [number, number] {
  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - buffer)
  const last = Math.min(total, Math.floor(scrollTop / rowHeight) + Math.ceil(viewport / rowHeight) + buffer)
  return [Math.min(first, last), last]
}

export type ListSource = { page(offset: number, limit: number): Entry[]; size(): number }
export type ListHandlers = { open(word: string): void; remove(word: string): void; prefetch(word: string): void }

/** The history list: renders only the rows near the screen and loads 50 more as the end nears. */
export function createList(root: HTMLElement, source: ListSource, on: ListHandlers) {
  let loaded: Entry[] = []
  const rows = new Map<number, HTMLElement>()
  let frame = 0
  let swiped = false

  const rowEl = (e: Entry, i: number) => {
    const li = document.createElement('li')
    li.className = 'row'
    li.dataset.word = e.word
    li.style.transform = `translateY(${i * ROW_HEIGHT}px)`
    const del = Object.assign(document.createElement('div'), { className: 'del', textContent: 'Delete' })
    const inner = document.createElement('div')
    inner.className = 'in'
    const w = Object.assign(document.createElement('span'), { className: 'w', textContent: e.word })
    const s = Object.assign(document.createElement('span'), { className: 's', textContent: e.sense })
    inner.append(w, s)
    li.append(del, inner)
    return li
  }

  function paint() {
    frame = 0
    const top = root.getBoundingClientRect().top + window.scrollY
    const [from, to] = visibleRange({ scrollTop: window.scrollY - top, viewport: window.innerHeight, rowHeight: ROW_HEIGHT, total: loaded.length, buffer: BUFFER })
    for (const [i, el] of rows) {
      if (i < from || i >= to) {
        el.remove()
        rows.delete(i)
      }
    }
    for (let i = from; i < to; i++) {
      if (!rows.has(i)) {
        const el = rowEl(loaded[i], i)
        rows.set(i, el)
        root.append(el)
      }
    }
    if (to >= loaded.length - BUFFER && loaded.length < source.size()) {
      loaded = loaded.concat(source.page(loaded.length, PAGE))
      root.style.height = `${loaded.length * ROW_HEIGHT}px`
      schedule()
    }
  }
  const schedule = () => { frame ||= requestAnimationFrame(paint) }

  /** Rebuilds from the first page, keeping as many rows loaded as were before. */
  function refresh() {
    const keep = Math.max(PAGE, loaded.length)
    loaded = source.page(0, keep)
    root.replaceChildren()
    rows.clear()
    root.style.height = `${loaded.length * ROW_HEIGHT}px`
    paint()
  }

  window.addEventListener('scroll', schedule, { passive: true })
  window.addEventListener('resize', schedule)

  let start: { x: number; y: number; t: number; el: HTMLElement; inner: HTMLElement; lock?: 'x' | 'y' } | undefined
  root.addEventListener('pointerdown', (ev) => {
    const el = (ev.target as HTMLElement).closest<HTMLElement>('.row')
    if (!el) return
    swiped = false
    start = { x: ev.clientX, y: ev.clientY, t: ev.timeStamp, el, inner: el.querySelector<HTMLElement>('.in')! }
    on.prefetch(el.dataset.word!)
  })
  root.addEventListener('pointermove', (ev) => {
    if (!start) return
    const dx = ev.clientX - start.x
    start.lock ??= axisLock(dx, ev.clientY - start.y)
    if (start.lock !== 'x') return
    if (!swiped) root.setPointerCapture(ev.pointerId)
    swiped = true
    start.inner.style.transition = 'none'
    start.inner.style.transform = `translateX(${Math.min(0, dx)}px)`
  })
  const end = (ev: PointerEvent, cancelled: boolean) => {
    const s = start
    start = undefined
    if (!s || !swiped || s.lock !== 'x') return
    const dx = ev.clientX - s.x
    const out = cancelled ? 'cancel' : swipeOutcome({ dx, dt: ev.timeStamp - s.t, width: s.el.clientWidth })
    s.inner.style.transition = 'transform 160ms ease-out'
    if (out === 'delete') {
      s.inner.style.transform = 'translateX(-100%)'
      window.setTimeout(() => on.remove(s.el.dataset.word!), 140)
    } else {
      s.inner.style.transform = ''
    }
  }
  root.addEventListener('pointerup', (ev) => end(ev, false))
  root.addEventListener('pointercancel', (ev) => end(ev, true))
  root.addEventListener('click', (ev) => {
    const el = (ev.target as HTMLElement).closest<HTMLElement>('.row')
    if (el && !swiped) on.open(el.dataset.word!)
    swiped = false
  })

  return { refresh }
}
