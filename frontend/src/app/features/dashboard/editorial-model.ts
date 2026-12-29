// Pure view-model rules for Home's Editorial layout: the week sentence, the two channel facts,
// the What changed rows and the data line. Every string uses plain punctuation, and every stat figure
// in them is a marked run so it is set in the app's figure face.
import { Dataset, Finding, FindingKind, Insight, Normal, RankRow, Sources, TicketFilters } from '../tickets/models';
import { DateRange, addDays, formatDay, parseIso, toIso } from '../tickets/state/period';
import { fmtInt } from '../tickets/ui/chart-math';
import { DELTA_MIN_BASE, eyebrow, weekName } from './pulse-model';
import { Run, fig, plain, runs } from './text-runs';

export type Direction = 'up' | 'down' | 'flat' | 'none';

export interface ChangeWords {
  /** '2% more', '6% fewer', '13 more' (the figure marked), 'about the same', or nothing without a comparison. */
  text: Run[];
  dir: Direction;
}

/** 'Good morning', 'Good afternoon' or 'Good evening' for a local hour. */
export function greetingFor(hour: number): string {
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

/**
 * A change against the week before in words. A whole percent from a base of DELTA_MIN_BASE (or the API's own
 * delta_pct when given), else the count; under 1% reads 'about the same'.
 */
export function changeWords(cur: number, prev: number | null | undefined, pct?: number | null): ChangeWords {
  if (prev === null || prev === undefined) return { text: [], dir: 'none' };
  const diff = cur - prev;
  const percent = pct ?? (prev >= DELTA_MIN_BASE ? (diff / prev) * 100 : null);
  const flat: ChangeWords = { text: runs('about the same'), dir: 'flat' };
  if (percent !== null) {
    if (Math.abs(percent) < 1) return flat;
    return { text: runs(fig(`${Math.round(Math.abs(percent))}%`), percent > 0 ? ' more' : ' fewer'), dir: percent > 0 ? 'up' : 'down' };
  }
  if (diff === 0) return flat;
  return { text: runs(fig(Math.abs(diff)), diff > 0 ? ' more' : ' fewer'), dir: diff > 0 ? 'up' : 'down' };
}

export interface Clause {
  text: Run[];
  /** 'warn' only for 'and above the usual range.' */
  tone: '' | 'warn';
}

/**
 * The sentence the week's total opens: 'tickets last week,' 'and 2% more than the week before'
 * 'and within the usual range.' Each clause stays on one line, so lines break only between phrases.
 */
export function headlineClauses(ins: Insight, week: DateRange, today: Date): Clause[] {
  const t = ins.totals;
  const noun = t.total === 1 ? 'ticket' : 'tickets';
  const when = eyebrow(week, today) === 'Last week' ? 'last week' : `in ${weekName(week.from)}`;
  const tail: Clause[] = [];
  if (t.prev) {
    const c = changeWords(t.total, t.prev.total, t.delta_pct.total);
    tail.push({ text: c.dir === 'flat' ? runs('about the same as the week before') : runs(...c.text, ' than the week before'), tone: '' });
  }
  if (t.normal) tail.push({ text: runs(`${t.normal.status} the usual range`), tone: t.normal.status === 'above' ? 'warn' : '' });
  if (!tail.length) return [{ text: runs(`${noun} ${when}.`), tone: '' }];
  const last = tail.length - 1;
  return [
    { text: runs(`${noun} ${when},`), tone: '' },
    ...tail.map((c, i) => ({ ...c, text: runs(i ? 'and ' : '', ...c.text, i === last ? '.' : '') })),
  ];
}

export interface Fact {
  dataset: Dataset;
  value: number;
  noun: string;
  /** '6% fewer' with its figure marked; empty without a comparison. */
  change: Run[];
  /** Coloured only when the change is notable: a base of 20 or more and a move of at least a fifth. */
  tone: '' | 'up' | 'down';
  aria: string;
}

const NOUN: Record<Dataset, [string, string]> = { interaction: ['walk-up', 'walk-ups'], incident: ['incident', 'incidents'] };
const NOTABLE_SHARE = 0.2;

/** '470 walk-ups, 6% fewer' and '140 incidents, 40% more': the week's two channels against the week before. */
export function channelFacts(ins: Insight): Fact[] {
  const t = ins.totals;
  return (['interaction', 'incident'] as const).map((dataset) => {
    const value = t.by_dataset[dataset];
    const prev = t.prev?.by_dataset[dataset] ?? null;
    const c = changeWords(value, prev);
    const notable = prev !== null && prev >= DELTA_MIN_BASE && Math.abs(value - prev) >= prev * NOTABLE_SHARE;
    const noun = NOUN[dataset][value === 1 ? 0 : 1];
    const against = c.text.length ? `, ${c.dir === 'flat' ? 'about the same as' : `${plain(c.text)} than`} the week before` : '';
    return {
      dataset, value, noun, change: c.text,
      tone: notable && (c.dir === 'up' || c.dir === 'down') ? c.dir : '',
      aria: `${fmtInt(value)} ${noun}${against}. Open the Brief for ${NOUN[dataset][1]}`,
    };
  });
}

/** Findings the sentence or the stale notice already state; Home leaves them out of What changed. */
const SAID_ELSEWHERE = new Set<FindingKind>(['normal', 'volume', 'stale']);

export interface ChangeRow {
  id: string;
  label: string;
  /** The topic's count this week; null for a row that is the finding's own sentence. */
  count: number | null;
  /** 'up from 4' or '39% of tickets' with the figure marked; empty for a sentence row. */
  note: Run[];
  warn: boolean;
  filter: TicketFilters | null;
  aria: string;
}

function noteFor(kind: FindingKind, topic: RankRow): Run[] {
  if (kind === 'riser' && topic.prev) return runs('up from ', fig(topic.prev));
  if (kind === 'faller' && topic.prev !== null) return runs('down from ', fig(topic.prev));
  if (kind === 'new') return runs('new this week');
  if (kind === 'concentration') return runs(fig(`${Math.round(topic.share)}%`), ' of tickets');
  return [];
}

/**
 * What changed, one row per finding: the topic, its count and a short note ('up from 4', 'new this week',
 * '39% of tickets'). Findings without a matching topic keep their own sentence.
 */
export function changeRows(findings: readonly Finding[], topics: readonly RankRow[]): ChangeRow[] {
  return findings
    .filter((f) => !SAID_ELSEWHERE.has(f.kind))
    .map((f) => {
      const topic = f.filter?.topic ? topics.find((t) => t.label === f.filter?.topic) : undefined;
      const note = topic ? noteFor(f.kind, topic) : [];
      const action = f.filter ? '. Open in Explore' : '';
      if (!topic || !note.length) {
        return { id: f.id, label: f.text, count: null, note: [], warn: f.severity === 'warn', filter: f.filter, aria: `${f.text}${action}` };
      }
      return {
        id: f.id, label: topic.label, count: topic.count, note, warn: false, filter: f.filter,
        aria: `${topic.label}: ${fmtInt(topic.count)}, ${plain(note)}${action}`,
      };
    });
}

const DATA_LABEL: Record<Dataset, string> = { interaction: 'Walk-ups', incident: 'Incidents' };

/** 'Data to 5 Oct' when both uploads end on the same day, else 'Walk-ups to 2 Oct, incidents to 5 Oct'. */
export function dataLine(sources: Sources | null): string {
  const ends = (['interaction', 'incident'] as const)
    .map((dataset) => ({ dataset, last: sources?.datasets.find((d) => d.dataset === dataset)?.last?.slice(0, 10) ?? null }))
    .filter((e): e is { dataset: Dataset; last: string } => !!e.last);
  if (!ends.length) return 'No data yet';
  if (ends.length === 2 && ends[0].last === ends[1].last) return `Data to ${formatDay(ends[0].last, false)}`;
  return ends.map((e, i) => `${i ? DATA_LABEL[e.dataset].toLowerCase() : DATA_LABEL[e.dataset]} to ${formatDay(e.last, false)}`).join(', ');
}

/** 'The band is the usual range, 400 to 600.' with both ends marked as figures. */
export function bandText(normal: Normal | null): Run[] {
  return normal ? runs('The band is the usual range, ', fig(normal.p10), ' to ', fig(normal.p90), '.') : [];
}

/** '14 to 20 Sep', or '28 Sep to 4 Oct' across a month end, for the Mon to Sun week starting `monday`. */
export function weekSpan(monday: string): string {
  const sunday = toIso(addDays(parseIso(monday), 6));
  const sameMonth = monday.slice(0, 7) === sunday.slice(0, 7);
  return `${sameMonth ? Number(monday.slice(8, 10)) : formatDay(monday, false)} to ${formatDay(sunday, false)}`;
}
