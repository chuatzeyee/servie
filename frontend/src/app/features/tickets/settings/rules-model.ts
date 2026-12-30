// Pure helpers for Settings > Rules: words <-> regex, grouping and filtering, summaries.
import { ReclassifyResult, Rule, RulePreview, RuleTest } from '../models';
import { fmtInt } from '../ui/chart-math';
import { plural } from './sources-model';

export type RuleKind = Rule['kind'];
export type KindFilter = 'all' | RuleKind;
export type SourceFilter = 'all' | 'shipped' | 'custom';
export type PatternMode = 'words' | 'regex';

/** The editor's pattern fields: both modes keep their own text. */
export interface PatternFields {
  mode: PatternMode;
  words: string;
  regex: string;
}

export interface RuleFilter {
  q: string;
  kind: KindFilter;
  source: SourceFilter;
}

/** The rule being drafted, as far as the live test needs it. */
export interface RuleDraft {
  kind: RuleKind;
  label: string;
  priority: number;
  ruleId: number | null; // set when editing an existing rule
}

export interface Verdict {
  tone: 'miss' | 'win' | 'lose';
  text: string;
}

export interface RuleGroup {
  key: string;
  kind: RuleKind;
  label: string;
  rules: Rule[];
  hits: number | null; // null while hit counts are unknown
}

/** Hit counts and previews look back this many days ("the last 12 months"). */
export const RULE_WINDOW_DAYS = 365;
export const KIND_LABEL: Readonly<Record<RuleKind, string>> = { topic: 'Topic', app: 'Application' };

const SPECIAL = /[.*+?^${}()|[\]\\]/g;
const SPACE_TOKEN = '\\s+';
/** One alternative of a words pattern: literal characters, escaped specials and `\s+`. */
const LITERAL_ALT = /^(?:\\s\+|\\[.*+?^${}()|[\]\\/-]|[^\\.*+?^${}()|[\]])+$/;
const GROUPED = /^\\b\((.*)\)\\b$/;
const SINGLE = /^\\b(.*)\\b$/;

/** 'paper jam, toner' -> '\b(paper\s+jam|toner)\b' (whole words, any case, duplicates dropped). */
export function wordsToPattern(text: string): string {
  const words = text
    .split(',')
    .map((w) => w.trim().replace(/\s+/g, ' '))
    .filter((w) => w !== '');
  const unique = words.filter((w, i) => words.findIndex((o) => o.toLowerCase() === w.toLowerCase()) === i);
  if (!unique.length) return '';
  const alts = unique.map((w) => w.replace(SPECIAL, '\\$&').replace(/ /g, SPACE_TOKEN));
  return `\\b(${alts.join('|')})\\b`;
}

/** The comma list a words pattern was built from, or null when the pattern is a real regex. */
export function patternToWords(pattern: string): string | null {
  const inner = GROUPED.exec(pattern)?.[1] ?? SINGLE.exec(pattern)?.[1];
  if (inner === undefined || inner === '') return null;
  const alts = inner.split(/(?<!\\)\|/);
  if (!alts.every((a) => LITERAL_ALT.test(a))) return null;
  return alts.map((a) => a.replace(/\\s\+/g, ' ').replace(/\\(.)/g, '$1')).join(', ');
}

export const FULL_REGEX_NOTE = 'This pattern is a full regular expression, so it cannot be shown as words. Switch back to Regex to keep it.';

/**
 * Switch the editor between Words and Regex without losing work. Words -> Regex rebuilds the regex from the words,
 * except when no words were typed over a real regex (which Words mode cannot show): that regex is kept.
 */
export function switchPatternMode(f: PatternFields, to: PatternMode): PatternFields & { note: string } {
  const current = { mode: f.mode, words: f.words, regex: f.regex };
  if (f.mode === to) return { ...current, note: '' };
  if (to === 'regex') {
    const built = wordsToPattern(f.words);
    const keepRegex = built === '' && patternToWords(f.regex.trim()) === null;
    return { ...current, mode: 'regex', regex: keepRegex ? f.regex : built, note: '' };
  }
  const regex = f.regex.trim();
  const words = patternToWords(regex);
  return { ...current, mode: 'words', words: words ?? '', note: words === null && regex ? FULL_REGEX_NOTE : '' };
}

/** '' when the pattern compiles, else a message for the field. */
export function patternError(pattern: string): string {
  if (!pattern.trim()) return 'Enter a pattern.';
  try {
    new RegExp(pattern, 'i');
    return '';
  } catch (e: unknown) {
    const detail = e instanceof Error ? e.message.replace(/^Invalid regular expression: /, '') : '';
    return `This pattern does not work${detail ? `: ${detail}` : '.'}`;
  }
}

/** True when the candidate pattern matches `text` (case-insensitive), null when it does not compile. */
export function patternMatches(pattern: string, text: string): boolean | null {
  if (patternError(pattern)) return null;
  return new RegExp(pattern, 'i').test(text);
}

function keep(r: Rule, f: RuleFilter): boolean {
  if (f.kind !== 'all' && r.kind !== f.kind) return false;
  if (f.source === 'shipped') return r.shipped;
  if (f.source === 'custom') return !r.shipped;
  return true;
}

function groupHits(rules: Rule[], hits: Record<string, number> | null): number | null {
  return hits ? rules.reduce((sum, r) => sum + (hits[String(r.id)] ?? 0), 0) : null;
}

/**
 * Rules grouped by (kind, label). Search matches the label (whole group) or a pattern (that rule only).
 * Groups with the most hits come first; alphabetical while hits are unknown.
 */
export function groupRules(rules: Rule[], hits: Record<string, number> | null, f: RuleFilter): RuleGroup[] {
  const q = f.q.trim().toLowerCase();
  const byKey = new Map<string, Rule[]>();
  rules.filter((r) => keep(r, f)).forEach((r) => {
    const key = `${r.kind}|${r.label}`;
    byKey.set(key, [...(byKey.get(key) ?? []), r]);
  });
  const groups = [...byKey.entries()].flatMap(([key, members]): RuleGroup[] => {
    const { kind, label } = members[0];
    const shown = !q || label.toLowerCase().includes(q) ? members : members.filter((r) => r.pattern.toLowerCase().includes(q));
    if (!shown.length) return [];
    const sorted = [...shown].sort((a, b) => a.priority - b.priority || a.id - b.id);
    return [{ key, kind, label, rules: sorted, hits: groupHits(sorted, hits) }];
  });
  return groups.sort((a, b) => (b.hits ?? 0) - (a.hits ?? 0) || a.label.localeCompare(b.label) || a.kind.localeCompare(b.kind));
}

export function previewSummary(p: RulePreview): string {
  const change = p.changes ? `${fmtInt(p.changes)} would change` : 'none would change';
  return `Matches ${plural(p.matches, 'ticket')} in the last 12 months, ${change}`;
}

export function reclassifySummary(r: ReclassifyResult): string {
  return [
    `${plural(r.reclassified, 'ticket')} re-classified`,
    `${fmtInt(r.changed)} changed label`,
    `${plural(r.preserved, 'AI or manual label')} kept`,
  ].join(', ');
}

/** Would the drafted rule decide this ticket? Rules run lowest priority first; fallbacks come last. */
export function testVerdict(draft: RuleDraft, matches: boolean, test: RuleTest): Verdict {
  if (!matches) return { tone: 'miss', text: 'Your pattern does not match this text.' };
  const decided = draft.kind === 'topic' ? test.trace.topic : test.trace.application;
  const rival = decided.source === 'rule' ? decided.rule : null;
  if (rival && rival.id !== draft.ruleId && rival.priority <= draft.priority) {
    return { tone: 'lose', text: `Matches, but “${rival.label}” (priority ${rival.priority}) runs first.` };
  }
  return { tone: 'win', text: `Matches: this ticket would become ${draft.label.trim() || 'your label'}.` };
}
