import type { Db } from './db'
import type { Remote } from './firebase'
import type { History } from './history'

const EPOCH = '1970-01-01T00:00:00Z'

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
    const cursor = (await db.getMeta<string>('syncCursor')) ?? EPOCH
    try {
      const got = await remote.since(cursor)
      for (const e of got.entries) await history.applyRemote(e)
      if (got.cursor !== cursor) await db.setMeta('syncCursor', got.cursor)
    } catch {
      /* Offline or signed out: the next run asks again from the same cursor. */
    }
  }

  return { flush, pull, async run() { await flush(); await pull() } }
}
