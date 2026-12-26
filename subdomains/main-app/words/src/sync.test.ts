import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, test } from 'vitest'
import { openDb, type Db, type Entry } from './db'
import { createAuth, createRemote, entryFromDoc, entryToFields, type Auth } from './firebase'
import { createHistory, type History } from './history'
import { createSync } from './sync'

// A stand-in for the Firebase Auth and Firestore REST APIs, shaped like their documented requests and answers.
function fakeServer(owner = { uid: 'uid-1', email: 'me@example.com', password: 'pw' }) {
  const docs = new Map<string, { fields: Record<string, unknown> }>()
  let serverClock = 0
  const queries: string[] = []
  const stamp = () => `2026-12-26T21:00:00.${String(++serverClock).padStart(6, '0')}Z`
  const log: string[] = []
  let offline = false
  let tokenSeq = 0
  const reply = (status: number, body: unknown) => Promise.resolve({ ok: status < 300, status, json: () => Promise.resolve(body) })
  const fetchFn = (url: string, init?: RequestInit) => {
    if (offline) return Promise.reject(new TypeError('Failed to fetch'))
    const body = init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : {}
    log.push(`${init?.method ?? 'GET'} ${url.replace(/\?.*/, '')}`)
    if (url.includes('accounts:signInWithPassword')) {
      if (body.email !== owner.email || body.password !== owner.password) return reply(400, { error: { message: 'INVALID_LOGIN_CREDENTIALS' } })
      return reply(200, { idToken: `id-${++tokenSeq}`, refreshToken: 'refresh-1', localId: owner.uid, email: owner.email, expiresIn: '3600' })
    }
    if (url.includes('/v1/token')) return reply(200, { id_token: `id-${++tokenSeq}`, refresh_token: 'refresh-1', user_id: owner.uid, expires_in: '3600' })
    const headers = init?.headers as Record<string, string>
    if (!(headers?.Authorization ?? '').startsWith('Bearer id-')) return reply(401, {})
    const base = `/documents/words/${owner.uid}`
    if (url.endsWith('/documents:commit')) {
      const w = (body.writes as { update: { name: string; fields: Record<string, unknown> }; updateTransforms: { fieldPath: string; setToServerValue: string }[] }[])[0]
      if (!w.update.name.includes(base + '/entries/')) return reply(403, {})
      const fields = { ...w.update.fields }
      for (const tr of w.updateTransforms) if (tr.setToServerValue === 'REQUEST_TIME') fields[tr.fieldPath] = { timestampValue: stamp() }
      docs.set(decodeURIComponent(w.update.name.split('/entries/')[1]), { fields })
      return reply(200, { writeResults: [{}] })
    }
    if (url.includes(`${base}:runQuery`)) {
      const q = (body.structuredQuery as { where: { fieldFilter: { field: { fieldPath: string }; value: { timestampValue: string } } } }).where.fieldFilter
      expect(q.field.fieldPath).toBe('synced')
      queries.push(q.value.timestampValue)
      const at = (d: { fields: Record<string, unknown> }) => (d.fields.synced as { timestampValue: string }).timestampValue
      const rows = [...docs.entries()]
        .filter(([, d]) => at(d) > q.value.timestampValue)
        .sort((a, b) => (at(a[1]) < at(b[1]) ? -1 : 1))
        .map(([id, d]) => ({ document: { name: `projects/p/databases/(default)${base}/entries/${id}`, fields: d.fields } }))
      return reply(200, rows.length ? rows : [{ readTime: 'now' }])
    }
    return reply(404, {})
  }
  return { fetch: fetchFn as unknown as typeof fetch, docs, log, queries, putDirect: (word: string, fields: Record<string, unknown>) => docs.set(word, { fields: { ...fields, synced: { timestampValue: stamp() } } }), setOffline: (v: boolean) => (offline = v), owner }
}

const cfg = { apiKey: 'k', projectId: 'p' }
const memStorage = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
}

let n = 0
let db: Db
let h: History
let clock: number
let server: ReturnType<typeof fakeServer>
let auth: Auth

beforeEach(async () => {
  clock = 1000
  db = await openDb(`t${++n}`)
  h = await createHistory(db, () => clock++)
  server = fakeServer()
  auth = createAuth(cfg, server.fetch, memStorage(), () => 0)
})

const sync = () => createSync({ db, history: h, remote: createRemote(cfg, auth, server.fetch) })

describe('firebase fields', () => {
  test('an entry survives the trip to Firestore fields and back', () => {
    const e: Entry = { word: 'verst', sense: 'A Russian unit.', lookups: 3, created: 5, updated: 9, deleted: true }
    expect(entryToFields(e).lookups).toEqual({ integerValue: '3' })
    expect(entryFromDoc({ name: 'x/entries/verst', fields: entryToFields(e) })).toEqual(e)
  })
})

describe('sign-in', () => {
  test('signs in with email and password and refuses a wrong password', async () => {
    await expect(auth.signIn('me@example.com', 'nope')).rejects.toThrow()
    expect(auth.user()).toBeNull()
    await auth.signIn('me@example.com', 'pw')
    expect(auth.user()?.uid).toBe('uid-1')
  })
})

describe('sync', () => {
  test('signed out: changes stay in the outbox and nothing is sent', async () => {
    await h.record('verst', 'a')
    await sync().run()
    expect(await db.outbox()).toEqual(['verst'])
    expect(server.docs.size).toBe(0)
  })

  test('after sign-in the outbox is sent and emptied', async () => {
    await h.record('verst', 'a')
    await auth.signIn('me@example.com', 'pw')
    await sync().run()
    expect(await db.outbox()).toEqual([])
    expect(entryFromDoc({ name: 'x/entries/verst', fields: server.docs.get('verst')!.fields as never }).sense).toBe('a')
  })

  test('offline keeps the outbox and the next run sends it', async () => {
    await auth.signIn('me@example.com', 'pw')
    server.setOffline(true)
    await h.record('verst', 'a')
    await sync().run()
    expect(await db.outbox()).toEqual(['verst'])
    server.setOffline(false)
    await sync().run()
    expect(await db.outbox()).toEqual([])
    expect(server.docs.has('verst')).toBe(true)
  })

  test('a change made while a send is in flight is not dropped from the outbox', async () => {
    await auth.signIn('me@example.com', 'pw')
    await h.record('verst', 'a')
    const slow = server.fetch
    let injected = false
    const remote = createRemote(cfg, auth, ((url: string, init?: RequestInit) => {
      if (!injected && url.endsWith(':commit')) {
        injected = true
        return h.record('verst', 'a').then(() => slow(url, init))
      }
      return slow(url, init)
    }) as typeof fetch)
    await createSync({ db, history: h, remote }).flush()
    expect(await db.outbox()).toEqual(['verst'])
  })

  test('deletions travel as a marker and come back on another phone', async () => {
    await auth.signIn('me@example.com', 'pw')
    await h.record('verst', 'a')
    await h.remove('verst')
    await sync().run()

    const db2 = await openDb('phone-2')
    const h2 = await createHistory(db2, () => clock++)
    clock = 500
    await h2.record('verst', 'old')
    await createSync({ db: db2, history: h2, remote: createRemote(cfg, auth, server.fetch) }).pull()
    expect(h2.page(0, 10)).toEqual([])
  })

  test('pull asks only for what the server stamped after the last pull, and keeps that stamp as its cursor', async () => {
    await auth.signIn('me@example.com', 'pw')
    await h.record('verst', 'a')
    await sync().run()
    const s = sync()
    await s.pull()
    server.putDirect('droshky', entryToFields({ word: 'droshky', sense: 'b', lookups: 1, created: 1, updated: 1 }))
    await s.pull()
    expect(server.queries).toEqual(['1970-01-01T00:00:00Z', '2026-12-26T21:00:00.000001Z', '2026-12-26T21:00:00.000001Z'])
    expect(h.page(0, 10).map((e) => e.word).sort()).toEqual(['droshky', 'verst'])
    expect(await db.getMeta('syncCursor')).toBe('2026-12-26T21:00:00.000002Z')
  })

  // Source: review finding - a change pushed late (made offline) carries an old device stamp and must still reach a device that synced in between.
  test('an entry made offline on one phone and pushed late still reaches a phone that synced in between', async () => {
    await auth.signIn('me@example.com', 'pw')
    server.setOffline(true)
    clock = 1000
    await h.record('verst', 'made offline')
    await sync().run()
    server.setOffline(false)

    const db2 = await openDb('phone-b')
    const h2 = await createHistory(db2, () => 9_000_000)
    const b = createSync({ db: db2, history: h2, remote: createRemote(cfg, auth, server.fetch) })
    await h2.record('droshky', 'made later on B')
    await b.run()
    expect(h2.page(0, 10).map((e) => e.word)).toEqual(['droshky'])

    await sync().run()
    await b.run()
    expect(h2.page(0, 10).map((e) => e.word).sort()).toEqual(['droshky', 'verst'])
  })

  test('an expired token is refreshed rather than asking for the password again', async () => {
    let now = 0
    const a = createAuth(cfg, server.fetch, memStorage(), () => now)
    await a.signIn('me@example.com', 'pw')
    now = 4_000_000
    expect(await a.idToken()).toMatch(/^id-/)
    expect(server.log.some((l) => l.includes('/v1/token'))).toBe(true)
  })
})
