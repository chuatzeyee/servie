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
