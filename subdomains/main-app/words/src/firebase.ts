import type { Entry } from './db'

/** `emulator` points the client at the Firebase Emulator Suite (hosts like 'localhost:9099') for tests. */
export type FirebaseConfig = { apiKey: string; projectId: string; emulator?: { auth: string; firestore: string } }

const identityRoot = (c: FirebaseConfig) => (c.emulator ? `http://${c.emulator.auth}/identitytoolkit.googleapis.com/v1` : 'https://identitytoolkit.googleapis.com/v1')
const tokenRoot = (c: FirebaseConfig) => (c.emulator ? `http://${c.emulator.auth}/securetoken.googleapis.com/v1` : 'https://securetoken.googleapis.com/v1')
type Fetch = typeof fetch
type KV = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type Session = { uid: string; email: string; refreshToken: string; idToken?: string; expiresAt?: number }

export type Auth = {
  user(): { uid: string; email: string } | null
  signIn(email: string, password: string): Promise<void>
  signOut(): void
  /** A current ID token, refreshed if it has expired; null when signed out or the refresh fails. */
  idToken(): Promise<string | null>
}

const SESSION_KEY = 'words-session'

export function createAuth(cfg: FirebaseConfig, f: Fetch, storage: KV, now: () => number = Date.now): Auth {
  const read = (): Session | null => JSON.parse(storage.getItem(SESSION_KEY) ?? 'null') as Session | null
  let session = read()
  const keep = (s: Session | null) => {
    session = s
    if (s) storage.setItem(SESSION_KEY, JSON.stringify({ uid: s.uid, email: s.email, refreshToken: s.refreshToken }))
    else storage.removeItem(SESSION_KEY)
  }
  const post = (url: string, body: unknown) => f(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

  return {
    user: () => (session ? { uid: session.uid, email: session.email } : null),
    async signIn(email, password) {
      const r = await post(`${identityRoot(cfg)}/accounts:signInWithPassword?key=${cfg.apiKey}`, { email, password, returnSecureToken: true })
      const j = (await r.json()) as { idToken?: string; refreshToken?: string; localId?: string; expiresIn?: string; error?: { message: string } }
      if (!r.ok || !j.idToken || !j.refreshToken || !j.localId) throw new Error(j.error?.message ?? 'Sign-in failed')
      keep({ uid: j.localId, email, refreshToken: j.refreshToken, idToken: j.idToken, expiresAt: now() + Number(j.expiresIn) * 1000 })
    },
    signOut: () => keep(null),
    async idToken() {
      if (!session) return null
      // Refresh a minute early so a request never leaves with a token that dies in flight.
      if (session.idToken && (session.expiresAt ?? 0) - 60_000 > now()) return session.idToken
      try {
        const r = await post(`${tokenRoot(cfg)}/token?key=${cfg.apiKey}`, { grant_type: 'refresh_token', refresh_token: session.refreshToken })
        const j = (await r.json()) as { id_token?: string; refresh_token?: string; expires_in?: string }
        if (!r.ok || !j.id_token) return null
        keep({ ...session, idToken: j.id_token, refreshToken: j.refresh_token ?? session.refreshToken, expiresAt: now() + Number(j.expires_in) * 1000 })
        return j.id_token
      } catch {
        return null
      }
    },
  }
}

type Fields = Record<string, { stringValue?: string; integerValue?: string; booleanValue?: boolean; timestampValue?: string }>
export const entryToFields = (e: Entry): Fields => ({
  word: { stringValue: e.word },
  sense: { stringValue: e.sense },
  lookups: { integerValue: String(e.lookups) },
  created: { integerValue: String(e.created) },
  updated: { integerValue: String(e.updated) },
  deleted: { booleanValue: e.deleted === true },
})

export function entryFromDoc(doc: { name: string; fields: Fields }): Entry {
  const f = doc.fields
  const e: Entry = { word: f.word?.stringValue ?? decodeURIComponent(doc.name.split('/').pop() ?? ''), sense: f.sense?.stringValue ?? '', lookups: Number(f.lookups?.integerValue ?? 1), created: Number(f.created?.integerValue ?? 0), updated: Number(f.updated?.integerValue ?? 0) }
  if (f.deleted?.booleanValue) e.deleted = true
  return e
}

export class AuthRequired extends Error {}

export type Remote = {
  signedIn(): boolean
  put(e: Entry): Promise<void>
  /**
   * Entries the server stamped after `cursor` (a Firestore timestamp string), oldest first, deletions included,
   * with the stamp of the last one. The stamp is the server's, not the device's, so an entry made offline and
   * pushed late is still newer than every cursor taken before it arrived.
   */
  since(cursor: string): Promise<{ entries: Entry[]; cursor: string }>
}

export function createRemote(cfg: FirebaseConfig, auth: Auth, f: Fetch): Remote {
  const origin = cfg.emulator ? `http://${cfg.emulator.firestore}` : 'https://firestore.googleapis.com'
  const root = `${origin}/v1/projects/${cfg.projectId}/databases/(default)/documents`
  const call = async (url: string, init: RequestInit) => {
    const token = await auth.idToken()
    if (!token) throw new AuthRequired('signed out')
    const r = await f(url, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } })
    if (!r.ok) throw new Error(`Firestore ${r.status}`)
    return r.json() as Promise<unknown>
  }
  return {
    signedIn: () => auth.user() !== null,
    async put(e) {
      const uid = auth.user()?.uid
      if (!uid) throw new AuthRequired('signed out')
      await call(`${root}:commit`, {
        method: 'POST',
        body: JSON.stringify({
          writes: [
            {
              update: { name: `projects/${cfg.projectId}/databases/(default)/documents/words/${uid}/entries/${encodeURIComponent(e.word)}`, fields: entryToFields(e) },
              updateTransforms: [{ fieldPath: 'synced', setToServerValue: 'REQUEST_TIME' }],
            },
          ],
        }),
      })
    },
    async since(cursor) {
      const uid = auth.user()?.uid
      if (!uid) throw new AuthRequired('signed out')
      const entries: Entry[] = []
      let after = cursor
      for (;;) {
        const rows = (await call(`${root}/words/${uid}:runQuery`, {
          method: 'POST',
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: 'entries' }],
              where: { fieldFilter: { field: { fieldPath: 'synced' }, op: 'GREATER_THAN', value: { timestampValue: after } } },
              orderBy: [{ field: { fieldPath: 'synced' }, direction: 'ASCENDING' }],
              limit: 300,
            },
          }),
        })) as { document?: { name: string; fields: Fields } }[]
        const docs = rows.flatMap((r) => (r.document ? [r.document] : []))
        entries.push(...docs.map(entryFromDoc))
        if (docs.length < 300) return { entries, cursor: docs.length ? (docs[docs.length - 1].fields.synced?.timestampValue ?? after) : after }
        after = docs[docs.length - 1].fields.synced?.timestampValue ?? after
      }
    },
  }
}
