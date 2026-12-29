import { readFileSync } from 'fs'
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing'
import { doc, getDoc, setDoc } from 'firebase/firestore'
import { beforeAll, afterAll, test } from 'vitest'

let testEnv: RulesTestEnvironment

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-pictures-app',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  })
})

afterAll(async () => {
  await testEnv.cleanup()
})

test('anyone can read the gallery manifest document', async () => {
  const db = testEnv.unauthenticatedContext().firestore()
  await assertSucceeds(getDoc(doc(db, 'gallery', 'manifest')))
})

test('a client cannot write the gallery manifest document', async () => {
  const db = testEnv.unauthenticatedContext().firestore()
  await assertFails(setDoc(doc(db, 'gallery', 'manifest'), { photos: [] }))
})

// Words history (benwilcox.dev/words): words/{account}/entries/{word}, only that account's own.
const OWNER = 'owner-uid'
const entry = { word: 'verst', sense: 'A Russian unit of length.', lookups: 1, created: 1, updated: 1, deleted: false }

test('the signed-in owner can write and read their own words entries', async () => {
  const db = testEnv.authenticatedContext(OWNER).firestore()
  await assertSucceeds(setDoc(doc(db, 'words', OWNER, 'entries', 'verst'), entry))
  await assertSucceeds(getDoc(doc(db, 'words', OWNER, 'entries', 'verst')))
})

test('another signed-in account can neither read nor write the owner\'s words', async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'words', OWNER, 'entries', 'verst'), entry)
  })
  const db = testEnv.authenticatedContext('someone-else').firestore()
  await assertFails(getDoc(doc(db, 'words', OWNER, 'entries', 'verst')))
  await assertFails(setDoc(doc(db, 'words', OWNER, 'entries', 'verst'), entry))
})

test('a signed-out request can neither read nor write words', async () => {
  const db = testEnv.unauthenticatedContext().firestore()
  await assertFails(getDoc(doc(db, 'words', OWNER, 'entries', 'verst')))
  await assertFails(setDoc(doc(db, 'words', OWNER, 'entries', 'verst'), entry))
})

test('the owner still cannot write the gallery manifest', async () => {
  const db = testEnv.authenticatedContext(OWNER).firestore()
  await assertFails(setDoc(doc(db, 'gallery', 'manifest'), { photos: [] }))
})
