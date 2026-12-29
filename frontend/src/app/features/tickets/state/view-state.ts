// URL <-> ViewState mapping. The URL is the source of truth for view state;
// these pure helpers are re-exported from tickets-store.ts.
import { Params } from '@angular/router';
import { Compare, Kind, Noise, RowSort, Scope, TicketFilters } from '../models';
import { DateRange, isIsoDate, isPresetKey, latestCompleteWeek, resolvePreset } from './period';

export interface ViewState {
  scope: Scope;
  from: string;
  to: string;
  compare: Compare;
  noise: Noise;
  filters: TicketFilters;
  q: string;
  sort: RowSort;
  page: number;
  limit: number;
}

export type UrlScope = 'all' | 'walkup' | 'incident';

export const DEFAULT_SORT: RowSort = '-opened';
export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

const SCOPE_TO_URL: Record<Scope, UrlScope> = { '': 'all', interaction: 'walkup', incident: 'incident' };
const URL_TO_SCOPE: Record<string, Scope> = { all: '', walkup: 'interaction', incident: 'incident' };
const COMPARES: readonly Compare[] = ['prev', 'yoy', 'none'];
const NOISES: readonly Noise[] = ['hide', 'show'];
const SORTS: readonly RowSort[] = ['-opened', 'opened', 'number', 'topic', '-resolution'];
const KINDS: readonly Kind[] = ['Issue', 'Enquiry'];

/** TicketFilters key -> short URL param name. */
export const FILTER_PARAMS: Readonly<Record<keyof TicketFilters, string>> = {
  topic: 'topic',
  family: 'family',
  application: 'app',
  team: 'team',
  kind: 'kind',
  department: 'dept',
  state: 'state',
  priority: 'priority',
};
const FILTER_KEYS = Object.keys(FILTER_PARAMS) as (keyof TicketFilters)[];

/** Every query param the store owns (used to clear stale ones on navigation). */
export const VIEW_PARAM_KEYS: readonly string[] = [
  'scope',
  'from',
  'to',
  'preset',
  'compare',
  'noise',
  ...Object.values(FILTER_PARAMS),
  'q',
  'sort',
  'page',
  'limit',
];

export function scopeToUrl(scope: Scope): UrlScope {
  return SCOPE_TO_URL[scope];
}

export function scopeFromParam(value: unknown): Scope {
  return URL_TO_SCOPE[paramText(value)] ?? '';
}

function paramText(value: unknown): string {
  const first: unknown = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' ? first.trim() : '';
}

function oneOf<T extends string>(value: string, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function intIn(value: string, min: number, max: number, fallback: number): number {
  if (!/^-?\d+$/.test(value)) return fallback;
  const n = Number(value);
  return n < min ? fallback : Math.min(n, max);
}

/** Drops empty filter values so `{ topic: '' }` and `{}` are the same view. */
export function cleanFilters(f: TicketFilters): TicketFilters {
  return Object.fromEntries(
    Object.entries(f).filter(([, v]) => typeof v === 'string' && v !== ''),
  ) as TicketFilters;
}

export function hasFilters(f: TicketFilters): boolean {
  return Object.keys(cleanFilters(f)).length > 0;
}

/** The parts of a view every tab shares (no explore filters, search, sort or paging). */
export function sharedView(v: ViewState): ViewState {
  return { ...v, filters: {}, q: '', sort: DEFAULT_SORT, page: 1, limit: DEFAULT_LIMIT };
}

export function toQueryParams(v: ViewState): Params {
  const openEnded = !v.from && !v.to;
  const filters = cleanFilters(v.filters);
  const entries: [string, string][] = [
    ['scope', SCOPE_TO_URL[v.scope]],
    ['from', v.from],
    ['to', v.to],
    ['preset', openEnded ? 'all' : ''],
    ['compare', v.compare],
    ['noise', v.noise],
    ...FILTER_KEYS.map((k): [string, string] => [FILTER_PARAMS[k], filters[k] ?? '']),
    ['q', v.q],
    ['sort', v.sort === DEFAULT_SORT ? '' : v.sort],
    ['page', v.page === 1 ? '' : String(v.page)],
    ['limit', v.limit === DEFAULT_LIMIT ? '' : String(v.limit)],
  ];
  return Object.fromEntries(entries.filter(([, value]) => value !== ''));
}

function rangeFromParams(p: Params, today: Date, dataThrough: string | null, fyMonth: number): DateRange {
  const from = paramText(p['from']);
  const to = paramText(p['to']);
  const range = { from: isIsoDate(from) ? from : '', to: isIsoDate(to) ? to : '' };
  if (range.from || range.to) {
    return range.from && range.to && range.from > range.to ? { from: range.to, to: range.from } : range;
  }
  const preset = paramText(p['preset']);
  if (isPresetKey(preset) && preset !== 'custom') return resolvePreset(preset, today, dataThrough, fyMonth);
  return latestCompleteWeek(today, dataThrough);
}

function filtersFromParams(p: Params): TicketFilters {
  const raw = Object.fromEntries(FILTER_KEYS.map((k) => [k, paramText(p[FILTER_PARAMS[k]])]));
  const kind = oneOf<Kind | ''>(raw['kind'] ?? '', KINDS, '');
  return cleanFilters({ ...raw, kind } as TicketFilters);
}

/** Parse the URL; anything missing or invalid falls back to the default view. */
export function fromQueryParams(p: Params, today: Date, dataThrough: string | null, fyMonth: number): ViewState {
  const range = rangeFromParams(p, today, dataThrough, fyMonth);
  return {
    scope: scopeFromParam(p['scope']),
    from: range.from,
    to: range.to,
    compare: oneOf(paramText(p['compare']), COMPARES, 'prev'),
    noise: oneOf(paramText(p['noise']), NOISES, 'hide'),
    filters: filtersFromParams(p),
    q: paramText(p['q']),
    sort: oneOf(paramText(p['sort']), SORTS, DEFAULT_SORT),
    page: intIn(paramText(p['page']), 1, Number.MAX_SAFE_INTEGER, 1),
    limit: intIn(paramText(p['limit']), 1, MAX_LIMIT, DEFAULT_LIMIT),
  };
}
