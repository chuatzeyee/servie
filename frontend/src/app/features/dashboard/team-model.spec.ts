import { Dashboard, Task } from '../../core/models';
import { attentionOf, isQuiet, teamItems, teamSummary } from './team-model';
import { plain } from './text-runs';

function task(id: number, end_date: string | null = null): Task {
  return { id, title: `Task ${id}`, end_date, owner: { full_name: 'Ada Lim' }, status: 'in_progress' } as unknown as Task;
}

function dash(over: Partial<Dashboard> = {}): Dashboard {
  return {
    my_tasks: [], overdue: [], blocked: [], needs_support: [], upcoming_approvals: [],
    status_counts: {}, open_storage_loans: 0, asset_count: 5, ...over,
  };
}

describe('team-model', () => {
  it('is quiet when nothing is open', () => {
    expect(isQuiet(dash())).toBeTrue();
    expect(isQuiet(dash({ status_counts: { in_progress: 1 } }))).toBeFalse();
    expect(isQuiet(dash({ blocked: [task(1)] }))).toBeFalse();
    expect(isQuiet(null)).toBeFalse();
  });

  it('lists each task once at its most urgent kind', () => {
    const t = task(1);
    const a = attentionOf(dash({ blocked: [t], overdue: [t, task(2)], needs_support: [task(3)] }));
    expect(a.map((x) => [x.task.id, x.kind])).toEqual([[1, 'blocked'], [2, 'overdue'], [3, 'support']]);
  });

  it('sums up a busy team in one sentence', () => {
    const t = task(1);
    const d = dash({ blocked: [t], overdue: [t, task(2, '2026-10-07'), task(3)], upcoming_approvals: [task(4)] });
    expect(plain(teamSummary(d))).toBe('1 blocked, 2 overdue and 1 approval due in the next fortnight.');
    expect(teamSummary(d).filter((r) => r.fig).map((r) => r.text)).withContext('counts are figures').toEqual(['1', '2', '1']);
    expect(plain(teamSummary(dash({ needs_support: [task(5)], upcoming_approvals: [task(6), task(7)] }))))
      .toBe('1 waiting on support and 2 approvals due in the next fortnight.');
    expect(plain(teamSummary(dash({ status_counts: { in_progress: 3 } })))).toBe('3 open tasks, nothing blocked or overdue.');
    expect(plain(teamSummary(dash({ blocked: [task(1)], needs_support: [task(2)], upcoming_approvals: [task(3)] }))))
      .toBe('1 blocked, 1 waiting on support and 1 approval due in the next fortnight.');
    expect(teamSummary(null)).toEqual([]);
  });

  it('lists up to four items, most urgent first, with plain status words', () => {
    const approval = { ...task(9), approval_due: '2026-10-14' } as Task;
    const d = dash({ blocked: [task(1)], overdue: [task(2, '2026-10-07')], needs_support: [task(3)], upcoming_approvals: [approval, task(2)] });
    const items = teamItems(d);
    expect(items.map((i) => [i.task.id, i.status, i.tone])).toEqual([
      [1, 'Blocked', 'danger'],
      [2, 'Overdue, 7 Oct', 'warn'],
      [3, 'Needs support', 'muted'],
      [9, 'Approval by 14 Oct', 'muted'],
    ]);
    expect(teamItems(d, 2).length).toBe(2);
    expect(teamItems(null)).toEqual([]);
  });
});
