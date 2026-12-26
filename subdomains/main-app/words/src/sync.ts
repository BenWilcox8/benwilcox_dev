import type { Db } from './db'
import type { Remote } from './firebase'
import type { History } from './history'

export type Sync = { flush(): Promise<void>; pull(): Promise<void>; run(): Promise<void> }

export function createSync({ db, history, remote }: { db: Db; history: History; remote: Remote }): Sync {
  async function flush() {
    if (!remote.signedIn()) return
    for (const word of await db.outbox()) {
      const sent = history.get(word)
      if (!sent) {
        await db.removeOutbox(word)
        continue
      }
      try {
        await remote.put(sent)
      } catch {
        return
      }
      // A lookup or delete that landed during the send has a newer stamp and stays queued.
      if (history.get(word)?.updated === sent.updated) await db.removeOutbox(word)
    }
  }

  async function pull() {
    if (!remote.signedIn()) return
    const cursor = (await db.getMeta<number>('cursor')) ?? 0
    let max = cursor
    try {
      for (const e of await remote.since(cursor)) {
        await history.applyRemote(e)
        max = Math.max(max, e.updated)
      }
    } catch {
      return
    }
    if (max > cursor) await db.setMeta('cursor', max)
  }

  return { flush, pull, async run() { await flush(); await pull() } }
}
