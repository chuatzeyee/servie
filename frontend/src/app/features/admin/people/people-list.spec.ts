import { AccessProfileSummary, User } from '../../../core/models';
import { NO_FILTER, figuresOf, filtersOn, initialsOf, peopleFor, placeOf, positionLabel } from './people-list';

const person = (id: number, full_name: string, more: Partial<User> = {}): User =>
  ({ id, full_name, email: `${full_name.split(' ')[0].toLowerCase()}@example.com`, role: 'engineer', title: '', status: 'active', profile_id: 1, job_title_id: null, ...more });

const ANN = person(1, 'Ann Lee', { profile_id: 2, job_title_id: 5 });
const BEN = person(2, 'Ben Tan', { status: 'disabled' });
const CARA = person(3, 'Cara Ong', { has_overrides: true });
const DEV = person(4, 'Dev Rao', { status: 'pending', profile_id: null });
const ALL = [ANN, BEN, CARA, DEV];
const names = (users: User[]): string[] => users.map((u) => u.full_name.split(' ')[0]);

describe('the list of people', () => {
  it('leaves out who is waiting, and puts the deactivated last', () => {
    expect(names(peopleFor(ALL, NO_FILTER))).toEqual(['Ann', 'Cara', 'Ben']);
  });

  it('is searched by name and address, and narrowed by profile, job title and state', () => {
    expect(names(peopleFor(ALL, { ...NO_FILTER, text: ' tan BEN@ ' }))).toEqual(['Ben']);
    expect(names(peopleFor(ALL, { ...NO_FILTER, profile: 2 }))).toEqual(['Ann']);
    expect(names(peopleFor(ALL, { ...NO_FILTER, title: 'none' }))).toEqual(['Cara', 'Ben']);
    expect(names(peopleFor(ALL, { ...NO_FILTER, state: 'disabled' }))).toEqual(['Ben']);
    expect(names(peopleFor(ALL, { ...NO_FILTER, state: 'exceptions' }))).toEqual(['Cara']);
    expect(peopleFor(ALL, { ...NO_FILTER, profile: 2, state: 'disabled' })).toEqual([]);
    expect(filtersOn({ text: 'x', profile: 2, title: 'none', state: 'all' })).toBe(2);
  });

  it('is counted, administrators by what their profile may do', () => {
    const profiles = [{ id: 1, grants: { admin: { level: 'hidden' } } }, { id: 2, grants: { admin: { level: 'manage' } } }] as unknown as AccessProfileSummary[];
    expect(figuresOf(ALL, profiles)).toEqual({ active: 2, administrators: 1, untitled: 1, disabled: 1 });
  });

  it('says who somebody is in short', () => {
    expect(initialsOf('Alex Kim Sample')).toBe('AS');
    expect(initialsOf(' ')).toBe('?');
    const lead = { kind: 'lead' as const, team_id: 1, team: 'Desktop', role_id: 2, role: 'Networks' };
    expect(positionLabel(lead, 'Lead')).toBe('Lead, Networks, Desktop');
    expect(placeOf({ ...ANN, title: 'Analyst' })).toBe('Analyst');
    expect(placeOf({ ...ANN, title: 'Analyst', positions: [lead, { ...lead, kind: 'member' }] })).toBe('Desktop');
  });
});
