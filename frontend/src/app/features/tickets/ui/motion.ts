// Shared motion helpers for the Ticket Analyser: reduced-motion awareness and rAF tweens.
// Every JavaScript-driven animation reads `reducedMotion` (or prefersReducedMotion()) so a
// "reduce" preference makes values land at once.

import { DestroyRef, NgZone, Signal, computed, effect, inject, signal, untracked } from '@angular/core';

/** The motion tokens in styles/_tokens.scss (--dur-1..4, --ease-out), for script-driven animation. */
export const DUR = { 1: 140, 2: 240, 3: 420, 4: 700 } as const;
export const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';

/** Default duration for a value change, --dur-3 (the first paint uses COUNT_MS). */
export const TWEEN_MS = DUR[3];
/** Duration of a first-paint count-up, --dur-4 (same as the CountUpDirective). */
export const COUNT_MS = DUR[4];

const QUERY = '(prefers-reduced-motion: reduce)';

/** True when the user asked for reduced motion (false outside a browser). */
export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia(QUERY).matches;
}

/** Live match of a media query (false outside a browser). Call from an injection context. */
export function mediaSignal(query: string): Signal<boolean> {
  const supported = typeof matchMedia === 'function';
  const value = signal(supported && matchMedia(query).matches);
  if (!supported) return value.asReadonly();
  const mq = matchMedia(query);
  const onChange = (e: MediaQueryListEvent) => value.set(e.matches);
  mq.addEventListener?.('change', onChange);
  inject(DestroyRef).onDestroy(() => mq.removeEventListener?.('change', onChange));
  return value.asReadonly();
}

/** Live reduced-motion preference. Call from an injection context. */
export function reducedMotionSignal(): Signal<boolean> {
  return mediaSignal(QUERY);
}

/** Phone layout (shared breakpoint with styles.scss). */
export const PHONE_QUERY = '(max-width: 600px)';
/** Tablet and phone: the app shell switches to top bar + bottom bar. */
export const COMPACT_QUERY = '(max-width: 1000px)';

/** easeOutCubic: fast start, gentle landing. */
export function easeOut(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/** Element-wise interpolation; arrays of different length jump to `to`. */
export function lerpSeries(from: readonly number[], to: readonly number[], t: number): number[] {
  if (from.length !== to.length) return [...to];
  return to.map((v, i) => from[i] + (v - from[i]) * t);
}

interface TweenOptions {
  /** Duration of later changes. */
  ms?: number;
  /** Duration of the very first change (from zeros). 0 = land at once on first paint. */
  firstMs?: number;
}

/**
 * A signal that follows `src` element-wise with an easeOutCubic tween. Arrays of a different length
 * (a new bucket count) jump straight to the new values so the caller can replay its entrance instead.
 * Runs requestAnimationFrame outside Angular and writes the signal, which schedules change detection.
 * Call from an injection context.
 */
export function tweenSeries(src: Signal<readonly number[]>, opts: TweenOptions = {}): Signal<number[]> {
  const ms = opts.ms ?? TWEEN_MS;
  const firstMs = opts.firstMs ?? 0;
  const zone = inject(NgZone);
  // inputs are not readable during construction: start empty and let the first effect run fill it in
  const shown = signal<number[]>([]);
  let raf = 0;
  let first = true;

  const cancel = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };

  effect(() => {
    const target = [...src()];
    untracked(() => {
      cancel();
      const from = first ? target.map(() => 0) : shown();
      const duration = first ? firstMs : ms;
      first = false;
      if (!duration || from.length !== target.length || prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
        shown.set(target);
        return;
      }
      const start = performance.now();
      const tick = (now: number) => {
        const t = Math.min(1, (now - start) / duration);
        shown.set(lerpSeries(from, target, easeOut(t)));
        raf = t < 1 ? requestAnimationFrame(tick) : 0;
      };
      zone.runOutsideAngular(() => (raf = requestAnimationFrame(tick)));
    });
  }, { allowSignalWrites: true });
  inject(DestroyRef).onDestroy(cancel);
  return shown.asReadonly();
}

/** Single-number variant of tweenSeries; null passes straight through (and the next value lands at once). */
export function tweenNumber(src: Signal<number | null>, opts: TweenOptions = {}): Signal<number | null> {
  const series = tweenSeries(computed(() => {
    const v = src();
    return v === null || !Number.isFinite(v) ? [] : [v];
  }), opts);
  return computed(() => {
    const target = src();
    return target === null ? null : (series()[0] ?? target);
  });
}

/**
 * tweenSeries for a list whose length can change: callers read `pick(tweened, target)` to fall back to the
 * target while the tween has not caught up with a new length.
 */
export function pick(tweened: readonly number[], target: readonly number[]): readonly number[] {
  return tweened.length === target.length ? tweened : target;
}

/** Mouse (or an untyped synthetic pointer): hover semantics; touch and pen use tap semantics. */
export function isMouse(event: PointerEvent): boolean {
  return event.pointerType !== 'touch' && event.pointerType !== 'pen';
}
