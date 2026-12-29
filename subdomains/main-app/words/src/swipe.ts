export const DELETE_FRACTION = 0.4
const FLICK_MIN_PX = 40
const FLICK_PX_PER_MS = 0.6
const LOCK_PX = 8

/** Decides which way a touch is going once it has moved a few pixels; 'y' hands it to the browser's scroll. */
export function axisLock(dx: number, dy: number): 'x' | 'y' | undefined {
  if (Math.hypot(dx, dy) < LOCK_PX) return undefined
  return Math.abs(dy) > Math.abs(dx) ? 'y' : 'x'
}

export function swipeOutcome({ dx, dt, width }: { dx: number; dt: number; width: number }): 'delete' | 'cancel' {
  if (dx >= 0) return 'cancel'
  if (-dx >= width * DELETE_FRACTION) return 'delete'
  return -dx >= FLICK_MIN_PX && -dx / Math.max(dt, 1) >= FLICK_PX_PER_MS ? 'delete' : 'cancel'
}
