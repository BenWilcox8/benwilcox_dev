import type { Definition } from './dictionary'

export type Entry = { word: string; sense: string; lookups: number; created: number; updated: number; deleted?: boolean }

type StoreName = 'entries' | 'defs' | 'outbox' | 'meta'
const STORES: StoreName[] = ['entries', 'defs', 'outbox', 'meta']

export type Db = {
  allEntries(): Promise<Entry[]>
  putEntry(e: Entry): Promise<void>
  getDef(word: string): Promise<Definition | undefined>
  putDef(word: string, d: Definition): Promise<void>
  outbox(): Promise<string[]>
  addOutbox(word: string): Promise<void>
  removeOutbox(word: string): Promise<void>
  getMeta<T>(key: string): Promise<T | undefined>
  setMeta(key: string, value: unknown): Promise<void>
}

const wrap = <T>(r: IDBRequest<T>) => new Promise<T>((ok, fail) => ((r.onsuccess = () => ok(r.result)), (r.onerror = () => fail(r.error ?? new Error('idb')))))

export async function openDb(name = 'words'): Promise<Db> {
  const idb = await new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open(name, 1)
    req.onupgradeneeded = () => {
      for (const s of STORES) req.result.createObjectStore(s, s === 'entries' ? { keyPath: 'word' } : undefined)
    }
    req.onsuccess = () => ok(req.result)
    req.onerror = () => fail(req.error ?? new Error('idb'))
  })
  const store = (s: StoreName, mode: IDBTransactionMode) => idb.transaction(s, mode).objectStore(s)
  return {
    allEntries: () => wrap(store('entries', 'readonly').getAll() as IDBRequest<Entry[]>),
    putEntry: async (e) => void (await wrap(store('entries', 'readwrite').put(e))),
    getDef: (w) => wrap(store('defs', 'readonly').get(w) as IDBRequest<Definition | undefined>),
    putDef: async (w, d) => void (await wrap(store('defs', 'readwrite').put(d, w))),
    outbox: () => wrap(store('outbox', 'readonly').getAllKeys() as IDBRequest<string[]>),
    addOutbox: async (w) => void (await wrap(store('outbox', 'readwrite').put(1, w))),
    removeOutbox: async (w) => void (await wrap(store('outbox', 'readwrite').delete(w))),
    getMeta: <T>(k: string) => wrap(store('meta', 'readonly').get(k) as IDBRequest<T | undefined>),
    setMeta: async (k, v) => void (await wrap(store('meta', 'readwrite').put(v, k))),
  }
}

/** A Db that lives only in memory, for when IndexedDB is unavailable or broken: the page still works, nothing is kept across opens. */
export function memoryDb(): Db {
  const entries = new Map<string, Entry>()
  const defs = new Map<string, Definition>()
  const outbox = new Set<string>()
  const meta = new Map<string, unknown>()
  return {
    allEntries: () => Promise.resolve([...entries.values()]),
    putEntry: (e) => (entries.set(e.word, e), Promise.resolve()),
    getDef: (w) => Promise.resolve(defs.get(w)),
    putDef: (w, d) => (defs.set(w, d), Promise.resolve()),
    outbox: () => Promise.resolve([...outbox]),
    addOutbox: (w) => (outbox.add(w), Promise.resolve()),
    removeOutbox: (w) => (outbox.delete(w), Promise.resolve()),
    getMeta: <T>(k: string) => Promise.resolve(meta.get(k) as T | undefined),
    setMeta: (k, v) => (meta.set(k, v), Promise.resolve()),
  }
}

/** Opens IndexedDB, giving up after a few seconds (WebKit can leave an open hanging) and falling back to memory. */
export async function openDbOrMemory(timeoutMs = 3000): Promise<Db> {
  try {
    return await Promise.race([openDb(), new Promise<never>((_, fail) => setTimeout(() => fail(new Error('IndexedDB open timed out')), timeoutMs))])
  } catch {
    return memoryDb()
  }
}
