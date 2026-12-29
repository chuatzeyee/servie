import { AccessProfileSummary, Position, User } from '../../../core/models';

export type StateFilter = 'all' | 'active' | 'disabled' | 'exceptions';

/** `null` is no choice; `'none'` finds the people without one. */
export type IdFilter = number | 'none' | null;

export interface PeopleFilter {
  readonly text: string;
  readonly profile: IdFilter;
  readonly title: IdFilter;
  readonly state: StateFilter;
}

export const NO_FILTER: PeopleFilter = { text: '', profile: null, title: null, state: 'all' };

export const filtersOn = (f: PeopleFilter): number =>
  Number(f.profile !== null) + Number(f.title !== null) + Number(f.state !== 'all');

const fitsId = (id: number | null | undefined, wanted: IdFilter): boolean =>
  wanted === null || (wanted === 'none' ? id == null : id === wanted);

const fitsState = (u: User, state: StateFilter): boolean =>
  state === 'all' || (state === 'exceptions' ? !!u.has_overrides : u.status === state);

/** Everybody but those who wait for approval, who have a list of their own; deactivated people last. */
export function peopleFor(users: readonly User[], f: PeopleFilter): User[] {
  const words = f.text.toLowerCase().split(/\s+/).filter(Boolean);
  const found = users.filter((u) => {
    if (u.status === 'pending' || !fitsId(u.profile_id, f.profile) || !fitsId(u.job_title_id, f.title) || !fitsState(u, f.state)) return false;
    const about = `${u.full_name} ${u.email} ${u.title}`.toLowerCase();
    return words.every((word) => about.includes(word));
  });
  return [...found.filter((u) => u.status === 'active'), ...found.filter((u) => u.status !== 'active')];
}

export interface PeopleFigures {
  readonly active: number;
  readonly administrators: number;
  readonly untitled: number;
  readonly disabled: number;
}

/** Administrators are those whose profile may manage Admin. */
export function figuresOf(users: readonly User[], profiles: readonly AccessProfileSummary[]): PeopleFigures {
  const managing = new Set(profiles.filter((p) => p.grants['admin']?.level === 'manage').map((p) => p.id));
  const active = users.filter((u) => u.status === 'active');
  return {
    active: active.length,
    administrators: active.filter((u) => u.profile_id != null && managing.has(u.profile_id)).length,
    untitled: active.filter((u) => u.job_title_id == null).length,
    disabled: users.filter((u) => u.status === 'disabled').length,
  };
}

export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return letters.map((word) => Array.from(word)[0].toUpperCase()).join('') || '?';
}

/** "Leader, Desktop" or "Lead, Networks, Desktop". */
export function positionLabel(p: Position, lead: string): string {
  if (p.kind === 'leader') return `Leader, ${p.team}`;
  return `${p.kind === 'lead' ? lead : 'Member'}, ${p.role}, ${p.team}`;
}

/** What stands under a job title: the teams a person is in, or else the position they gave themselves. */
export function placeOf(u: User): string {
  const teams = [...new Set((u.positions ?? []).map((p) => p.team))];
  return teams.length ? teams.join(', ') : u.title;
}
