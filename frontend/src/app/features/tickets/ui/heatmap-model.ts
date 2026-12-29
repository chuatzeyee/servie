// Pure helpers for tk-heatmap: ramp steps, the busiest slot and wording.

import { fmtInt } from './chart-math';

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const HOURS_PER_DAY = 24;
export const STEPS = 5;
/** Below this many busy cells a percentile is noise; the ramp then tops out at the maximum. */
const MIN_CELLS_FOR_CAP = 20;
const CAP_PERCENTILE = 0.95;

export interface Pos {
  day: number;
  hour: number;
}

export const pad2 = (n: number): string => String(n).padStart(2, '0');
export const slot = (hour: number): string => `${pad2(hour)}:00-${pad2(hour + 1)}:00`;
export const tickets = (n: number): string => `${fmtInt(n)} ${n === 1 ? 'ticket' : 'tickets'}`;

/** Arrow-key moves across the day x hour grid (Home/End jump within the day). */
export const MOVES: Record<string, (p: Pos, first: number, last: number) => Pos> = {
  ArrowLeft: (p, first) => ({ ...p, hour: Math.max(first, p.hour - 1) }),
  ArrowRight: (p, _f, last) => ({ ...p, hour: Math.min(last, p.hour + 1) }),
  ArrowUp: (p) => ({ ...p, day: Math.max(0, p.day - 1) }),
  ArrowDown: (p) => ({ ...p, day: Math.min(DAYS.length - 1, p.day + 1) }),
  Home: (p, first) => ({ ...p, hour: first }),
  End: (p, _f, last) => ({ ...p, hour: last }),
};

/** Transposed grid (hours down, days across): the arrows move the other way. */
export const MOVES_T: Record<string, (p: Pos, first: number, last: number) => Pos> = {
  ArrowUp: (p, first) => ({ ...p, hour: Math.max(first, p.hour - 1) }),
  ArrowDown: (p, _f, last) => ({ ...p, hour: Math.min(last, p.hour + 1) }),
  ArrowLeft: (p) => ({ ...p, day: Math.max(0, p.day - 1) }),
  ArrowRight: (p) => ({ ...p, day: Math.min(DAYS.length - 1, p.day + 1) }),
  Home: (p) => ({ ...p, day: 0 }),
  End: (p) => ({ ...p, day: DAYS.length - 1 }),
};

/**
 * Top of the colour ramp: the 95th percentile of busy in-window cells (nearest rank), so one outlier hour
 * cannot push every other cell into the first step. Small samples use the maximum.
 */
export function rampCap(values: number[]): number {
  const busy = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (!busy.length) return 0;
  if (busy.length < MIN_CELLS_FOR_CAP) return busy[busy.length - 1];
  return busy[Math.max(0, Math.ceil(CAP_PERCENTILE * busy.length) - 1)];
}

/** Ramp step 0..5 for a value against the cap (values over the cap use the top step). */
export function stepOf(value: number, cap: number): number {
  return value > 0 && cap > 0 ? Math.min(STEPS, Math.max(1, Math.ceil((value / cap) * STEPS))) : 0;
}

/** Share of --duty-hover mixed into --raise for ramp steps 1..5 (step 0 = no tickets). */
const MIX = [0, 18, 36, 56, 78, 100];

/** Fill for a ramp step, derived from theme tokens so light and projector themes follow. */
export function fill(step: number): string {
  if (step <= 0) return 'var(--line-soft)';
  return `color-mix(in oklab, var(--duty-hover, #ff8a45) ${MIX[Math.min(STEPS, step)]}%, var(--raise, #25211c))`;
}

/** The single busiest weekday-hour across all 24 hours (first wins on ties); null when empty. */
export function peakOf(values: number[][]): (Pos & { value: number }) | null {
  return values.reduce<(Pos & { value: number }) | null>(
    (best, day, d) => day.reduce((b, value, hour) => (value > (b?.value ?? 0) ? { day: d, hour, value } : b), best),
    null,
  );
}
