// Pure helpers for the Reports view: team selection, digest tiles, coverage notes, filenames, mailto.
import { Dataset, FacetRow, Gap, Report, Sources } from '../models';
import { accountedThrough, expectedThrough } from '../state/coverage';
import { DateRange, formatDay } from '../state/period';
import { Accent, fmtInt } from '../ui/chart-math';
import { storageKey } from '../../../core/edition';

/** Per-browser team selection; [] means all teams. */
export const TEAMS_KEY = storageKey('reportTeams');

export interface TeamChip {
  label: string;
  /** Tickets in the period; null when the team list could not be loaded. */
  count: number | null;
  selected: boolean;
}

export interface DigestTile {
  key: string;
  label: string;
  value: number;
  /** The whole period sits in a data gap: the value is unknown, not zero. */
  noData?: boolean;
  deltaPct: number | null;
  deltaAbs: number | null;
  hint: string;
  accent: Accent | null;
}

const DATASETS: readonly { ds: Dataset; label: string; noun: string; accent: Accent }[] = [
  { ds: 'interaction', label: 'Walk-ups', noun: 'walk-up', accent: 'walkup' },
  { ds: 'incident', label: 'Incidents', noun: 'incident', accent: 'incident' },
];

/** A stored team list, or [] (all teams) when the value is missing, broken or not a list of names. */
export function parseTeams(raw: string | null): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const names = parsed.filter((t): t is string => typeof t === 'string' && t.trim() !== '');
  return [...new Set(names)];
}

export function toggleTeam(selected: readonly string[], team: string): string[] {
  return selected.includes(team) ? selected.filter((t) => t !== team) : [...selected, team];
}

/**
 * Every team with tickets in the period, plus selected teams that have none (so they can be cleared).
 * `all` null means the team list is unknown (it failed to load): only the selected teams, without counts.
 */
export function teamChips(all: readonly FacetRow[] | null, selected: readonly string[]): TeamChip[] {
  if (all === null) return selected.map((label) => ({ label, count: null, selected: true }));
  const known = all.map((t) => ({ label: t.label, count: t.count, selected: selected.includes(t.label) }));
  const absent = selected
    .filter((t) => !all.some((row) => row.label === t))
    .map((label) => ({ label, count: 0, selected: true }));
  return [...known, ...absent];
}

export function pngFilename(report: Report, name: string): string {
  return `${name}_${report.period.date_from}_${report.period.date_to}.png`;
}

/** A mailto: link with the subject and body filled in (RFC 6068: CRLF line breaks, percent-encoded). */
export function mailtoUrl(subject: string, body: string): string {
  const crlf = body.replace(/\r?\n/g, '\r\n');
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(crlf)}`;
}

const difference = (cur: number, prev: number, pct: number | null): number | null =>
  pct === null ? null : cur - prev;

/** Headline numbers: the total and each dataset, with deltas only where a comparison exists. */
export function digestTiles(report: Report, uncovered: readonly Dataset[] = []): DigestTile[] {
  const previous = (n: number): string => `Previous period: ${fmtInt(n)}`;
  const total: DigestTile = {
    key: 'total',
    label: 'Tickets',
    value: report.total,
    deltaPct: report.delta_pct,
    deltaAbs: difference(report.total, report.prev_total, report.delta_pct),
    hint: previous(report.prev_total),
    accent: null,
  };
  const datasets = DATASETS.map(({ ds, label, accent }): DigestTile => {
    const d = report.datasets.find((x) => x.dataset === ds);
    const top = d?.topics[0];
    return {
      key: ds,
      label,
      value: d?.total ?? 0,
      deltaPct: d?.delta_pct ?? null,
      deltaAbs: d ? difference(d.total, d.prev, d.delta_pct) : null,
      hint: !d
        ? `No ${label.toLowerCase()} this period or the one before`
        : top
          ? `Top topic: ${top.label} (${fmtInt(top.count)})`
          : previous(d.prev),
      accent,
      ...(uncovered.includes(ds) ? { noData: true, deltaPct: null, deltaAbs: null, hint: `No ${label.toLowerCase()} data for this period` } : {}),
    };
  });
  return [total, ...datasets];
}

/**
 * Datasets that do not cover the whole period: never uploaded, or ending before it does.
 * Mirrors the backend stale check (ticket_insights._stale) through the shared `expectedThrough` and
 * `accountedThrough` (walk-ups through Friday cover the weekend):
 * an export pulled today never covers today, so data is expected through min(to, yesterday).
 */
export function coverageNotes(sources: Sources | null, range: DateRange, today: Date): string[] {
  if (!sources) return [];
  const expected = expectedThrough(range.to, today);
  return DATASETS.flatMap(({ ds, noun }) => {
    const set = sources.datasets.find((d) => d.dataset === ds);
    const last = set?.last?.slice(0, 10) ?? null;
    if (!last) return [`No ${noun} data uploaded yet, so the report leaves ${noun}s out`];
    const stale =
      expected && accountedThrough(ds, last)! < expected
        ? [`No ${noun} data after ${formatDay(last, false)}. Upload the latest export`]
        : [];
    const gaps = openGaps(set?.gaps ?? [], range).map(
      (g) => `No ${noun} data ${formatDay(g.from)} to ${formatDay(g.to)}, so ${noun} numbers are incomplete`,
    );
    return [...gaps, ...stale];
  });
}

/** Unacknowledged gaps overlapping the range (an acknowledged gap is a known closure, not missing data). */
function openGaps(gaps: readonly Gap[], range: DateRange): Gap[] {
  return gaps.filter((g) => !g.acknowledged && g.from <= range.to && g.to >= range.from);
}

/** Datasets with no data at all in the range: it falls wholly inside an unacknowledged gap. */
export function uncoveredDatasets(sources: Sources | null, range: DateRange): Dataset[] {
  return (sources?.datasets ?? [])
    .filter((d) => openGaps(d.gaps, range).some((g) => g.from <= range.from && g.to >= range.to))
    .map((d) => d.dataset);
}

/** The last day any dataset has data for (the report always covers both); `accounted` judges coverage. */
export function freshestData(sources: Sources | null, accounted = false): string | null {
  const lasts = (sources?.datasets ?? [])
    .map((d) => {
      const last = d.last?.slice(0, 10) ?? null;
      return (accounted ? accountedThrough(d.dataset, last) : last) ?? '';
    })
    .filter((d) => d !== '')
    .sort();
  return lasts.at(-1) ?? null;
}
