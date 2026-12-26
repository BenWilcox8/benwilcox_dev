import 'fake-indexeddb/auto'
import { beforeAll, expect, test } from 'vitest'
import { openDb } from '../words/src/db'
import { createAuth, createRemote } from '../words/src/firebase'
import { createHistory } from '../words/src/history'
import { createSync } from '../words/src/sync'

// Runs the page's real REST client against the Firebase Auth and Firestore emulators,
// loaded with the pictures site's firestore.rules (the project's only rule set) by firebase.json.
// Run through `npm run test:emulator`, which starts the emulators.
const cfg = { apiKey: 'fake-key', projectId: 'demo-words', emulator: { auth: 'localhost:9099', firestore: 'localhost:8080' } }
const mem = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
}
const signUp = (email: string) =>
  fetch(`http://${cfg.emulator.auth}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'pw-123456' }) })

let n = 0
async function phone(email: string) {
  const db = await openDb(`phone-${++n}`)
  let t = 1_000 * n
  const history = await createHistory(db, () => t++)
  const auth = createAuth(cfg, fetch, mem())
  await auth.signIn(email, 'pw-123456')
  return { db, history, auth, sync: createSync({ db, history, remote: createRemote(cfg, auth, fetch) }) }
}

beforeAll(async () => {
  await signUp('owner@example.com')
  await signUp('other@example.com')
})

test('history written on one phone arrives on another, deletions included', async () => {
  const a = await phone('owner@example.com')
  await a.history.record('verst', 'A Russian unit of length.')
  await a.history.record('droshky', 'An open carriage.')
  await a.sync.run()
  expect(await a.db.outbox()).toEqual([])

  const b = await phone('owner@example.com')
  await b.sync.run()
  expect(b.history.page(0, 10).map((e) => e.word)).toEqual(['droshky', 'verst'])

  await a.history.remove('droshky')
  await a.sync.run()
  await b.sync.run()
  expect(b.history.page(0, 10).map((e) => e.word)).toEqual(['verst'])
})

// Source: review finding - an entry made offline and pushed late must still reach a phone that synced in between.
test('a late push reaches a phone that synced after the change was made', async () => {
  const a = await phone('owner@example.com')
  const b = await phone('owner@example.com')
  await a.history.record('droshky', 'made on A, pushed late')
  await b.sync.run()
  expect(b.history.page(0, 10).map((e) => e.word)).not.toContain('droshky')
  await a.sync.run()
  await b.sync.run()
  expect(b.history.page(0, 10).map((e) => e.word)).toContain('droshky')
})

test("another account's token and a signed-out request are refused by the rules", async () => {
  const owner = await phone('owner@example.com')
  const other = await phone('other@example.com')
  const ownerUid = owner.auth.user()!.uid
  const root = `http://${cfg.emulator.firestore}/v1/projects/${cfg.projectId}/databases/(default)/documents/words/${ownerUid}/entries/secret`
  const r = await fetch(root, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${(await other.auth.idToken())!}` }, body: JSON.stringify({ fields: { word: { stringValue: 'secret' } } }) })
  expect(r.status).toBe(403)
  const anon = await fetch(root, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: { word: { stringValue: 'secret' } } }) })
  expect(anon.status).toBe(403)
})
