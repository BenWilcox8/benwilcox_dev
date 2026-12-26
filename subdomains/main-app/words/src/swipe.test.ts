import { describe, expect, test } from 'vitest'
import { axisLock, swipeOutcome } from './swipe'

// Source: plan - swipe left past 40% of the row, or flick left, deletes; a vertical scroll never does.
describe('swipeOutcome', () => {
  test('left past 40% of a 390 px row deletes, short of it cancels', () => {
    expect(swipeOutcome({ dx: -157, dt: 900, width: 390 })).toBe('delete')
    expect(swipeOutcome({ dx: -155, dt: 900, width: 390 })).toBe('cancel')
  })
  test('a fast short flick left deletes', () => {
    expect(swipeOutcome({ dx: -70, dt: 80, width: 390 })).toBe('delete')
  })
  test('a slow short drag, or any move right, cancels', () => {
    expect(swipeOutcome({ dx: -70, dt: 600, width: 390 })).toBe('cancel')
    expect(swipeOutcome({ dx: 200, dt: 100, width: 390 })).toBe('cancel')
  })
})

describe('axisLock', () => {
  test('stays open until the finger has moved 8 px', () => {
    expect(axisLock(-5, 3)).toBeUndefined()
  })
  test('a mostly vertical move locks to scrolling, mostly horizontal to swiping', () => {
    expect(axisLock(-4, 20)).toBe('y')
    expect(axisLock(-20, 6)).toBe('x')
  })
})
