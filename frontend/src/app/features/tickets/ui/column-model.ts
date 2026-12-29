// Pure geometry and wording for tk-column-chart (kept apart so the component stays small).

import { SeriesPoint } from '../models';
import { ChartLayout, SERIES_COLOR, barHeight, columnPath, fmtInt, labelSpacing, mean, stack, thin } from './chart-math';

export const SINGLE_COLOR = 'var(--c-single, #ff6b1a)';
/** Values tweened per bucket: total, issues, enquiries, previous. */
export const VALUES_PER_POINT = 4;
const MIN_AVG_BUCKETS = 3;
const TALL = 0.7; // columns taller than this share of the plot get their tooltip beside them

export type SeriesFocus = 'issue' | 'enquiry' | null;

export interface Seg { d: string; fill: string; kind: 'issue' | 'enquiry' | 'single' }

export interface Column {
  point: SeriesPoint;
  track: string; // replays the entrance only when the bucket count changes
  cx: number;
  x: number; // hit area (whole band)
  bandW: number;
  barX: number;
  barW: number;
  top: number;
  shown: number; // tweened total for the peak label
  segs: Seg[];
  outline: string; // whole-column path for the partial-bucket edge ('' for an empty bucket)
  prevY: number | null;
  showLabel: boolean;
  aria: string;
}

export interface LegendItem { label: string; kind: 'swatch' | 'marker' | 'dash' | 'partial'; color: string; focus: SeriesFocus }

export interface Frame {
  layout: ChartLayout;
  width: number;
  baseY: number;
  plotH: number;
  plotW: number;
  max: number;
  maxBar: number;
  stacked: boolean;
  hasPrev: boolean;
  showPrev: boolean;
}

/** Mean of complete buckets; null when fewer than three buckets are complete or the mean is zero. */
export function averageOf(points: SeriesPoint[]): number | null {
  const complete = points.filter((p) => !p.partial && !p.gap);
  if (complete.length < MIN_AVG_BUCKETS) return null;
  const value = mean(complete.map((p) => p.total));
  return value > 0 ? value : null;
}

/** 'week' | 'month' | 'day', from the bucket keys. */
export function bucketWord(points: SeriesPoint[]): string {
  const [a, b] = points;
  if (!a) return 'period';
  if (a.key.length === 7) return 'month';
  return b && Math.round((Date.parse(b.key) - Date.parse(a.key)) / 86_400_000) === 7 ? 'week' : 'day';
}

export function buildColumns(points: SeriesPoint[], values: number[], f: Frame): Column[] {
  const n = points.length;
  const band = n ? f.plotW / n : 0;
  const barW = Math.min(f.maxBar, band * 0.62);
  const labels = points.map((p) => p.label);
  const gap = labelSpacing(labels, f.layout.font, f.layout.labelGap);
  const visible = thin(labels, Math.floor(f.plotW / gap));
  const lastLabel = visible.lastIndexOf(true);
  return points.map((point, i) => {
    const at = (k: number) => values[i * VALUES_PER_POINT + k] ?? 0;
    const total = at(0);
    const cx = f.layout.left + band * (i + 0.5);
    const x = cx - barW / 2;
    const h = barHeight(total, f.max, f.plotH);
    const top = f.baseY - h;
    const withPrev = f.hasPrev && point.prev !== null;
    return {
      point, track: `${n}:${i}`, cx, top, bandW: band, x: cx - band / 2, barX: x, barW, shown: total,
      segs: segments(at(1), at(2), x, barW, h, f),
      outline: columnPath(x + 0.75, barW - 1.5, top + 0.75, f.baseY),
      prevY: withPrev ? f.baseY - barHeight(at(3), f.max, f.plotH) : null,
      // the last bucket is labelled too whenever it has room
      showLabel: visible[i] || (i === n - 1 && lastLabel >= 0 && (i - lastLabel) * band >= gap),
      aria: describe(point, f),
    };
  });
}

function segments(issues: number, enquiries: number, x: number, w: number, h: number, f: Frame): Seg[] {
  const base = f.baseY;
  if (!f.stacked || issues + enquiries <= 0) {
    const d = columnPath(x, w, base - h, base);
    return d ? [{ d, fill: SINGLE_COLOR, kind: 'single' }] : [];
  }
  const kinds = ['issue', 'enquiry'] as const;
  const fills = [SERIES_COLOR.issue, SERIES_COLOR.enquiry];
  const segs = stack([issues, enquiries], h, base);
  return segs.map((s, i) => ({
    d: columnPath(x, w, s.top, s.bottom, i === segs.length - 1),
    fill: fills[s.index],
    kind: kinds[s.index],
  }));
}

export function describe(p: SeriesPoint, f: Pick<Frame, 'stacked' | 'showPrev'>): string {
  const parts = [`${p.label}: ${fmtInt(p.total)} ${p.total === 1 ? 'ticket' : 'tickets'}`];
  if (f.stacked) parts.push(`${fmtInt(p.issues)} issues`, `${fmtInt(p.enquiries)} enquiries`);
  if (f.showPrev && p.prev !== null) parts.push(`previous period ${fmtInt(p.prev)}`);
  if (p.partial) parts.push('partial period');
  if (p.gap) parts.push('data gap');
  return parts.join(', ');
}

export function legendItems(points: SeriesPoint[], stacked: boolean, hasPrev: boolean, hasAverage: boolean): LegendItem[] {
  return [
    ...(stacked
      ? [
          { label: 'Issues', kind: 'swatch' as const, color: SERIES_COLOR.issue, focus: 'issue' as const },
          { label: 'Enquiries', kind: 'swatch' as const, color: SERIES_COLOR.enquiry, focus: 'enquiry' as const },
        ]
      : [{ label: 'Tickets', kind: 'swatch' as const, color: SINGLE_COLOR, focus: null }]),
    ...(hasPrev ? [{ label: 'Previous period', kind: 'marker' as const, color: 'var(--ink-2)', focus: null }] : []),
    ...(hasAverage ? [{ label: 'Average', kind: 'dash' as const, color: 'var(--ink-3)', focus: null }] : []),
    ...(points.some((p) => p.partial)
      ? [{ label: `Partial ${bucketWord(points)}`, kind: 'partial' as const, color: 'var(--ink-2)', focus: null }]
      : []),
  ];
}

export interface TipSpot { place: string; x: number; y: number }

/** Tooltip placement: above short columns (clamped to the plot), beside tall ones so it never covers the legend. */
export function tipSpot(c: Column, width: number, plotTop: number, plotH: number): TipSpot {
  if (c.top - plotTop < plotH * (1 - TALL)) {
    const left = c.cx > width * 0.55;
    return { place: left ? 'side-l' : 'side-r', x: left ? c.barX - 8 : c.barX + c.barW + 8, y: plotTop };
  }
  const edge = c.cx < width * 0.12 ? ' start' : c.cx > width * 0.88 ? ' end' : '';
  return { place: `above${edge}`, x: c.cx, y: Math.max(c.top, plotTop) };
}

export function note(point: SeriesPoint): string {
  return point.gap ? 'data gap' : point.partial ? 'partial period' : '';
}
