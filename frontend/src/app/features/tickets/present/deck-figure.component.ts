import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, NgZone, afterNextRender, effect, inject, input,
} from '@angular/core';

const COUNT_MS = 800;

/** '5,422' -> 5422 with no decimals; '16.3' -> 16.3 with one. Null when the text is not a plain number. */
function parse(text: string): { n: number; decimals: number } | null {
  if (!/^-?[\d,]+(\.\d+)?$/.test(text)) return null;
  const n = Number(text.replace(/,/g, ''));
  return Number.isFinite(n) ? { n, decimals: text.split('.')[1]?.length ?? 0 } : null;
}

function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * A giant mono figure ('5,422', '16.3') that counts up when it first shows or changes. Monospace gives the
 * separator a full digit's width, which reads as '5 , 422' at slide size, so separators are drawn tighter.
 * Frames are written straight to the DOM outside Angular; screen readers get only the final number.
 *
 * Inside .proportional-digits the typeface's digits are proportional, so a count-up would
 * jitter: instead each digit rises out of its own mask, 50 ms apart, once its slide section starts
 * (--n-at); when the figure changes, only the digits that changed roll, at once.
 */
@Component({
  selector: 'app-deck-figure',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span class="visually-hidden">{{ value() }}</span><span #out class="out" aria-hidden="true"></span>`,
  styles: `
    :host { font-family: var(--font-mono); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .out ::ng-deep .sep { margin-inline: -0.11em; }
    :host-context(.proportional-digits) .out ::ng-deep .sep { margin-inline: 0; }
    .out ::ng-deep .dm { display: inline-block; overflow: hidden; padding-block: 0.12em; margin-block: -0.12em; vertical-align: bottom; }
    .out ::ng-deep .d { display: inline-block; }
    .out ::ng-deep .d.roll { animation: d-roll 900ms var(--ease-out) both; animation-delay: calc(var(--n-at, 0ms) + 120ms + var(--k) * 50ms); }
    .out ::ng-deep .d.tick { animation: d-roll 700ms var(--ease-out) both; animation-delay: calc(var(--k) * 40ms); }
    @keyframes d-roll { from { transform: translateY(105%); } }
  `,
})
export class DeckFigureComponent {
  /** Already formatted, e.g. fmtInt(5422) or fmt1(16.3). */
  readonly value = input.required<string>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly zone = inject(NgZone);
  private shown: number | null = null;
  /** The text last rolled in (inside .proportional-digits), to roll only the digits that change. */
  private rolled: string | null = null;
  private raf = 0;

  constructor() {
    const injector = inject(Injector);
    effect(() => {
      const text = this.value();
      afterNextRender(() => this.show(text), { injector });
    });
    inject(DestroyRef).onDestroy(() => cancelAnimationFrame(this.raf));
  }

  private show(text: string): void {
    cancelAnimationFrame(this.raf);
    if (this.host.closest('.proportional-digits') && !reducedMotion()) return this.roll(text);
    const target = parse(text);
    if (!target || reducedMotion() || this.shown === target.n) {
      this.shown = target?.n ?? null;
      return this.write(text);
    }
    const from = this.shown ?? 0;
    const fmt = new Intl.NumberFormat('en-GB', { minimumFractionDigits: target.decimals, maximumFractionDigits: target.decimals });
    const start = performance.now();
    const tick = (now: number): void => {
      const t = Math.min(1, (now - start) / COUNT_MS);
      const eased = 1 - Math.pow(1 - t, 3);
      this.shown = from + (target.n - from) * eased;
      if (t < 1) {
        this.write(fmt.format(this.shown));
        this.raf = requestAnimationFrame(tick);
      } else {
        this.shown = target.n;
        this.write(text);
      }
    };
    this.write(fmt.format(from));
    this.zone.runOutsideAngular(() => (this.raf = requestAnimationFrame(tick)));
  }

  /** Each digit in its own mask, rolling in: all of them the first time, then only those that changed. */
  private roll(text: string): void {
    const out = this.host.querySelector('.out');
    const before = this.rolled;
    this.rolled = text;
    this.shown = parse(text)?.n ?? null;
    if (!out) return;
    let k = 0;
    const nodes = [...text].map((ch, i) => {
      if (ch === ',' || ch === '.') {
        const sep = document.createElement('span');
        sep.className = 'sep';
        sep.textContent = ch;
        return sep;
      }
      const was = before === null ? undefined : before[before.length - (text.length - i)];
      const digit = document.createElement('span');
      digit.className = before === null ? 'd roll' : was === ch ? 'd' : 'd tick';
      digit.style.setProperty('--k', String(k++));
      digit.textContent = ch;
      const mask = document.createElement('span');
      mask.className = 'dm';
      mask.append(digit);
      return mask;
    });
    out.replaceChildren(...nodes);
  }

  /** Digits as text, each separator in its own tightened span. */
  private write(text: string): void {
    const out = this.host.querySelector('.out');
    if (!out) return;
    const nodes = text
      .split(/([,.])/)
      .filter((t) => t !== '')
      .map((t) => {
        if (t !== ',' && t !== '.') return document.createTextNode(t);
        const sep = document.createElement('span');
        sep.className = 'sep';
        sep.textContent = t;
        return sep;
      });
    out.replaceChildren(...nodes);
  }
}
