import type { Db, Entry } from './db'

export type History = {
  record(word: string, sense: string): Promise<void>
  remove(word: string): Promise<Entry>
  restore(entry: Entry): Promise<void>
  /** Merges an entry read from the server; the newer `updated` wins. Returns whether it changed anything. */
  applyRemote(entry: Entry): Promise<boolean>
  page(offset: number, limit: number): Entry[]
  get(word: string): Entry | undefined
  words(): Set<string>
  size(): number
}

export async function createHistory(db: Db, now: () => number = Date.now): Promise<History> {
  const byWord = new Map((await db.allEntries()).map((e) => [e.word, e]))
  let sorted: Entry[] | undefined
  const live = () => (sorted ??= [...byWord.values()].filter((e) => !e.deleted).sort((a, b) => b.updated - a.updated))

  // A single clock that never repeats, so two changes in one millisecond keep their order.
  let last = 0
  const tick = () => (last = Math.max(now(), last + 1))

  const save = async (e: Entry, queue: boolean) => {
    byWord.set(e.word, e)
    sorted = undefined
    await db.putEntry(e)
    if (queue) await db.addOutbox(e.word)
  }

  return {
    async record(word, sense) {
      const prev = byWord.get(word)
      const t = tick()
      await save({ word, sense, lookups: prev && !prev.deleted ? prev.lookups + 1 : 1, created: prev && !prev.deleted ? prev.created : t, updated: t }, true)
    },
    async remove(word) {
      const prev = byWord.get(word)!
      await save({ ...prev, deleted: true, updated: tick() }, true)
      return prev
    },
    async restore(entry) {
      // Restamped, not given back its old time, so the other devices see the undelete as newer than the delete.
      await save({ ...entry, updated: tick() }, true)
    },
    async applyRemote(entry) {
      const prev = byWord.get(entry.word)
      if (prev && prev.updated >= entry.updated) return false
      await save(entry, false)
      return true
    },
    page: (offset, limit) => live().slice(offset, offset + limit),
    get: (w) => byWord.get(w),
    words: () => new Set(live().map((e) => e.word)),
    size: () => live().length,
  }
}
