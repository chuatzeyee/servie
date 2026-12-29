// Text with its stat figures marked, so Home sets every figure in the app's figure face (IBM Plex Mono 600,
// tabular) and the words around it in Inter. Dates and week names are words, never figures.
import { fmtInt } from '../tickets/ui/chart-math';

export interface Run {
  text: string;
  /** A stat figure: a count, a percentage, a range end. */
  fig: boolean;
}

/** A figure run: a count formatted with thousands separators, or text already formatted ('6%'). */
export function fig(value: number | string): Run {
  return { text: typeof value === 'number' ? fmtInt(value) : value, fig: true };
}

/** Words and figures in reading order; empty parts are dropped. runs('up from ', fig(4)) */
export function runs(...parts: (string | Run)[]): Run[] {
  return parts
    .map((p) => (typeof p === 'string' ? { text: p, fig: false } : p))
    .filter((r) => r.text !== '');
}

/** The runs as one plain string, for accessible names and tests. */
export function plain(text: readonly Run[]): string {
  return text.map((r) => r.text).join('');
}
