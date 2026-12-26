import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, test } from 'vitest'
import { openDb, type Db } from './db'
import { createHistory, type History } from './history'

let n = 0
let db: Db
let h: History
let clock = 1000
beforeEach(async () => {
  clock = 1000
  db = await openDb(`t${++n}`)
  h = await createHistory(db, () => clock++)
})

describe('history', () => {
  test('newest lookup is first, with its first sense', async () => {
    await h.record('verst', 'A Russian unit of length.')
    await h.record('droshky', 'An open carriage.')
    expect(h.page(0, 50).map((e) => [e.word, e.sense])).toEqual([['droshky', 'An open carriage.'], ['verst', 'A Russian unit of length.']])
  })

  test('looking a word up again moves it to the top and counts the lookup', async () => {
    await h.record('verst', 'a')
    await h.record('droshky', 'b')
    await h.record('verst', 'a')
    const [top] = h.page(0, 1)
    expect(top.word).toBe('verst')
    expect(top.lookups).toBe(2)
    expect(h.size()).toBe(2)
  })

  test('pages 50 at a time from the copy on the phone', async () => {
    for (let i = 0; i < 120; i++) await h.record(`w${i}`, 's')
    expect(h.page(0, 50)).toHaveLength(50)
    expect(h.page(100, 50)).toHaveLength(20)
    expect(h.page(0, 1)[0].word).toBe('w119')
  })

  test('remove hides the word, undo brings it back to the top with its count', async () => {
    await h.record('verst', 'a')
    await h.record('verst', 'a')
    await h.record('droshky', 'b')
    const removed = await h.remove('verst')
    expect(h.page(0, 50).map((e) => e.word)).toEqual(['droshky'])
    await h.restore(removed)
    expect(h.page(0, 50).map((e) => [e.word, e.lookups])).toEqual([['verst', 2], ['droshky', 1]])
  })

  test('every change reaches the outbox; a reload keeps the entries', async () => {
    await h.record('verst', 'a')
    await h.remove('verst')
    expect(await db.outbox()).toEqual(['verst'])
    const again = await createHistory(db, () => clock++)
    expect(again.page(0, 50)).toEqual([])
    expect(again.get('verst')?.deleted).toBe(true)
  })

  test('applyRemote keeps the newer side and ignores older', async () => {
    await h.record('verst', 'local')
    const local = h.get('verst')!
    await h.applyRemote({ ...local, sense: 'older', updated: local.updated - 1 })
    expect(h.get('verst')?.sense).toBe('local')
    await h.applyRemote({ ...local, sense: 'newer', updated: local.updated + 5, deleted: true })
    expect(h.get('verst')?.deleted).toBe(true)
    expect(h.page(0, 5)).toEqual([])
  })
})
