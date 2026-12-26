import { describe, expect, test } from 'vitest'
import { visibleRange } from './list'

describe('visibleRange', () => {
  test('renders only rows near the screen out of 2,000', () => {
    const [from, to] = visibleRange({ scrollTop: 42 * 1000, viewport: 700, rowHeight: 42, total: 2000, buffer: 6 })
    expect(from).toBe(994)
    expect(to).toBe(1000 + Math.ceil(700 / 42) + 6)
    expect(to - from).toBeLessThan(40)
  })
  test('clamps at the start and the end', () => {
    expect(visibleRange({ scrollTop: -50, viewport: 700, rowHeight: 42, total: 3, buffer: 6 })).toEqual([0, 3])
    expect(visibleRange({ scrollTop: 1e6, viewport: 700, rowHeight: 42, total: 100, buffer: 6 })[1]).toBe(100)
  })
})
