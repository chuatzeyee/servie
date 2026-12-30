import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, effect, inject, input, output, signal, untracked, viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideX } from '@ng-icons/lucide';
import { DUR, prefersReducedMotion } from './motion';
import { Move, follow, lastSpeed } from '../../shared/gestures';

/** Drag distance or flick speed that dismisses the sheet. */
const CLOSE_DISTANCE = 80;
const CLOSE_VELOCITY = 0.5; // px per ms
const EXIT_MS = DUR[2]; // the exit animations run for var(--dur-2)
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let nextId = 0;

/**
 * Bottom sheet for phones and tablets: scrim, grab handle, drag (or flick) down to close, Esc and scrim
 * close too. Stays mounted for its exit animation. While open it is modal: the rest of the page is inert,
 * Tab wraps inside the panel and Esc closes from anywhere. Focus moves in on open and back on close.
 */
@Component({
  selector: 'tk-sheet',
  standalone: true,
  imports: [NgIcon],
  providers: [provideIcons({ lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.title]': 'null' },
  template: `
    @if (shown()) {
      <div #layer class="tk-sheet-layer">
      <div class="tk-sheet-scrim" [class.out]="closing()" (click)="closed.emit()"></div>
      <section #panel class="tk-sheet-panel" [class.out]="closing()" [class.dragging]="dragY() !== 0" role="dialog" aria-modal="true"
        [attr.aria-labelledby]="titleId" tabindex="-1" [style.transform]="dragY() ? 'translateY(' + dragY() + 'px)' : null">
        <header (pointerdown)="dragStart($event)" (pointermove)="dragMove($event)" (pointerup)="dragEnd($event)"
          (pointercancel)="dragCancel()">
          <span class="handle" aria-hidden="true"></span>
          <h2 [id]="titleId">{{ title() }}</h2>
          <button type="button" class="close" aria-label="Close" (click)="closed.emit()">
            <ng-icon name="lucideX" size="18" />
          </button>
        </header>
        <div class="body"><ng-content /></div>
      </section>
      </div>
    }
  `,
  styles: `
    .tk-sheet-scrim {
      position: fixed; inset: 0; z-index: var(--z-sheet); background: rgba(10, 8, 6, 0.6);
      animation: enter-fade var(--dur-2) var(--ease-out) backwards;
    }
    .tk-sheet-panel {
      position: fixed; left: 0; right: 0; bottom: 0; z-index: calc(var(--z-sheet) + 1); max-height: 88dvh;
      display: flex; flex-direction: column; overflow: hidden;
      background: var(--raise); border: 1px solid var(--line-strong); border-bottom: 0; border-radius: 18px 18px 0 0;
      box-shadow: 0 24px 0 var(--raise), 0 -18px 48px rgba(0, 0, 0, 0.45); /* the first: no gap below when pulled up */
      padding: 0 env(safe-area-inset-right, 0px) env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px);
      animation: sheet-up var(--dur-3) var(--ease-out) backwards;
    }
    .tk-sheet-panel:focus { outline: none; }
    .tk-sheet-panel.dragging { transition: none; }
    .tk-sheet-panel:not(.dragging) { transition: transform var(--dur-2) var(--ease-out); }
    .tk-sheet-scrim.out { animation: exit-fade var(--dur-2) var(--ease-out) both; }
    .tk-sheet-panel.out { animation: sheet-down var(--dur-2) var(--ease-out) both; }
    header {
      position: relative; display: flex; align-items: center; justify-content: space-between; gap: var(--s3);
      padding: 22px var(--s4) var(--s2); touch-action: none; cursor: grab;
    }
    .handle { position: absolute; top: 8px; left: 50%; width: 40px; height: 4px; margin-left: -20px; border-radius: 2px; background: var(--line-strong); }
    h2 { font-size: var(--t-h2, 17px); font-weight: 600; color: var(--ink); }
    .close {
      display: inline-flex; align-items: center; justify-content: center; flex: none; width: 44px; height: 44px;
      border: 1px solid var(--line); border-radius: 999px; background: transparent; color: var(--ink-2); cursor: pointer;
      box-shadow: var(--neu-key);
      transition: transform var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
    }
    .close:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .close:active { transform: scale(0.94); box-shadow: var(--neu-pressed); transition-duration: 60ms; }
    .body { overflow-y: auto; overscroll-behavior: contain; padding: var(--s2) var(--s4) var(--s4); }
    .close ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    @media (hover: hover) {
      .close:hover { color: var(--ink); }
      .close:hover ng-icon { transform: scale(1.1); }
    }
    @media (min-width: 720px) {
      .tk-sheet-panel { left: 50%; right: auto; width: 560px; margin-left: -280px; }
    }
    @media (prefers-reduced-motion: reduce) {
      .tk-sheet-panel { animation-name: enter-fade; }
      .tk-sheet-panel.out { animation-name: exit-fade; }
    }
  `,
})
export class SheetComponent {
  readonly open = input.required<boolean>();
  readonly title = input.required<string>();
  readonly closed = output<void>();

  protected readonly titleId = `tk-sheet-title-${nextId++}`;
  protected readonly shown = signal(false);
  protected readonly closing = signal(false);
  protected readonly dragY = signal(0);

  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  private readonly layer = viewChild<ElementRef<HTMLElement>>('layer');
  private returnFocus: HTMLElement | null = null;
  private exitTimer: ReturnType<typeof setTimeout> | null = null;
  private drag: { moves: Move[]; id: number } | null = null;
  private inerted: HTMLElement[] = [];

  constructor() {
    effect(() => {
      const open = this.open();
      untracked(() => (open ? this.enter() : this.leave()));
    }, { allowSignalWrites: true });
    // portal: lift the layer to <body> so no sticky or transformed ancestor traps it under the app's bars
    effect(() => {
      const layer = this.layer()?.nativeElement;
      if (layer && layer.parentElement !== document.body) document.body.appendChild(layer);
    });
    effect(() => {
      const panel = this.panel()?.nativeElement;
      if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    });
    // modal while shown: page behind is inert, keys are watched at the document so focus can never strand
    effect(() => {
      const layer = this.layer()?.nativeElement;
      untracked(() => (layer ? this.trap(layer) : this.release()));
    });
    inject(DestroyRef).onDestroy(() => {
      if (this.exitTimer) clearTimeout(this.exitTimer);
      this.release();
      this.layer()?.nativeElement.remove();
    });
  }

  private readonly onDocumentKeydown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.closed.emit();
    } else if (event.key === 'Tab') {
      this.wrapTab(event);
    }
  };

  private trap(layer: HTMLElement): void {
    this.release();
    this.inerted = Array.from(document.body.children).filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el !== layer && !el.inert && !el.contains(layer),
    );
    this.inerted.forEach((el) => (el.inert = true));
    document.addEventListener('keydown', this.onDocumentKeydown, true);
  }

  private release(): void {
    this.inerted.forEach((el) => (el.inert = false));
    this.inerted = [];
    document.removeEventListener('keydown', this.onDocumentKeydown, true);
  }

  /** Tab and Shift+Tab cycle through the panel's controls; focus outside the panel is pulled back in. */
  private wrapTab(event: KeyboardEvent): void {
    const panel = this.panel()?.nativeElement;
    if (!panel) return;
    const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getClientRects().length > 0);
    if (!items.length) {
      event.preventDefault();
      panel.focus({ preventScroll: true });
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    const inside = active instanceof Node && panel.contains(active);
    if (!inside || (event.shiftKey && (active === first || active === panel))) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  protected dragStart(event: PointerEvent): void {
    if ((event.target as HTMLElement).closest('button')) return;
    this.drag = { moves: [{ y: event.clientY, t: event.timeStamp }], id: event.pointerId };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  }

  protected dragMove(event: PointerEvent): void {
    if (!this.drag || event.pointerId !== this.drag.id) return;
    this.drag.moves.push({ y: event.clientY, t: event.timeStamp });
    this.dragY.set(follow(event.clientY - this.drag.moves[0].y));
  }

  protected dragEnd(event: PointerEvent): void {
    const drag = this.drag;
    this.drag = null;
    if (!drag) return;
    const dy = event.clientY - drag.moves[0].y;
    const velocity = lastSpeed([...drag.moves, { y: event.clientY, t: event.timeStamp }]);
    if (dy > CLOSE_DISTANCE || (dy > 12 && velocity > CLOSE_VELOCITY)) this.closed.emit();
    else this.dragY.set(0);
  }

  /** A cancelled touch was taken away, not let go: the sheet springs back and never closes. */
  protected dragCancel(): void {
    this.drag = null;
    this.dragY.set(0);
  }

  private enter(): void {
    if (this.exitTimer) clearTimeout(this.exitTimer);
    this.exitTimer = null;
    if (!this.shown()) {
      const active = document.activeElement;
      this.returnFocus = active instanceof HTMLElement ? active : null;
    }
    this.dragY.set(0);
    this.closing.set(false);
    this.shown.set(true);
  }

  private leave(): void {
    if (!this.shown() || this.closing()) return;
    this.closing.set(true);
    const done = () => {
      this.exitTimer = null;
      this.release(); // before restoring focus: an inert target cannot take it
      this.shown.set(false);
      this.closing.set(false);
      this.dragY.set(0);
      const target = this.returnFocus;
      this.returnFocus = null;
      if (target?.isConnected) target.focus({ preventScroll: true });
    };
    this.exitTimer = setTimeout(done, prefersReducedMotion() ? 0 : EXIT_MS);
  }
}
