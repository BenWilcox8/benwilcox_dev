import './words.css'
import { openDbOrMemory } from './db'
import { createLookup, type Definition } from './dictionary'
import { createExtras, mergeSynonyms } from './extras'
import { createAuth, createRemote } from './firebase'
import { createHistory, type History } from './history'
import { createList } from './list'
import { renderDefinition, renderExtras } from './render'
import { mergeSuggestions } from './suggest'
import type { Out } from './suggest.worker'
import { createSync } from './sync'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const input = $<HTMLInputElement>('q')
const suggEl = $('sugg')
const histEl = $('hist')
const defEl = $('def')
const toast = $('toast')
const signBtn = $('sign')
const syncState = $('sync-state')
const dialog = $<HTMLDialogElement>('signin')

const cfg = { apiKey: String(import.meta.env.VITE_FIREBASE_API_KEY ?? ''), projectId: String(import.meta.env.VITE_FIREBASE_PROJECT_ID ?? '') }

async function start() {
  // The box and the worker come up first and need no storage, so a slow or broken IndexedDB cannot stop typing.
  const state: { history?: History } = {}
  const memo = new Map<string, Definition>()
  let dbPromise: ReturnType<typeof openDbOrMemory> | undefined
  const getDb = () => (dbPromise ??= openDbOrMemory())
  const dictionary = createLookup({
    fetch: (...a) => fetch(...a),
    cache: {
      get: async (w) => memo.get(w) ?? (await getDb()).getDef(w),
      set: async (w, d) => {
        memo.set(w, d)
        await (await getDb()).putDef(w, d)
      },
    },
    now: Date.now,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  })
  const lookup = dictionary.lookup
  const extras = createExtras({
    fetch: (...a) => fetch(...a),
    cache: { get: async (k) => (await getDb()).getMeta(k), set: async (k, v) => (await getDb()).setMeta(k, v) },
  })

  const worker = new Worker(new URL('./suggest.worker.ts', import.meta.url), { type: 'module' })
  let ready = false
  let queryId = 0
  let shown: string[] = []
  let local: string[] = []
  let prefetchTimer = 0
  let fallbackTimer = 0
  worker.onmessage = (ev: MessageEvent<Out>) => {
    const m = ev.data
    if (m.type === 'ready') {
      ready = true
      if (input.value.trim()) ask()
    } else if (m.id === queryId) {
      performance.measure('suggest-worker', { start: 0, duration: m.ms })
      local = m.words
      showSuggestions(local)
      // Datamuse also answers when the list found under five, or does not hold the word as typed.
      if (m.words.length < 5 || m.words[0] !== input.value.trim().toLowerCase()) scheduleFallback(queryId)
    }
  }
  worker.postMessage({ type: 'init', url: '/words/wordlist.txt' })
  const historyWords = () => (state.history ? [...state.history.words()] : [])

  const ask = () => {
    const q = input.value.trim()
    queryId++
    clearTimeout(prefetchTimer)
    clearTimeout(fallbackTimer)
    local = []
    if (!q) return showSuggestions([])
    if (ready) worker.postMessage({ type: 'q', id: queryId, q })
    else {
      // Until the list arrives only this keystroke's Datamuse rows show, never the last keystroke's.
      showSuggestions([])
      scheduleFallback(queryId)
    }
  }

  const scheduleFallback = (id: number) => {
    clearTimeout(fallbackTimer)
    fallbackTimer = window.setTimeout(() => void fallback(input.value, id), 120)
  }
  async function fallback(q: string, id: number) {
    try {
      const r = await fetch(`https://api.datamuse.com/sug?s=${encodeURIComponent(q.trim())}&max=5`)
      const words = ((await r.json()) as { word: string }[]).map((x) => x.word).filter((w) => /^[a-z]+$/.test(w))
      if (id !== queryId) return
      showSuggestions(mergeSuggestions(q, local, words))
    } catch {
      /* Offline: the local list's answer stays. */
    }
  }

  function showSuggestions(words: string[]) {
    shown = words
    suggEl.hidden = words.length === 0 && !input.value.trim()
    histEl.hidden = !!input.value.trim()
    $('empty').hidden = !!input.value.trim() || (state.history?.size() ?? 0) > 0
    const q = input.value.trim().toLowerCase()
    suggEl.replaceChildren(
      ...words.map((w) => {
        const li = document.createElement('li')
        const b = document.createElement('button')
        b.type = 'button'
        b.dataset.word = w
        if (w.startsWith(q)) {
          const strong = document.createElement('b')
          strong.textContent = q
          b.append(strong, w.slice(q.length))
        } else b.textContent = w
        li.append(b)
        return li
      }),
    )
    clearTimeout(prefetchTimer)
    if (words[0]) prefetchTimer = window.setTimeout(() => void dictionary.prefetch(words[0]), 150)
  }

  // Opening a word needs no storage: it shows and looks up at once, and the history catches up when the store is open.
  let refreshList = () => undefined as void
  let setReady!: (r: { hist: History; sync: ReturnType<typeof createSync> }) => void
  const store = new Promise<{ hist: History; sync: ReturnType<typeof createSync> }>((r) => (setReady = r))
  // The definition view: grows from the page with a view transition where Safari has one, else a short transform and fade.
  let current = ''
  let closing = false
  /** Definitions stacked above the page the reader came from: a synonym adds one. */
  const depth = () => (window.history.state as { depth?: number } | null)?.depth ?? 0
  /** Resolves once the view has finished arriving. */
  const present = (fn: () => void): Promise<unknown> => {
    if (document.startViewTransition) return document.startViewTransition(fn).finished.catch(() => undefined)
    fn()
    defEl.classList.add('enter')
    return Promise.resolve()
  }
  // Nothing below the definition is asked for until it is on screen.
  function addExtras(word: string, box: HTMLElement) {
    const data = { synonyms: [] as string[], usage: [] as number[] }
    let free: string[] = []
    let related: string[] = []
    let base = word
    const paint = () => {
      data.synonyms = mergeSynonyms([word, base], data.synonyms, free, related)
      renderExtras(box, word, data)
    }
    let onScreen = false
    let waiting = false
    let asked = ''
    // A late answer can name the base form of an inflected word; its synonyms then replace the ones shown.
    const askSynonyms = () => {
      if (asked === base) return
      const of = (asked = base)
      void extras.synonyms(of).then((s) => {
        if (of !== base) return
        related = s ?? []
        paint()
      })
    }
    return (def: Definition, shown: Promise<unknown>) => {
      free = def.synonyms ?? []
      if (def.baseOf && def.baseOf !== base) {
        base = def.baseOf
        data.synonyms = []
        related = []
      }
      if (onScreen) {
        paint()
        return askSynonyms()
      }
      if (waiting) return
      waiting = true
      void shown
        .then(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))))
        .then(() => {
          if (current !== word) return
          onScreen = true
          paint()
          askSynonyms()
          void extras.usage(word).then((u) => {
            data.usage = u ?? []
            paint()
          })
        })
    }
  }
  function openWord(raw: string, fromUrl = false) {
    const word = raw.trim().toLowerCase()
    if (!word) return
    performance.mark('open-start')
    current = word
    if (!fromUrl) {
      history_push(word)
    }
    // A view transition runs its callback a frame or more later, so it draws the newest answer, not the empty view.
    let latest: Definition | null | undefined
    const box = document.createElement('div')
    const load = addExtras(word, box)
    const shown = present(() => {
      defEl.hidden = false
      defEl.scrollTop = 0
      if (current === word) renderDefinition(defEl, word, latest, box)
    })
    const paint = (d: Definition | null | undefined) => {
      if (current !== word) return
      latest = d
      renderDefinition(defEl, word, d, box)
      if (d) {
        performance.measure('open-to-definition', 'open-start')
        load(d, shown)
      }
    }
    void lookup(word, paint).then((d) => {
      paint(d)
      if (d) {
        const first = d.senses[0]
        void store.then(({ hist, sync }) =>
          hist.record(word, first ? first.text : '').catch(() => undefined).then(() => {
            refreshList()
            void sync.run().then(refreshList)
          }),
        )
      }
    })
  }
  const history_push = (word: string) => {
    window.history.pushState({ w: word, depth: depth() + 1 }, '', `?w=${encodeURIComponent(word)}`)
  }
  const hide = () => {
    current = ''
    defEl.hidden = true
    defEl.classList.remove('enter')
    input.value = ''
    ask()
    histEl.hidden = false
    refreshList()
  }
  // Close leaves every stacked definition at once; the back gesture steps through them one by one.
  function closeView() {
    // go() lands a moment later, and a second tap must not travel back again.
    if (closing) return
    const stacked = depth()
    if (stacked) {
      closing = true
      window.history.go(-stacked)
    } else {
      hide()
      window.history.replaceState(null, '', location.pathname)
    }
  }
  const synonymAt = (ev: Event) => (ev.target as HTMLElement).closest<HTMLElement>('[data-syn]')?.dataset.syn
  defEl.addEventListener('pointerdown', (ev) => {
    const w = synonymAt(ev)
    if (w) void dictionary.prefetch(w)
  })
  defEl.addEventListener('click', (ev) => {
    const w = synonymAt(ev)
    if (w) openWord(w)
    else if ((ev.target as HTMLElement).closest('.close')) closeView()
  })
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && !defEl.hidden) closeView()
  })
  window.addEventListener('popstate', () => {
    const w = closing ? null : new URLSearchParams(location.search).get('w')
    // A page first opened on a word has that word under its synonyms; closing still ends on the list.
    if (closing) window.history.replaceState(null, '', location.pathname)
    closing = false
    if (w) openWord(w, true)
    else hide()
  })

  input.addEventListener('input', ask)
  suggEl.addEventListener('pointerdown', (ev) => {
    const w = (ev.target as HTMLElement).closest<HTMLElement>('button')?.dataset.word
    if (w) void dictionary.prefetch(w)
  })
  suggEl.addEventListener('click', (ev) => {
    const w = (ev.target as HTMLElement).closest<HTMLElement>('button')?.dataset.word
    if (w) openWord(w)
  })
  $('form').addEventListener('submit', (ev) => {
    ev.preventDefault()
    const typed = input.value.trim().toLowerCase()
    const w = shown[0] ?? typed
    if (w) openWord(w)
  })
  if (new URLSearchParams(location.search).get('w') === null) input.focus()

  const db = await getDb()
  const hist = await createHistory(db)
  state.history = hist
  const auth = createAuth(cfg, (...a) => fetch(...a), localStorage)
  const sync = createSync({ db, history: hist, remote: createRemote(cfg, auth, (...a) => fetch(...a)) })

  const list = createList(histEl, hist, {
    open: (w) => openWord(w),
    remove: (w) => void removeWord(w),
    prefetch: (w) => void dictionary.prefetch(w),
  })
  refreshList = () => {
    list.refresh()
    $('empty').hidden = hist.size() > 0
    worker.postMessage({ type: 'history', words: historyWords() })
  }

  // Deleting shows Undo for five seconds.
  let undoTimer = 0
  async function removeWord(word: string) {
    const entry = await hist.remove(word)
    refreshList()
    toast.replaceChildren()
    const msg = Object.assign(document.createElement('span'), { textContent: `Deleted ${word}` })
    const undo = Object.assign(document.createElement('button'), { type: 'button', id: 'undo', textContent: 'Undo' })
    undo.addEventListener('click', () => {
      clearTimeout(undoTimer)
      toast.hidden = true
      void hist.restore(entry).then(() => {
        refreshList()
        void sync.run().then(refreshList)
      })
    })
    toast.append(msg, undo)
    toast.hidden = false
    clearTimeout(undoTimer)
    undoTimer = window.setTimeout(() => {
      toast.hidden = true
      void sync.run()
    }, 5000)
  }

  // Sign-in is optional: lookups and history work on the phone without it.
  const paintAuth = () => {
    const u = auth.user()
    signBtn.textContent = u ? 'Sign out' : 'Sign in to sync'
    syncState.textContent = u ? 'Synced as ' + u.email : 'History is kept on this phone'
  }
  signBtn.addEventListener('click', () => {
    if (auth.user()) {
      auth.signOut()
      paintAuth()
    } else dialog.showModal()
  })
  $('signin-cancel').addEventListener('click', () => dialog.close())
  $('signin-form').addEventListener('submit', (ev) => {
    ev.preventDefault()
    const err = $('signin-error')
    err.hidden = true
    auth
      .signIn($<HTMLInputElement>('email').value, $<HTMLInputElement>('password').value)
      .then(() => {
        $<HTMLInputElement>('password').value = ''
        dialog.close()
        paintAuth()
        return sync.run().then(refreshList)
      })
      .catch(() => {
        err.textContent = 'Could not sign in.'
        err.hidden = false
      })
  })
  paintAuth()

  const syncNow = () => void sync.run().then(refreshList)
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && syncNow())
  window.addEventListener('online', syncNow)

  setReady({ hist, sync })
  refreshList()
  const w = new URLSearchParams(location.search).get('w')
  if (w) openWord(w, true)
  else input.focus()
  syncNow()
}

void start()

if ('serviceWorker' in navigator) {
  addEventListener('load', () => void navigator.serviceWorker.register('/words/sw.js', { scope: '/words/' }))
}
