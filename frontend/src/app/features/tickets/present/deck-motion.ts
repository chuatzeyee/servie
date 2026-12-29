// The deck shell's stylesheet and the leaving-slide motion, kept apart so the component stays readable.
import { signal } from '@angular/core';
import { SlideDef, SlideId } from './deck-model';

/** How long a leaving slide stays in the DOM while it slides out (ms); the CSS animation (deck-leave) matches. */
const LEAVE_MS = 200;
/** How far a leaving slide travels: a little after a key or click, further after a swipe that already moved it (px). */
const LEAVE_PX = { key: 48, swipe: 120 };

export interface StackItem {
  def: SlideDef;
  leaving: boolean;
  fromX: number; // px, where a leaving slide starts (a swipe may have moved it already)
  toX: number; // px, where it ends, faded out
}

/**
 * The old slide stays rendered for a moment, sliding out toward the side opposite the new one's entry, so a change
 * reads as movement rather than a cut. Angular keeps the leaving component (and its styles) alive meanwhile.
 */
export class SlideExit {
  private readonly leaving = signal<{ id: SlideId; fromX: number; toX: number } | null>(null);
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** The current slide, preceded by the one being left while it animates out. */
  stack(slides: SlideDef[], current: SlideDef): StackItem[] {
    const now: StackItem = { def: current, leaving: false, fromX: 0, toX: 0 };
    const l = this.leaving();
    const old = l && l.id !== current.id ? slides.find((s) => s.id === l.id) : undefined;
    return old && l ? [{ def: old, leaving: true, fromX: l.fromX, toX: l.toX }, now] : [now];
  }

  /** `dir` is where the deck is going (1 forward); `dragged` is how far a swipe had pulled the old slide (px). */
  start(id: SlideId, dir: -1 | 1, dragged: number): void {
    const toX = dragged + dir * -(dragged ? LEAVE_PX.swipe : LEAVE_PX.key);
    this.leaving.set({ id, fromX: dragged, toX });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.leaving.set(null), LEAVE_MS);
  }

  stop(): void {
    clearTimeout(this.timer);
  }
}

/** The deck shell's styles (kept here so the component stays readable). */
export const DECK_STYLES = `
    :host {
      --deck-scrim: rgba(5, 8, 12, 0.72);
      --deck-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
      --void: #0f0e0c; --panel: #171512; --card: #171512; --popover: #201d18; --raise: #25211c; --inset: #0a0908;
      position: fixed; inset: 0; z-index: 100; display: grid; grid-template-rows: minmax(0, 1fr) auto;
      background: var(--void); color: var(--ink); font-family: var(--font-ui); overflow: hidden;
    }
    :host(.light) {
      --void: #f8f8f9; --panel: #ffffff; --card: #ffffff; --popover: #ffffff; --raise: #efeff2; --inset: #e6e6ea;
      --ink: #141417; --ink-2: #3a3a42; --ink-3: #5c5c66; --ink-4: #9a9aa4;
      --line: rgba(20, 20, 23, 0.12); --line-soft: rgba(20, 20, 23, 0.06); --line-strong: rgba(20, 20, 23, 0.26);
      --duty: #c2410c; --duty-hover: #9a3412; --duty-ink: #ffffff; --duty-tint: rgba(194, 65, 12, 0.12);
      --ok: #3d7426; --warn: #8a5a00;
      --c-prev: var(--line-strong); --c-grid: var(--line-soft); --c-hatch: rgba(20, 20, 23, 0.35);
      --deck-scrim: rgba(248, 248, 249, 0.8);
      --deck-shadow: 0 12px 32px rgba(20, 20, 23, 0.16);
    }
    :host(.idle) { cursor: none; }
    .stage {
      --pad-t: clamp(64px, 9vh, 112px); --pad-x: clamp(40px, 6vw, 128px); --pad-b: clamp(16px, 3vh, 40px);
      position: relative; min-height: 0; display: flex; flex-direction: column; outline: none;
      overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; touch-action: pan-y;
      padding: var(--pad-t) var(--pad-x) var(--pad-b);
    }
    .stage > * { flex: 1; min-height: 0; }
    /* the slide being left: kept alive over the arriving one while it slides out (--to-x) and fades */
    .stage > .ghost {
      position: absolute; top: var(--pad-t); left: var(--pad-x); right: var(--pad-x); bottom: var(--pad-b); z-index: 1;
      pointer-events: none; animation: deck-leave 200ms cubic-bezier(0.4, 0, 1, 1) forwards;
    }
    @keyframes deck-leave {
      from { transform: translateX(var(--from-x, 0px)); opacity: var(--from-o, 1); }
      70% { opacity: 0; }
      to { transform: translateX(var(--to-x, -48px)); opacity: 0; }
    }
    .footer {
      display: flex; align-items: center; gap: 14px; height: 64px; padding: 0 clamp(40px, 6vw, 128px);
      color: var(--ink-3); font-size: clamp(13px, 0.9vw, 16px); white-space: nowrap; overflow: hidden;
    }
    /* the fade sits over trailing padding, so only text that overflows into it fades */
    .ctx { min-width: 0; padding-right: 24px; overflow: hidden; mask-image: linear-gradient(90deg, #000 calc(100% - 24px), transparent); }
    .sep { width: 1px; height: 14px; flex: none; background: var(--line-strong); }
    .busy { color: var(--ink-3); }
    .n { margin-left: auto; padding-left: 24px; font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
    .state { margin: auto; display: grid; gap: var(--s3); justify-items: center; text-align: center; max-width: 60ch; flex: none; }
    .state h2 { margin: 0; font-size: 32px; font-weight: 650; }
    .state p { margin: 0; color: var(--ink-2); font-size: 18px; }
    .actions { display: flex; gap: var(--s2); }
    .blank { position: absolute; inset: 0; z-index: 40; background: var(--well); cursor: none; animation: enter-fade 200ms ease-out; }
    /* tablet: the control pill stays up on touch, so the footer keeps only the name */
    @media (max-width: 1000px) { .stage { --pad-x: 32px; } .footer { padding-inline: 32px; } .ctx, .footer .sep { display: none; } }
    /* phone: room for the story tracks and corner above, the centred pill below; the slide scrolls */
    :host(.compact) .stage {
      --pad-t: calc(76px + env(safe-area-inset-top)); --pad-x: max(20px, env(safe-area-inset-left));
      --pad-b: calc(88px + env(safe-area-inset-bottom));
    }
    :host(.compact) .stage > * { flex: none; min-height: 100%; }
    :host(.compact) .stage > .ghost { bottom: auto; min-height: 0; }
    :host(.compact) .footer { display: none; }
    @media (max-height: 500px) {
      :host(.compact) .stage { --pad-t: 68px; --pad-b: 76px; --pad-x: max(32px, env(safe-area-inset-left)); }
    }
`;
