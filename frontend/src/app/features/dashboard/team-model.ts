// Pure helpers for Home's Team section: the quiet (nothing to do) state, what needs attention, and the summary.
import { Dashboard, Task } from '../../core/models';
import { formatDay } from '../tickets/state/period';
import { Run, fig, runs } from './text-runs';

export type AttentionKind = 'blocked' | 'overdue' | 'support';

export interface Attention {
  task: Task;
  kind: AttentionKind;
}

const ATTENTION_CAP = 12;

function uniqueById(tasks: Task[]): Task[] {
  const seen = new Set<number>();
  return tasks.filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));
}

/** True when there is nothing for the team to act on: Home then shows one calm line, not six zeros. */
export function isQuiet(d: Dashboard | null): boolean {
  if (!d) return false;
  const open = Object.values(d.status_counts ?? {}).reduce((s, n) => s + (n || 0), 0);
  const lists = [d.my_tasks, d.overdue, d.blocked, d.needs_support, d.upcoming_approvals];
  return open === 0 && lists.every((l) => l.length === 0);
}

/** Blocked, then overdue, then waiting on support; each task once, at its most urgent kind. */
export function attentionOf(d: Dashboard | null): Attention[] {
  if (!d) return [];
  const kindOf = (t: Task): AttentionKind =>
    d.blocked.some((x) => x.id === t.id) ? 'blocked' : d.overdue.some((x) => x.id === t.id) ? 'overdue' : 'support';
  return uniqueById([...d.blocked, ...d.overdue, ...d.needs_support])
    .slice(0, ATTENTION_CAP)
    .map((task) => ({ task, kind: kindOf(task) }));
}

export interface TeamItem {
  task: Task;
  /** 'Blocked', 'Overdue, 7 Oct', 'Needs support' or 'Approval by 14 Oct'. */
  status: string;
  tone: 'danger' | 'warn' | 'muted';
}

const ITEM_LIMIT = 4;

/** '7 Oct' for an ISO day or timestamp; '' without one. */
function shortDay(iso: string | null): string {
  return iso ? formatDay(iso.slice(0, 10), false) : '';
}

/** Up to four items: blocked, overdue and waiting on support first, then approvals due. Each task once. */
export function teamItems(d: Dashboard | null, limit = ITEM_LIMIT): TeamItem[] {
  if (!d) return [];
  const attention = attentionOf(d).map(({ task, kind }): TeamItem => {
    if (kind === 'blocked') return { task, status: 'Blocked', tone: 'danger' };
    if (kind === 'overdue') return { task, status: task.end_date ? `Overdue, ${shortDay(task.end_date)}` : 'Overdue', tone: 'warn' };
    return { task, status: 'Needs support', tone: 'muted' };
  });
  const seen = new Set(attention.map((i) => i.task.id));
  const approvals = d.upcoming_approvals
    .filter((t) => !seen.has(t.id))
    .map((task): TeamItem => ({ task, status: task.approval_due ? `Approval by ${shortDay(task.approval_due)}` : 'Approval due', tone: 'muted' }));
  return [...attention, ...approvals].slice(0, limit);
}

/** 'a', 'a and b', 'a, b and c'. */
function joinAnd(parts: Run[][]): Run[] {
  return parts.flatMap((p, i) => (i === 0 ? p : runs(i === parts.length - 1 ? ' and ' : ', ', ...p)));
}

/**
 * One sentence for a team with work open, its counts marked as figures:
 * '1 blocked, 2 overdue and 1 approval due in the next fortnight.'
 */
export function teamSummary(d: Dashboard | null): Run[] {
  if (!d) return [];
  // counted without attentionOf's cap, each task once at its most urgent kind
  const blocked = new Set(d.blocked.map((t) => t.id));
  const overdue = new Set(d.overdue.filter((t) => !blocked.has(t.id)).map((t) => t.id));
  const support = new Set(d.needs_support.filter((t) => !blocked.has(t.id) && !overdue.has(t.id)).map((t) => t.id));
  const approvals = d.upcoming_approvals.length;
  const parts = [
    blocked.size ? runs(fig(blocked.size), ' blocked') : [],
    overdue.size ? runs(fig(overdue.size), ' overdue') : [],
    support.size ? runs(fig(support.size), ' waiting on support') : [],
    approvals ? runs(fig(approvals), ` ${approvals === 1 ? 'approval' : 'approvals'} due in the next fortnight`) : [],
  ].filter((p) => p.length);
  if (parts.length) return runs(...joinAnd(parts), '.');
  const open = Object.values(d.status_counts ?? {}).reduce((s, n) => s + (n || 0), 0);
  return open ? runs(fig(open), ` open ${open === 1 ? 'task' : 'tasks'}, nothing blocked or overdue.`) : runs('Nothing blocked or overdue.');
}
