// Geometry and formatting helpers shared by the Ticket Analyser chart primitives.
// Everything except `hostWidth` (an injection-context helper) is pure and DOM-free.

import { DestroyRef, ElementRef, Signal, inject, signal } from '@angular/core';

export type ChartSize = 'compact' | 'present';

/** Minimum painted height for a non-zero bar, so tiny values never vanish. */
export const MIN_BAR = 2;
/** Surface gap between touching marks (stacked segments). */
export const GAP = 2;
/** Radius of the rounded data end of a bar or column. */
export const RADIUS = 4;
/** Compact columns never grow thicker than this, whatever the band width. */
export const MAX_BAR = 44;
/** Projector-size columns. */
export const MAX_BAR_PRESENT = 72;

/** Widest column for a chart size. */
export function maxBar(size: ChartSize): number {
  return size === 'present' ? MAX_BAR_PRESENT : MAX_BAR;
}

const NICE_STEPS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
const SMALL_MAXIMA = [1, 2, 3, 4, 6, 8, 10];
const DEFAULT_TICKS = 4;
const EPSILON = 1e-9;

/** Height of a bar for `value` on an axis `0..max` drawn over `plot` pixels: exact proportion. */
export function barHeight(value: number, max: number, plot: number): number {
  if (!(value > 0) || !(max > 0) || !(plot > 0)) return 0;
  return Math.max(MIN_BAR, (value / max) * plot);
}

/** Smallest "nice" axis maximum >= v whose quarter steps are whole numbers. */
export function niceMax(v: number): number {
  if (!(v > 0)) return 1;
  const small = SMALL_MAXIMA.find((m) => m >= v);
  if (small !== undefined) return small;
  const raw = v / DEFAULT_TICKS;
  const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
  const factor = NICE_STEPS.find((s) => s * magnitude >= raw - EPSILON) ?? 10;
  return Math.ceil(factor * magnitude) * DEFAULT_TICKS;
}

/** Evenly spaced ticks from 0 to max; prefers whole-number steps for whole-number maxima. */
export function ticks(max: number, count = DEFAULT_TICKS): number[] {
  if (!(max > 0) || count < 1) return [0];
  let n = count;
  if (Number.isInteger(max)) {
    while (n > 1 && !Number.isInteger(max / n)) n--;
  }
  return Array.from({ length: n + 1 }, (_, i) => (max / n) * i);
}

/** Which labels to draw so that at most `maxLabels` are visible, evenly spread from the first. */
export function thin(labels: string[], maxLabels: number): boolean[] {
  const step = Math.max(1, Math.ceil(labels.length / Math.max(1, maxLabels)));
  return labels.map((_, i) => i % step === 0);
}

/** SVG path for a column: rounded data end at `top`, square where it meets `bottom`. */
export function columnPath(x: number, width: number, top: number, bottom: number, rounded = true): string {
  const h = bottom - top;
  if (!(h > 0) || !(width > 0)) return '';
  const r = rounded ? Math.min(RADIUS, width / 2, h) : 0;
  const right = x + width;
  if (r === 0) return `M${x},${bottom}V${top}H${right}V${bottom}Z`;
  return (
    `M${x},${bottom}V${top + r}A${r},${r} 0 0 1 ${x + r},${top}` +
    `H${right - r}A${r},${r} 0 0 1 ${right},${top + r}V${bottom}Z`
  );
}

export interface Segment {
  index: number; // position of the value in the input array
  top: number;
  bottom: number;
}

/**
 * Splits a column of `height` (ending at `base`) into stacked segments, bottom first,
 * separated by a surface gap. The outer extent stays exactly `height`, so column
 * heights remain proportional; each visible segment is at least 1px.
 */
export function stack(values: number[], height: number, base: number): Segment[] {
  const parts = values.map((v, index) => ({ v: Math.max(0, v), index })).filter((p) => p.v > 0);
  const sum = parts.reduce((s, p) => s + p.v, 0);
  if (!parts.length || !(height > 0)) return [];
  const room = height - GAP * (parts.length - 1);
  if (room < parts.length) {
    const largest = parts.reduce((a, b) => (b.v > a.v ? b : a));
    return [{ index: largest.index, top: base - height, bottom: base }];
  }
  const raw = parts.map((p) => Math.max(1, (p.v / sum) * room));
  const excess = raw.reduce((s, h) => s + h, 0) - room;
  const biggest = raw.indexOf(Math.max(...raw));
  const sizes = raw.map((h, i) => (i === biggest ? h - excess : h));
  return parts.reduce<Segment[]>((segs, p, i) => {
    const bottom = segs.length ? segs[segs.length - 1].top - GAP : base;
    return [...segs, { index: p.index, top: bottom - sizes[i], bottom }];
  }, []);
}

/** Whole number with thousands separators: 12345 -> "12,345". */
export function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

/** Up to one decimal with thousands separators: 12.34 -> "12.3", 12 -> "12". */
export function fmt1(n: number): string {
  return n.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

/** Mean of the values, 0 for an empty list. */
export function mean(values: number[]): number {
  return values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0;
}

/** Fill colour token for a series kind; the hex is the value used until the token exists. */
export const SERIES_COLOR = {
  issue: 'var(--c-issue, #ff6b1a)',
  enquiry: 'var(--c-enquiry, #7c9cf0)',
  incident: 'var(--c-incident, #e8344e)',
  walkup: 'var(--c-walkup, #3fb8a8)',
} as const;

export type Accent = keyof typeof SERIES_COLOR;

/** Pointer x in viewBox units, given the svg's rendered box and its viewBox width. */
export function toViewBoxX(clientX: number, box: DOMRect, viewBoxWidth: number): number {
  return box.width > 0 ? ((clientX - box.left) * viewBoxWidth) / box.width : 0;
}

/**
 * Live content width of the host element, so SVG viewBox units equal CSS pixels
 * (crisp text, true 4px radii). Call from a component constructor.
 */
export function hostWidth(initial: number): Signal<number> {
  const width = signal(initial);
  const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  const observer = new ResizeObserver(([entry]) => {
    const next = Math.round(entry?.contentRect.width ?? 0);
    if (next > 0 && next !== width()) width.set(next);
  });
  observer.observe(host);
  inject(DestroyRef).onDestroy(() => observer.disconnect());
  return width.asReadonly();
}

export interface ChartLayout {
  font: number; // axis and label text, px
  left: number; // y-axis label band
  right: number;
  top: number;
  bottom: number; // x-axis label band
  labelGap: number; // minimum px between visible x labels
}

/** Plot margins per size; the projector size scales text and bands up together. */
export const CHART_LAYOUT: Record<ChartSize, ChartLayout> = {
  compact: { font: 12, left: 40, right: 12, top: 18, bottom: 24, labelGap: 60 },
  present: { font: 16, left: 60, right: 16, top: 26, bottom: 34, labelGap: 88 },
};

/** Mono glyph width as a share of the font size (IBM Plex Mono). */
const MONO_ADVANCE = 0.6;

/** Centre-to-centre spacing x labels need: the configured gap, or the widest label plus breathing room. */
export function labelSpacing(labels: string[], font: number, minGap: number): number {
  const widest = labels.reduce((m, l) => Math.max(m, l.length), 0) * font * MONO_ADVANCE;
  return Math.max(minGap, widest + 18);
}
