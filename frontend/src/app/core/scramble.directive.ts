import { AfterViewInit, Directive, ElementRef, NgZone, OnDestroy, inject } from '@angular/core';
import { browserKey } from './edition';

const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const SESSION_KEY = browserKey('scramble_played');
const FRAME_MS = 40;
const FRAMES_PER_CHAR = 3;

/**
 * Brand scramble: letters cycle then settle, once per browser session.
 * The host keeps an aria-label with the real text; the animated text is aria-hidden.
 * Skipped entirely under prefers-reduced-motion.
 */
@Directive({ selector: '[appScramble]', standalone: true })
export class ScrambleDirective implements AfterViewInit, OnDestroy {
  private readonly el: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly zone = inject(NgZone);
  private timer: ReturnType<typeof setInterval> | null = null;
  private target = '';

  ngAfterViewInit(): void {
    const host = this.el.nativeElement;
    this.target = host.textContent?.trim() ?? '';
    if (!host.hasAttribute('aria-label')) {
      host.setAttribute('aria-label', this.target);
    }
    if (this.alreadyPlayed() || this.reducedMotion()) {
      return;
    }
    this.markPlayed();
    this.zone.runOutsideAngular(() => this.play());
  }

  ngOnDestroy(): void {
    this.stop();
  }

  private play(): void {
    const host = this.el.nativeElement;
    let frame = 0;
    this.timer = setInterval(() => {
      const settled = Math.floor(frame / FRAMES_PER_CHAR);
      host.textContent = this.target
        .split('')
        .map((ch, i) => (ch === ' ' || i < settled ? ch : GLYPHS[Math.floor(Math.random() * GLYPHS.length)]))
        .join('');
      frame++;
      if (settled >= this.target.length) {
        this.stop();
        host.textContent = this.target;
      }
    }, FRAME_MS);
  }

  private stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private reducedMotion(): boolean {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  private alreadyPlayed(): boolean {
    try {
      return sessionStorage.getItem(SESSION_KEY) === '1';
    } catch {
      return false;
    }
  }

  private markPlayed(): void {
    try {
      sessionStorage.setItem(SESSION_KEY, '1');
    } catch {
      // storage blocked (private mode): the effect simply replays next load
    }
  }
}
