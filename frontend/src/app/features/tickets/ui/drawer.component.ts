import { ChangeDetectionStrategy, Component, ElementRef, effect, input, output, signal, untracked, viewChild } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideX } from '@ng-icons/lucide';
import { DUR, prefersReducedMotion } from './motion';
import { Move, follow, lastSpeed } from '../../shared/gestures';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let nextId = 0;
const EXIT_MS = DUR[2]; // exit animations run for var(--dur-2)
const CLOSE_DISTANCE = 80;
const CLOSE_VELOCITY = 0.5; // px per ms

/**
 * Modal drawer: a right-hand panel on desktop, a bottom sheet with a grab handle on phones (drag down to
 * close). Esc / scrim / close button emit `closed`; it stays mounted for its exit animation. Focus is
 * trapped and restored. Slots: default body, `[drawer-actions]` beside the close button, `[drawer-footer]`
 * pinned under the scrolling body.
 */
@Component({
  selector: 'tk-drawer',
  standalone: true,
  imports: [NgIcon],
  providers: [provideIcons({ lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // `title` is an input here; strip the native attribute so the host shows no browser tooltip.
  host: { '[attr.title]': 'null' },
  template: `
    @if (shown()) {
      <div class="scrim" [class.out]="closing()" (click)="closed.emit()"></div>
      <aside #panel class="panel" [class.out]="closing()" [class.dragging]="dragY() !== 0" role="dialog" aria-modal="true"
        [attr.aria-labelledby]="titleId" tabindex="-1" [style.--w.px]="width()"
        [style.transform]="dragY() ? 'translateY(' + dragY() + 'px)' : null" [style.--pull.px]="dragY() < 0 ? -dragY() : null" (keydown)="onKeydown($event)">
        <header (pointerdown)="dragStart($event)" (pointermove)="dragMove($event)" (pointerup)="dragEnd($event)" (pointercancel)="dragCancel()">
          <span class="handle" aria-hidden="true"></span>
          <h2 [id]="titleId">{{ title() }}</h2>
          <div class="head-actions"><ng-content select="[drawer-actions]" /></div>
          <button type="button" class="close" aria-label="Close" (click)="closed.emit()">
            <ng-icon name="lucideX" size="20" />
          </button>
        </header>
        <div class="body"><ng-content /></div>
        <div class="foot"><ng-content select="[drawer-footer]" /></div>
      </aside>
    }
  `,
  styles: `
    .scrim { position: fixed; inset: 0; z-index: 90; background: rgba(0, 0, 0, 0.45); }
    .panel {
      position: fixed; top: 0; right: 0; bottom: 0; z-index: 91; width: var(--w, 560px); max-width: 100vw;
      display: flex; flex-direction: column; background: var(--popover);
      border-left: 1px solid var(--line-strong); box-shadow: -24px 0 48px rgba(0, 0, 0, 0.35);
    }
    .panel:focus { outline: none; }
    header {
      position: relative; display: flex; align-items: center; gap: var(--s2);
      padding: var(--s4) var(--s5); border-bottom: 1px solid var(--line);
    }
    .handle { display: none; }
    h2 { flex: 1 1 auto; min-width: 0; font-size: var(--t-h2, 17px); font-weight: 600; overflow-wrap: anywhere; }
    .head-actions { display: flex; align-items: center; gap: var(--s1); }
    .head-actions:empty { display: none; }
    .close {
      display: inline-flex; align-items: center; justify-content: center; flex: none;
      width: 36px; height: 36px; border: 1px solid var(--line); border-radius: 999px;
      background: transparent; color: var(--ink-2); cursor: pointer; box-shadow: var(--neu-key);
      transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out),
        box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .close ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    .close:active { transform: scale(0.94); box-shadow: var(--neu-pressed); transition-duration: 60ms; }
    .close:focus-visible { outline: 2px solid var(--duty); outline-offset: 2px; }
    .body { flex: 1; overflow-y: auto; overscroll-behavior: contain; padding: var(--s4) var(--s5); }
    .foot { flex: none; padding: var(--s3) var(--s5); border-top: 1px solid var(--line); background: var(--popover); }
    .foot:empty { display: none; }
    @media (hover: hover) {
      .close:hover { color: var(--ink); background: var(--raise); transform: translateY(-1px); }
      .close:hover ng-icon { transform: scale(1.1); }
      .close:active:hover { transform: scale(0.94); }
    }
    @media (pointer: coarse) { .close { width: 44px; height: 44px; } }
    @media (prefers-reduced-motion: no-preference) {
      .panel { animation: slide-in var(--dur-2) var(--ease-out) backwards; }
      .scrim { animation: fade-in var(--dur-2) var(--ease-out) backwards; }
      .panel.out { animation: slide-out var(--dur-2) var(--ease-out) both; }
      .scrim.out { animation: fade-out var(--dur-2) var(--ease-out) both; }
    }
    @keyframes slide-in { from { transform: translateX(32px); opacity: 0; } }
    @keyframes slide-out { to { transform: translateX(32px); opacity: 0; } }
    @keyframes fade-in { from { opacity: 0; } }
    @keyframes fade-out { to { opacity: 0; } }
    /* phones: a bottom sheet with a grab handle */
    @media (max-width: 640px) {
      /* a full-height sheet that ends on top of the bottom tab bar (--above-nav includes the
         home-indicator inset), so no row or action ever sits under the nav */
      .panel {
        top: calc(env(safe-area-inset-top, 0px) + var(--s3)); bottom: var(--above-nav, 0px);
        left: 0; width: 100%; border-left: 0; border-top: 1px solid var(--line-strong);
        border-radius: 18px 18px 0 0;
        /* the second fills what opens above the tab bar when the sheet is pulled up */
        box-shadow: 0 -18px 48px rgba(0, 0, 0, 0.45), 0 var(--pull, 0px) 0 var(--popover);
      }
      header { padding: 24px var(--s4) var(--s3); touch-action: none; }
      .handle { display: block; position: absolute; top: 8px; left: 50%; width: 40px; height: 4px; margin-left: -20px; border-radius: 2px; background: var(--line-strong); }
      .body { padding: var(--s3) var(--s4) var(--s4); }
      .foot { padding-bottom: var(--s3); }
      .panel:not(.dragging) { transition: transform var(--dur-2) var(--ease-out), box-shadow var(--dur-2) var(--ease-out); }
    }
    @media (max-width: 640px) and (prefers-reduced-motion: no-preference) {
      .panel { animation: rise var(--dur-3) var(--ease-out) backwards; }
      .panel.out { animation: sink var(--dur-2) var(--ease-out) both; }
    }
    @keyframes rise { from { transform: translateY(100%); } }
    @keyframes sink { to { transform: translateY(calc(100% + var(--above-nav, 0px))); opacity: 0; } }
  `,
})
export class DrawerComponent {
  readonly open = input.required<boolean>();
  readonly title = input.required<string>();
  readonly width = input(560);
  readonly closed = output<void>();

  protected readonly titleId = `tk-drawer-title-${nextId++}`;
  protected readonly shown = signal(false);
  protected readonly closing = signal(false);
  protected readonly dragY = signal(0);
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  private returnFocus: HTMLElement | null = null;
  private exitTimer: ReturnType<typeof setTimeout> | null = null;
  private drag: { moves: Move[]; id: number } | null = null;

  constructor() {
    effect(() => {
      const open = this.open();
      untracked(() => (open ? this.enter() : this.leave()));
    }, { allowSignalWrites: true });
    effect(() => {
      const panel = this.panel()?.nativeElement;
      if (panel) this.focusInto(panel);
      else this.restoreFocus();
    });
  }

  protected dragStart(event: PointerEvent): void {
    if (!matchMedia('(max-width: 640px)').matches || (event.target as HTMLElement).closest('button')) return;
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
    this.dragY.set(0);
    this.closing.set(false);
    this.shown.set(true);
  }

  private leave(): void {
    if (!this.shown() || this.closing()) return;
    if (prefersReducedMotion()) {
      this.shown.set(false);
      return;
    }
    this.closing.set(true);
    this.exitTimer = setTimeout(() => {
      this.exitTimer = null;
      this.closing.set(false);
      this.shown.set(false);
      this.dragY.set(0);
    }, EXIT_MS);
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.stopPropagation();
      this.closed.emit();
    } else if (event.key === 'Tab') {
      this.trapTab(event);
    }
  }

  private focusInto(panel: HTMLElement): void {
    const active = document.activeElement;
    if (!panel.contains(active)) {
      this.returnFocus = active instanceof HTMLElement ? active : null;
      panel.focus();
    }
  }

  private restoreFocus(): void {
    const target = this.returnFocus;
    this.returnFocus = null;
    if (target?.isConnected) target.focus();
  }

  private trapTab(event: KeyboardEvent): void {
    const panel = this.panel()?.nativeElement;
    if (!panel) return;
    const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === panel)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
