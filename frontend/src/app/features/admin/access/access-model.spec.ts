import { AccessModuleDef, AccessProfileSummary, ProfileGrants } from '../../../core/models';
import { groupModules, initialsOf, someNames, summary, withOverrides } from './access-model';

const MODULES: AccessModuleDef[] = [
  { key: 'home', label: 'Home', scoped: false },
  { key: 'tasks', label: 'Tasks (Board, Timeline, Table)', scoped: true },
  { key: 'workload', label: 'Workload', scoped: true },
  { key: 'admin', label: 'Admin', scoped: false },
];

describe('the words of Access', () => {
  it('groups the modules as the sidebar does, and loses none', () => {
    const groups = groupModules([...MODULES, { key: 'unheard-of' as never, label: 'New thing', scoped: false }]);
    expect(groups.map((g) => [g.title, g.modules.map((m) => m.name)])).toEqual([
      ['Everyday', ['Home']],
      ['Plan', ['Tasks', 'Workload']],
      ['Admin', ['Admin']],
      ['Other', ['New thing']],
    ]);
  });

  it('sums up what a profile gives', () => {
    const everyone = { scope: 'everyone' as const };
    expect(summary({ home: { level: 'manage', scope: null }, tasks: { level: 'edit', ...everyone }, workload: { level: 'view', ...everyone } }, MODULES))
      .toBe("Can manage 1 of 4 modules, edit 1 and view 1. Sees everyone's work.");
    expect(summary({ tasks: { level: 'edit', scope: 'own' }, workload: { level: 'edit', ...everyone } }, MODULES))
      .toBe('Can edit 2 of 4 modules. Whose work they see differs by module.');
    expect(summary({ home: { level: 'view', scope: null }, tasks: { level: 'hidden', ...everyone } }, MODULES)).toBe('Can view 1 of 4 modules.');
    expect(summary({}, MODULES)).toBe('Cannot open any module.');
  });

  it('puts exceptions on top of the profile, field by field', () => {
    const profile = { id: 1, name: 'P', user_count: 0, grants: { tasks: { level: 'edit', scope: 'everyone' } } as ProfileGrants } satisfies AccessProfileSummary;
    expect(withOverrides(profile, { tasks: { level: null, scope: 'own' } }).tasks).toEqual({ level: 'edit', scope: 'own' });
    expect(withOverrides(profile, { tasks: { level: 'view', scope: null } }).tasks).toEqual({ level: 'view', scope: 'everyone' });
  });

  it('names a few and counts the rest', () => {
    expect(someNames(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C and 2 more');
    expect(someNames(['A', 'B'])).toBe('A and B');
    expect(initialsOf('Ada van Lim')).toBe('AL');
    expect(initialsOf(' ')).toBe('?');
  });
});
