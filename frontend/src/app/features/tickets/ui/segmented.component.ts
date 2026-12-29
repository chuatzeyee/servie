import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, effect, inject, input,
  output, signal, untracked, viewChild,
} from '@angular/core';
import { fmtInt } from './chart-math';

export interface SegmentOption {
  value: string;
  label: string;
  count?: number | null;
}

interface Thumb {
  x: number;
  w: number;
}

/**
 * Segmented toggle: one pressed option, optional counts, emits the newly chosen value.
 * A single filled thumb slides under the pressed option (measured from the DOM, so labels of any
 * width work); before the first measurement the pressed button paints its own fill.
 */
@Component({
  selector: 'tk-segmented',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.stretch]': 'stretch()' },
  template: `
    <div #seg class="seg" role="group" [attr.aria-label]="label()" [class.measured]="thumb() !== null">
      @if (thumb(); as t) {
        <span class="thumb" [class.glide]="glide()" aria-hidden="true"
          [style.width.px]="t.w" [style.transform]="'translateX(' + t.x + 'px)'"></span>
      }
      @for (o of options(); track o.value) {
        <button type="button" [attr.aria-pressed]="o.value === value()" [disabled]="disabled()" (click)="choose(o.value)">
          {{ o.label }}
          @if (o.count !== undefined && o.count !== null) {
            <span class="count">{{ fmt(o.count) }}</span>
          } @else if (reserveCounts()) {
            <span class="count ghost" aria-hidden="true">0,000</span>
          }
        </button>
      }
    </div>
  `,
  styles: `
    :host { display: inline-flex; min-width: 0; }
    :host(.stretch) { display: flex; }
    .seg {
      position: relative; display: inline-flex; gap: 2px; height: var(--ta-ctl-h, 36px); padding: 2px; min-width: 0;
      background: var(--inset); border: 1px solid var(--line); border-radius: var(--ta-ctl-r, 8px);
      box-shadow: var(--neu-inset); /* the track is a well; the thumb is the raised key that slides in it */
    }
    :host(.stretch) .seg { display: flex; width: 100%; }
    :host(.stretch) button { flex: 1 1 0; justify-content: center; }
    .thumb {
      position: absolute; top: 2px; bottom: 2px; left: 0; z-index: 0; pointer-events: none;
      border-radius: 6px; background: var(--raise); box-shadow: var(--neu-key), 0 0 0 1px var(--line-strong);
    }
    .thumb.glide { transition: transform var(--dur-2) var(--ease-out), width var(--dur-2) var(--ease-out); }
    button {
      position: relative; z-index: 1;
      display: inline-flex; align-items: center; gap: 6px; height: 100%; padding: 0 var(--s2); min-width: 0;
      border: 0; border-radius: 6px; background: transparent; color: var(--ink-2);
      font: inherit; font-size: var(--t-small, 13px); font-weight: 500; cursor: pointer; white-space: nowrap;
      transition: color var(--dur-1) var(--ease-out), background var(--dur-1) var(--ease-out),
        box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    button[aria-pressed='true'] { color: var(--ink); font-weight: 600; }
    /* until the thumb is measured the pressed button paints its own fill */
    .seg:not(.measured) button[aria-pressed='true'] { background: var(--raise); box-shadow: var(--neu-key), 0 0 0 1px var(--line-strong); }
    button:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
    button:active:not(:disabled) { transform: scale(0.97); }
    button:disabled { cursor: not-allowed; }
    button:disabled:not([aria-pressed='true']) { opacity: 0.5; }
    .count { font-family: var(--font-mono); font-variant-numeric: tabular-nums; color: var(--ink-3); }
    .count.ghost { visibility: hidden; }
    button[aria-pressed='true'] .count { color: var(--ink-2); }
    @media (hover: hover) { button:hover:not(:disabled) { color: var(--ink); } }
    @media (pointer: coarse) { .seg { height: auto; min-height: 44px; } button { min-height: 38px; } }
    @media (prefers-reduced-motion: reduce) { .thumb.glide { transition: none; } }
  `,
})
export class SegmentedComponent {
  readonly options = input.required<SegmentOption[]>();
  readonly value = input.required<string>();
  readonly label = input.required<string>();
  readonly disabled = input(false);
  /** Fill the container width with equal segments (phone toolbars). */
  readonly stretch = input(false);
  /** Keep room for counts that have not loaded yet, so the control never changes width. */
  readonly reserveCounts = input(false);
  readonly change = output<string>();

  protected readonly fmt = fmtInt;
  protected readonly thumb = signal<Thumb | null>(null);
  /** The first placement lands without sliding in from the left edge. */
  protected readonly glide = signal(false);

  private readonly seg = viewChild.required<ElementRef<HTMLElement>>('seg');
  private readonly injector = inject(Injector);

  constructor() {
    effect(() => {
      this.value();
      this.options();
      untracked(() => afterNextRender(() => this.measure(), { injector: this.injector }));
    });
    afterNextRender(() => {
      const observer = new ResizeObserver(() => this.measure());
      observer.observe(this.seg().nativeElement);
      this.injector.get(DestroyRef).onDestroy(() => observer.disconnect());
    });
  }

  protected choose(value: string): void {
    if (value !== this.value()) this.change.emit(value);
  }

  private measure(): void {
    const seg = this.seg().nativeElement;
    const pressed = seg.querySelector<HTMLElement>('button[aria-pressed="true"]');
    if (!pressed || !pressed.offsetWidth) {
      this.thumb.set(null);
      return;
    }
    const next = { x: pressed.offsetLeft, w: pressed.offsetWidth };
    const prev = this.thumb();
    if (prev && prev.x === next.x && prev.w === next.w) return;
    this.thumb.set(next);
    if (prev && !this.glide()) requestAnimationFrame(() => this.glide.set(true));
    else if (!prev) setTimeout(() => this.glide.set(true), 50);
  }
}
