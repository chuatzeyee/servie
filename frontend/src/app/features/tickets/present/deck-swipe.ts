// Touch swipe for the Present deck: the slide follows the finger, a 40px swipe changes slide, a shorter one settles back.
// Plain DOM, no Angular: the deck forwards pointer events and receives a step when a swipe commits.

/** Phone layout: narrow portrait or a short landscape screen. Matches the deck components' own media queries. */
export const COMPACT_QUERY = '(max-width: 640px), (max-height: 500px)';
/** On touch, a tap on the left third goes back and the rest goes forward. */
export const TAP_BACK_SHARE = 1 / 3;
/** Horizontal travel that commits a slide change (px). */
export const SWIPE_COMMIT_PX = 40;
/** Travel before the gesture picks an axis; a vertical start is left to the browser's scroll (px). */
const AXIS_LOCK_PX = 8;
/** Past the first or last slide the slide only gives a little. */
const EDGE_RESIST = 0.3;
const SETTLE_MS = 220;

export interface SwipeHost {
  /** The element that follows the finger (the current slide), or null when there is nothing to move. */
  target(): HTMLElement | null;
  /** Whether there is a slide in that direction (1 next, -1 previous). */
  canStep(dir: -1 | 1): boolean;
  /** Commit: change slide; `dx` is how far the finger had dragged the old slide. */
  step(dir: -1 | 1, dx: number): void;
}

interface Track {
  id: number;
  x: number;
  y: number;
  dx: number;
  axis: 'x' | 'y' | null;
}

export class DeckSwipe {
  private track: Track | null = null;
  /** Set after a horizontal drag so the click the browser may still send is not read as a tap. */
  private swallowClick = false;

  constructor(private readonly host: SwipeHost) {}

  down(e: PointerEvent): void {
    if (e.pointerType === 'mouse' || !e.isPrimary) return;
    this.swallowClick = false;
    this.track = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, axis: null };
  }

  move(e: PointerEvent): void {
    const t = this.track;
    if (!t || e.pointerId !== t.id) return;
    const dx = e.clientX - t.x;
    const dy = e.clientY - t.y;
    if (!t.axis && Math.max(Math.abs(dx), Math.abs(dy)) >= AXIS_LOCK_PX) t.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    if (t.axis !== 'x') return;
    const dir: -1 | 1 = dx < 0 ? 1 : -1;
    t.dx = this.host.canStep(dir) ? dx : dx * EDGE_RESIST;
    const el = this.host.target();
    if (el) {
      el.style.transition = 'none';
      el.style.transform = `translateX(${t.dx}px)`;
      el.style.opacity = String(1 - Math.min(0.4, Math.abs(t.dx) / 900));
    }
  }

  up(e: PointerEvent): void {
    const t = this.track;
    if (!t || e.pointerId !== t.id) return;
    this.track = null;
    if (t.axis !== 'x') return;
    this.swallowClick = true;
    const dir: -1 | 1 = t.dx < 0 ? 1 : -1;
    if (Math.abs(t.dx) >= SWIPE_COMMIT_PX && this.host.canStep(dir)) this.host.step(dir, t.dx);
    else this.settle();
  }

  cancel(e: PointerEvent): void {
    if (!this.track || e.pointerId !== this.track.id) return;
    const moved = this.track.axis === 'x';
    this.track = null;
    if (moved) this.settle();
  }

  /** True once for the click that follows a drag. */
  takeClick(): boolean {
    const swallow = this.swallowClick;
    this.swallowClick = false;
    return swallow;
  }

  /** Spring the slide back to rest when the swipe was too short or there is nowhere to go. */
  private settle(): void {
    const el = this.host.target();
    if (!el) return;
    el.style.transition = `transform ${SETTLE_MS}ms var(--ease-out), opacity ${SETTLE_MS}ms var(--ease-out)`;
    el.style.transform = '';
    el.style.opacity = '';
    setTimeout(() => (el.style.transition = ''), SETTLE_MS);
  }
}
