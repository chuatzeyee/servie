// Pure formatting helpers for Explore: timestamps, durations, rule suggestions, classification provenance.
import { PageWords } from '../../../core/models';
import { Explain } from '../models';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const STAMP = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/;
const DASH = '-';

export interface Stamp {
  day: string; // '12 Jul 2026'
  time: string; // '23:30' or '' when the value has no time
}

/**
 * Splits a naive local datetime string without going through Date, so a ticket opened at
 * 23:30 stays on its own day whatever zone the browser runs in.
 */
export function splitStamp(iso: string | null): Stamp | null {
  const m = iso ? STAMP.exec(iso) : null;
  if (!m) return null;
  const month = MONTHS[Number(m[2]) - 1];
  if (!month) return null;
  return { day: `${Number(m[3])} ${month} ${m[1]}`, time: m[4] ? `${m[4]}:${m[5]}` : '' };
}

export type EmptyReason = 'period' | 'filters';

export interface EmptyContext {
  from: string; // view start, ISO day
  dataThrough: string | null; // last day with data for the scope, ISO day
  periodCount: number | null; // tickets in the whole period, unfiltered; null while unknown
  narrowed: boolean; // any filter or search set
}

/**
 * Why an empty ticket list is empty. The period itself is checked first, so a filter that is
 * still set never takes the blame for a week the export does not reach.
 */
export function emptyReason(c: EmptyContext): EmptyReason {
  if (!c.dataThrough || c.dataThrough < c.from || c.periodCount === 0) return 'period';
  return c.narrowed ? 'filters' : 'period';
}

/** '6 Jul 2026, 08:05', or a dash when missing. */
export function formatStamp(iso: string | null): string {
  const s = splitStamp(iso);
  if (!s) return DASH;
  return s.time ? `${s.day}, ${s.time}` : s.day;
}

const int = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
const one = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Time to resolve: minutes under an hour, hours under two days, days beyond. */
export function formatDuration(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours)) return DASH;
  if (hours < 1) return `${int.format(Math.round(hours * 60))} min`;
  if (hours < 48) return `${one.format(hours)} h`;
  const days = hours / 24;
  return days >= 100 ? `${int.format(days)} d` : `${one.format(days)} d`;
}

// ---- rule suggestion ----

/** Filler words that never make a useful rule on their own. */
const STOPWORDS = new Set(
  (
    'about above after again also and any are been before being below between both but can cannot could did ' +
    'does doing down during each few for from further had has have having her here hers him his how into its ' +
    'just more most myself nor not now off once only other our ours out over own same she should some such ' +
    'than that the their theirs them then there these they this those through too under until very was were ' +
    'what when where which while who whom why will with would you your yours ' +
    'please help kindly thank thanks hello dear regards able unable assist assistance request requested ' +
    'requesting issue issues problem problems user users need needs needed want wants still today currently ' +
    'regarding since onto upon via see get got one all let may yes'
  ).split(' '),
);
const LINKS_AND_EMAILS = /\b(?:https?:\/\/|www\.)\S+|\S+@\S+/g;
const TOKEN_SEPARATORS = /[\s,;:!?()[\]{}"'<>|\\/]+/;
const MAX_WORDS = 3;
const MIN_LENGTH = 3;
/** Three or more digits: a ticket number, asset tag, serial or phone number rather than a word. */
const CODE_LIKE = /\d.*\d.*\d/;

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isDistinctive(word: string): boolean {
  return (
    word.length >= MIN_LENGTH &&
    /[a-z]/.test(word) &&
    !STOPWORDS.has(word) &&
    !CODE_LIKE.test(word)
  );
}

/**
 * A starting pattern for "Create rule from this ticket": the 2–3 longest distinctive words of the
 * description (lower-cased, regex-escaped, longest first, ties in reading order) as `\b(a|b|c)\b`.
 * Returns '' when nothing distinctive is left.
 */
export function suggestPattern(description: string): string {
  const words = description
    .toLowerCase()
    .replace(LINKS_AND_EMAILS, ' ')
    .split(TOKEN_SEPARATORS)
    .map((w) => w.replace(/^[.\-_]+|[.\-_]+$/g, ''))
    .filter(isDistinctive);
  const unique = [...new Set(words)];
  const picked = unique
    .map((word, order) => ({ word, order }))
    .sort((a, b) => b.word.length - a.word.length || a.order - b.order)
    .slice(0, MAX_WORDS)
    .map((w) => escapeRegex(w.word));
  return picked.length ? `\\b(${picked.join('|')})\\b` : '';
}

// ---- classification provenance ----

export interface ExplainLine {
  field: 'Kind' | 'Topic' | 'Application';
  value: string;
  how: string; // provenance in words
  pattern: string | null; // the matching rule's regex, shown in mono
  note: string; // e.g. 'priority 33'
}

const kindHow = (words: PageWords): Record<Explain['kind']['source'], string> => ({
  'issue-words': 'issue words in the description',
  'enquiry-words': 'enquiry words in the description',
  'incident-type': 'from the incident type',
  'request-words': 'request words in the description',
  default: 'default, no issue or enquiry words',
  'monitoring-alert': words.alerts_reason,
});

const topicHow = (words: PageWords): Record<Explain['topic']['source'], string> => ({
  rule: 'via rule',
  'app-implies-software': 'an application name implies a software ticket',
  'facilities-category': words.facilities_reason,
  'category-fallback': 'no rule matched, from the category',
  'kind-fallback': 'no rule matched, from the kind',
  'no-description': 'no description, from category',
  'monitoring-alert': words.alerts_reason,
  ai: 'AI',
  manual: 'set manually',
});

const APP_HOW: Record<Explain['application']['source'], string> = {
  rule: 'via rule',
  'install-phrase': 'install phrase in the description',
  unspecified: 'software ticket, no application matched',
  none: 'no application mentioned',
  ai: 'AI',
  manual: 'set manually',
};

function line(
  field: ExplainLine['field'],
  value: string,
  how: string,
  rule: Explain['topic']['rule'],
): ExplainLine {
  return {
    field,
    value: value || 'Not set',
    how,
    pattern: rule ? rule.pattern : null,
    note: rule ? `priority ${rule.priority}` : '',
  };
}

/** One line per label: what it is and which signal produced it. */
export function explainLines(e: Explain, words: PageWords): ExplainLine[] {
  return [
    line('Kind', e.kind.value, kindHow(words)[e.kind.source], null),
    line('Topic', e.topic.value, topicHow(words)[e.topic.source], e.topic.rule),
    line('Application', e.application.value, APP_HOW[e.application.source], e.application.rule),
  ];
}

/** A run of text, marked when it matches the search. */
export interface TextPart {
  text: string;
  hit: boolean;
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Split `text` into plain and matched runs for each search word (case-insensitive, 2+ characters). */
export function highlightParts(text: string, q: string): TextPart[] {
  const words = [...new Set(q.toLowerCase().split(/\s+/).filter((w) => w.length >= 2))];
  if (!text || !words.length) return [{ text, hit: false }];
  const re = new RegExp(`(${words.map(escapeRegExp).join('|')})`, 'gi');
  return text
    .split(re)
    .filter((s) => s !== '')
    .map((s) => ({ text: s, hit: words.includes(s.toLowerCase()) }));
}
