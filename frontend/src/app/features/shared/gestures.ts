/** Minimum horizontal travel, in px, before a touch counts as a swipe. */
const SWIPE_MIN_PX = 60;

/** Remembers where a touch began so the matching touchend can be read as a swipe. */
export class SwipeTracker {
  private x = 0;
  private y = 0;

  start(e: TouchEvent): void {
    this.x = e.touches[0].clientX;
    this.y = e.touches[0].clientY;
  }

  /** 1 for a swipe to the left (go forward), -1 to the right (go back), 0 when mostly vertical or short. */
  end(e: TouchEvent): -1 | 0 | 1 {
    const dx = e.changedTouches[0].clientX - this.x;
    const dy = e.changedTouches[0].clientY - this.y;
    if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * 1.5) {
      return 0;
    }
    return dx < 0 ? 1 : -1;
  }
}

/** Where a finger was, and when (an event's timeStamp). */
export interface Move {
  y: number;
  t: number;
}

const RECENT_MS = 80;

/** Speed downwards over the last moves, in px per ms: how it was let go, not how the whole drag went. */
export function lastSpeed(moves: readonly Move[]): number {
  const last = moves[moves.length - 1];
  const first = moves.find((m) => last.t - m.t <= RECENT_MS)!;
  return (last.y - first.y) / Math.max(1, last.t - first.t);
}

/** How far a sheet goes with the finger: all the way down, and only a little up. */
export const follow = (dy: number): number => (dy < 0 ? Math.max(-12, dy / 6) : dy);
