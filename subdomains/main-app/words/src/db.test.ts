import { describe, expect, test } from 'vitest'
import { openDbOrMemory } from './db'

// Source: review finding - an IndexedDB failure must not take the page down. Node has no indexedDB here, which is a real failure of the open.
describe('openDbOrMemory', () => {
  test('falls back to a working in-memory store when IndexedDB cannot be opened', async () => {
    const db = await openDbOrMemory()
    await db.putEntry({ word: 'verst', sense: 'a', lookups: 1, created: 1, updated: 1 })
    await db.addOutbox('verst')
    expect((await db.allEntries()).map((e) => e.word)).toEqual(['verst'])
    expect(await db.outbox()).toEqual(['verst'])
    await db.removeOutbox('verst')
    expect(await db.outbox()).toEqual([])
  })
})
