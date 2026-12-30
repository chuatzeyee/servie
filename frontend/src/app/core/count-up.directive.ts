import { Directive, ElementRef, Input, NgZone, OnChanges, OnDestroy, inject } from '@angular/core';
import { still } from './last-input';

export type CountUpFormat = 'int' | 'dec1' | 'pct1';

const DURATION_MS = 420;

const FORMATTERS: Record<CountUpFormat, Intl.NumberFormat> = {
  int: new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 }),
  dec1: new Intl.NumberFormat('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
  pct1: new Intl.NumberFormat('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
};

/** Formats a number the way the count-up shows it (thousands separators; pct1 adds '%'). */
export function formatCount(n: number, format: CountUpFormat = 'int'): string {
  const text = FORMATTERS[format].format(format === 'int' ? Math.round(n) : n);
  return format === 'pct1' ? `${text}%` : text;
}

/**
 * Tweens a number from the value shown before to the new value over 420ms easeOutCubic.
 * The first value is there at once, unless countUpFrom names a figure to count from. Writes text
 * directly (outside Angular, no change detection per frame). Reduced motion, or a change made
 * by keyboard, sets the final text at once.
 */
@Directive({ selector: '[appCountUp]', standalone: true })
export class CountUpDirective implements OnChanges, OnDestroy {
  private readonly el: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly zone = inject(NgZone);
  private shown: number | null = null;
  private raf = 0;

  @Input({ required: true, alias: 'appCountUp' }) value: number | null = null;
  @Input() countUpFormat: CountUpFormat = 'int';
  @Input() countUpEmpty = '';
  @Input() countUpFrom: number | null = null;

  ngOnChanges(): void {
    this.cancel();
    const to = this.value;
    if (to === null || to === undefined || !Number.isFinite(to)) {
      this.shown = null;
      this.write(this.countUpEmpty);
      return;
    }
    const from = this.shown ?? this.countUpFrom ?? to;
    if (from === to || still()) {
      this.finish(to);
      return;
    }
    // first frame synchronously, so the element is never empty
    this.write(formatCount(from, this.countUpFormat));
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min((now - start) / DURATION_MS, 1);
      const eased = 1 - Math.pow(1 - t, 3);
      const n = from + (to - from) * eased;
      this.shown = n;
      if (t < 1) {
        this.write(formatCount(n, this.countUpFormat));
        this.raf = requestAnimationFrame(tick);
      } else {
        this.finish(to);
      }
    };
    this.zone.runOutsideAngular(() => {
      this.raf = requestAnimationFrame(tick);
    });
  }

  ngOnDestroy(): void {
    this.cancel();
  }

  private finish(to: number): void {
    this.raf = 0;
    this.shown = to;
    this.write(formatCount(to, this.countUpFormat));
  }

  private cancel(): void {
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  private write(text: string): void {
    this.el.nativeElement.textContent = text;
  }
}
