import { HistoryRow, Org, User } from '../../../core/models';
import { Entry, GONE, listed, namesOf, toEntry } from './sentences';

const ADA = { id: 1, full_name: 'Ada Lim' };
const PEOPLE = [ADA, { id: 2, full_name: 'Kim Lee' }, { id: 3, full_name: 'Sam Ong' }] as User[];
const PROFILES = [{ id: 1, name: 'Engineer' }, { id: 2, name: 'Head' }] as never[];
const MODULES = [{ key: 'leave', label: 'Leave' }, { key: 'tasks', label: 'Tasks (Board, Timeline, Table)' }] as never[];
const ORG: Org = {
  titles: [{ id: 1, name: 'Lead', sort: 0 }, { id: 2, name: 'Technician', sort: 1 }],
  teams: [{ id: 5, name: 'Networks', leader_id: null, roles: [{ id: 7, name: 'On call', lead_id: null, member_ids: [] }] }],
};

const line = (action: string, detail: unknown = {}, over: Partial<HistoryRow> = {}): HistoryRow => ({
  id: 1, at: '2026-12-29T01:00:00+00:00', actor: ADA, action, kind: 'user', entity_type: 'user', entity_id: 2, detail: detail as HistoryRow['detail'], ...over,
});
const told = (row: HistoryRow, rows = [row]): Entry =>
  toEntry(row, namesOf({ users: PEOPLE, profiles: PROFILES, org: ORG, modules: MODULES, rows }));
const say = (action: string, detail?: unknown, over?: Partial<HistoryRow>): string => told(line(action, detail, over)).what;
const role = { entity_type: 'role', entity_id: 7 };
const team = { entity_type: 'team', entity_id: 5 };

describe('the sentences of the history', () => {
  const cases: [string, string, unknown, Partial<HistoryRow>?][] = [
    ['made an account', 'register', {}],
    ['let Kim Lee in as Engineer', 'approve_user', { before: { status: 'pending', profile_id: null }, after: { status: 'active', profile_id: 1 } }],
    ["switched Kim Lee's account on again as Head", 'approve_user', { before: { status: 'disabled', profile_id: 2 }, after: { status: 'active', profile_id: 2 } }],
    ["changed Kim Lee's job title and name", 'update_user', { fields: ['job_title_id', 'full_name'] }],
    ["switched off Kim Lee's account", 'disable_user', {}],
    ["deleted Lou Ng's account", 'delete_user', { name: 'Lou Ng' }, { entity_id: 99 }],
    ["changed Kim Lee's profile from Engineer to Head", 'user_set_profile', { before: { profile_id: 1 }, after: { profile_id: 2 } }],
    ['began looking at the app as Kim Lee', 'view_as_start', { before: null, after: { target_id: 2, target_name: 'Kim Lee' } }],
    ['made an exception for Kim Lee in Leave', 'override_set', { before: {}, after: { leave: { level: 'edit', scope: 'own' } } }],
    ["took away Kim Lee's exception for Leave", 'override_set', { before: { leave: { level: 'edit', scope: null } }, after: {} }],
    ['made the profile Guest', 'profile_create', { before: null, after: { id: 9, name: 'Guest', grants: {} } }],
    ['renamed the profile Guest to Visitor', 'profile_update', { before: { name: 'Guest', user_count: 0, grants: {} }, after: { name: 'Visitor', user_count: 1, grants: {} } }],
    ['added the role On call in Networks', 'org_create_role', { before: null, after: { team_id: 5, name: 'On call', lead_id: null } }, role],
    ['made Kim Lee the leader of Networks', 'org_update_team', { before: { name: 'Networks', leader_id: null }, after: { leader_id: 2 } }, team],
    ['renamed the site Harbour to Pier', 'org_update_site', { before: { key: 'h', name: 'Harbour', sort: 0 }, after: { key: 'h', name: 'Pier', sort: 0 } }],
    ['deleted the task category Policy', 'org_delete_category', { before: { key: 'p', name: 'Policy', sort: 2 }, after: null }],
    ['put Sam Ong in On call in place of Kim Lee', 'org_set_role_members', { before: [2], after: [3] }, role],
    ['set the banner to "Internal"', 'setting_update', { before: { banner: '' }, after: { banner: 'Internal' } }],
    ['cleared the banner', 'setting_update', { before: { banner: 'Internal' }, after: { banner: '' } }],
    ['changed the financial year from January to April', 'setting_update', { before: { fy_start_month: 1 }, after: { fy_start_month: 4 } }],
    ['switched off Leave and switched on Tasks for everyone', 'setting_update', { before: { modules_off: ['tasks'] }, after: { modules_off: ['leave'] } }],
    ['renamed "Walk-ups" to "Visits"', 'setting_update', { before: { dataset_labels: { interaction: 'Walk-ups', incident: 'Incidents' } }, after: { dataset_labels: { interaction: 'Visits', incident: 'Incidents' } } }],
    ['uploaded a logo', 'setting_update', { after: { logo: { mime: 'image/png', bytes: 9 } } }],
    ['removed the logo', 'setting_update', { before: { logo: { mime: 'image/png', bytes: 9 } } }],
  ];
  for (const [sentence, action, detail, over] of cases) {
    it(`${action}: ${sentence}`, () => expect(say(action, detail, over)).toBe(sentence));
  }

  it('compares only what a partial change was sent with', () => {
    const { changes } = told(line('org_update_team', { before: { name: 'Networks', leader_id: 3 }, after: { leader_id: null } }, team));
    expect(changes).toEqual([{ field: 'Leader', before: 'Sam Ong', after: null }]);
  });

  it('says levels and scopes in words, and the order of job titles by name', () => {
    const { changes } = told(line('override_set', { before: {}, after: { leave: { level: 'edit', scope: 'own' } } }));
    expect(changes).toEqual([{ field: 'Leave', before: null, after: 'Can edit, only their own' }]);
    const order = told(line('org_reorder_titles', { before: { 1: 0, 2: 1 }, after: { 0: 2, 1: 1 } }, { entity_type: 'title', entity_id: null }));
    expect(order.changes[0]).toEqual({ field: 'Order', before: 'Lead, Technician', after: 'Technician, Lead' });
  });

  it('finds the name of what has been deleted in the row that says so', () => {
    const gone = line('delete_user', { name: 'Lou Ng' }, { id: 9, entity_id: 99 });
    const earlier = line('disable_user', {}, { id: 8, entity_id: 99 });
    expect(told(earlier, [gone, earlier]).what).toBe("switched off Lou Ng's account");
    expect(told(earlier).what).toBe("switched off a deleted person's account");
  });

  it('shows an action that it does not know by its name and its values, and survives any detail', () => {
    const entry = told(line('org_merge_teams', { into: 'Networks', count: 2 }, team));
    expect(entry.what).toBe('did "org merge teams"');
    expect(entry.changes).toEqual([{ field: 'Into', before: null, after: 'Networks' }, { field: 'Count', before: null, after: '2' }]);
    for (const action of ['setting_update', 'override_set', 'org_set_role_members', 'org_reorder_titles', 'profile_update', 'org_update_team', 'user_new']) {
      for (const detail of [null, {}, [], { before: null, after: null }, { before: 'x', after: 3 }]) expect(() => say(action, detail)).not.toThrow();
    }
  });

  it('names nobody for an account that is gone', () => expect(told(line('disable_user', {}, { actor: null })).who).toBe(GONE));

  it('shortens a long list', () => {
    expect(listed(['A', 'B', 'C'])).toBe('A, B and C');
    expect(listed(['A', 'B', 'C', 'D', 'E'])).toBe('A, B and 3 others');
  });
});
