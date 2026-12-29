import { HistoryKind } from '../../../core/models';
import { addDays, dayIn, parseIso, toIso } from '../../tickets/state/period';
import { Entry } from './sentences';

export const KIND_NAMES: Readonly<Record<HistoryKind, string>> = {
  user: 'People', profile: 'Profiles', override: 'Exceptions', org: 'Organisation', setting: 'Settings', view_as: 'Looking as somebody else',
};

/** An entry with the day and the time that it had where the organisation is. */
export interface Dated extends Entry {
  readonly day: string;
  readonly time: string;
}
export interface Day {
  readonly day: string;
  readonly label: string;
  readonly entries: readonly Dated[];
}

export function dated(entry: Entry, timeZone: string): Dated {
  const at = new Date(entry.at);
  const clock: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  let time: string;
  try {
    time = at.toLocaleTimeString('en-GB', { ...clock, timeZone });
  } catch { // a zone that this browser does not know: its own, as dayIn does
    time = at.toLocaleTimeString('en-GB', clock);
  }
  return { ...entry, day: dayIn(timeZone, at), time };
}

export function dayLabel(day: string, today: string): string {
  if (day === today) return 'Today';
  if (day === toIso(addDays(parseIso(today), -1))) return 'Yesterday';
  return parseIso(day).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) }).replace(',', '');
}

/** The entries come newest first, and stay so. */
export function byDay(entries: readonly Dated[], today: string): Day[] {
  const days = new Map<string, Dated[]>();
  for (const entry of entries) days.set(entry.day, [...(days.get(entry.day) ?? []), entry]);
  return [...days].map(([day, held]) => ({ day, label: dayLabel(day, today), entries: held }));
}

export interface Filter {
  readonly text: string;
  /** 'YYYY-MM-DD', both days included; '' for no limit. */
  readonly from: string;
  readonly to: string;
}

/** Every word that was typed is somewhere in the entry. */
export function matches(entry: Dated, { text, from, to }: Filter): boolean {
  if ((from && entry.day < from) || (to && entry.day > to)) return false;
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const all = [entry.who, entry.what, KIND_NAMES[entry.kind], ...entry.changes.flatMap((c) => [c.field, c.before, c.after])].join(' ').toLowerCase();
  return words.every((word) => all.includes(word));
}

/** A cell that a spreadsheet would run as a formula begins with an apostrophe instead. */
export function cell(value: string): string {
  const safe = /^\s*[=+\-@]/.test(value) || /^[\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function toCsv(entries: readonly Dated[]): string {
  const rows = entries.map((e) => [
    e.day, e.time, e.who, e.what, KIND_NAMES[e.kind] ?? e.kind,
    e.changes.map((c) => `${c.field}: ${c.before ?? 'none'} to ${c.after ?? 'none'}`).join('; '),
  ]);
  // the mark at the front lets Excel read the letters as UTF-8
  return '\uFEFF' + [['Date', 'Time', 'Person', 'What they did', 'Kind', 'Before and after'], ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
