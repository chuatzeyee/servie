import { AccessLevel, AccessModuleDef, AccessProfileSummary, AccessScope, HistoryKind, HistoryRow, Org, User } from '../../../core/models';
import { FIELD_NAMES, MONTH_NAMES } from '../settings/fields';

/*
 * What a line of the history says, in words. The servers write an action's name and the values before and after it:
 * backend/app/routes/{access,org,reference,settings,profile,users,auth}.py and the same modules of the function.
 * An action that is not known here is still shown, by its own name and with its values.
 */

/** What the numbers in the history stand for. */
export interface Names {
  readonly people: ReadonlyMap<number, string>;
  readonly profiles: ReadonlyMap<number, string>;
  readonly teams: ReadonlyMap<number, string>;
  readonly roles: ReadonlyMap<number, string>;
  readonly titles: ReadonlyMap<number, string>;
  readonly modules: ReadonlyMap<string, string>;
}

/** One field, before and after; null where there was, or is, none. */
export interface Change {
  readonly field: string;
  readonly before: string | null;
  readonly after: string | null;
}

export interface Entry {
  readonly id: number;
  readonly at: string;
  readonly kind: HistoryKind;
  /** Who did it. */
  readonly who: string;
  /** What they did, to follow their name. */
  readonly what: string;
  readonly changes: readonly Change[];
  /** What the entry cannot say. */
  readonly note: string;
}

export const GONE = 'Somebody since deleted';

type Values = Readonly<Record<string, unknown>>;
type Told = Pick<Entry, 'what'> & Partial<Pick<Entry, 'changes' | 'note'>>;

const LEVELS: Record<AccessLevel, string> = { hidden: 'No access', view: 'Can view', edit: 'Can edit', manage: 'Can manage' };
const SCOPES: Record<AccessScope, string> = { own: 'only their own', roles: 'their roles', teams: 'their teams', everyone: 'everyone' };
const STATUSES: Record<string, string> = { pending: 'Waiting for approval', active: 'Active', disabled: 'Switched off' };
const THINGS: Record<string, string> = { title: 'job title', category: 'task category' };
const FIELDS: Record<string, string> = {
  name: 'Name', full_name: 'Name', title: 'Title', job_title_id: 'Job title', profile_id: 'Profile', status: 'Account', leader_id: 'Leader', lead_id: 'Lead',
  team_id: 'Team', sort: 'Place in the list', colour: 'Colour', classification: 'Classification', role: 'Role',
};
/** In every row of some kinds, and of no use to anybody who reads them. */
const HIDDEN_FIELDS = new Set(['id', 'key', 'user_count', 'target_id', 'target_name']);

const isValues = (value: unknown): value is Values => typeof value === 'object' && value !== null && !Array.isArray(value);
const valuesOf = (value: unknown): Values => (isValues(value) ? value : {});
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const quoted = (value: unknown): string => `"${String(value)}"`;
const small = (text: string): string => (/^.\p{Lu}/u.test(text) ? text : text.charAt(0).toLowerCase() + text.slice(1));
const spaced = (name: string): string => name.replaceAll('_', ' ');
const titled = (name: string): string => spaced(name).replace(/^./, (c) => c.toUpperCase());

/** 'Leave', 'Leave and Tasks', 'Leave, Tasks and Huddles', 'Leave, Tasks and 4 others' */
export function listed(names: readonly string[]): string {
  if (names.length > 4) return `${names.slice(0, 2).join(', ')} and ${names.length - 2} others`;
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** The names that the lists hold, and those of what has been deleted since, from the rows that say so. */
export function namesOf(from: { users: readonly User[]; profiles: readonly AccessProfileSummary[]; org: Org | null; modules: readonly AccessModuleDef[]; rows: readonly HistoryRow[] }): Names {
  const people = new Map<number, string>();
  const profiles = new Map<number, string>();
  const teams = new Map<number, string>();
  const roles = new Map<number, string>();
  const titles = new Map<number, string>();
  const byType: Record<string, Map<number, string>> = { user: people, profile: profiles, team: teams, role: roles, title: titles };
  // newest first: the first name met is the last one it had
  for (const { entity_type, entity_id, detail, actor } of from.rows) {
    if (actor?.full_name && !people.has(actor.id)) people.set(actor.id, actor.full_name);
    const held = byType[entity_type];
    if (!held || entity_id === null || held.has(entity_id)) continue;
    const name = valuesOf(detail?.['after'])['target_name'] ?? valuesOf(detail?.['after'])['name'] ?? valuesOf(detail?.['before'])['name'] ?? detail?.['name'];
    if (typeof name === 'string') held.set(entity_id, name);
  }
  for (const u of from.users) people.set(u.id, u.full_name);
  for (const p of from.profiles) profiles.set(p.id, p.name);
  for (const t of from.org?.titles ?? []) titles.set(t.id, t.name);
  for (const t of from.org?.teams ?? []) {
    teams.set(t.id, t.name);
    for (const r of t.roles) roles.set(r.id, r.name);
  }
  return { people, profiles, teams, roles, titles, modules: new Map(from.modules.map((m) => [m.key, m.label.replace(/ \(.*\)$/, '')])) };
}

export function toEntry(row: HistoryRow, names: Names): Entry {
  const told = new Teller(row, names).tell();
  return {
    id: row.id, at: row.at, kind: row.kind, who: row.actor?.full_name ?? GONE,
    what: told.what, changes: told.changes ?? [], note: told.note ?? '',
  };
}

class Teller {
  private readonly detail: Values;
  private readonly before: Values;
  private readonly after: Values;

  constructor(private readonly row: HistoryRow, private readonly names: Names) {
    this.detail = valuesOf(row.detail);
    this.before = valuesOf(this.detail['before']);
    this.after = valuesOf(this.detail['after']);
  }

  tell(): Told {
    const { action } = this.row;
    if (action === 'setting_update') return this.setting();
    if (action === 'org_reorder_titles') return this.reordered();
    if (action === 'org_set_role_members') return this.members();
    const org = /^org_(create|update|delete)_([a-z_]+)$/.exec(action);
    if (org) return this.listThing(org[1], org[2]);
    return this.aboutPerson(action) ?? this.aboutProfile(action) ?? this.unknown();
  }

  // ---------- people ----------

  private aboutPerson(action: string): Told | null {
    const name = this.target();
    const own = this.row.actor !== null && this.row.actor.id === this.row.entity_id;
    switch (action) {
      case 'register': return { what: 'made an account' };
      case 'approve_user': return this.approved(name);
      case 'set_role': return { what: `changed ${name}'s role`, changes: this.changes() };
      case 'update_user': {
        const fields = (Array.isArray(this.detail['fields']) ? this.detail['fields'] : []).map((f) => small(FIELDS[String(f)] ?? spaced(String(f))));
        return { what: `changed ${own ? 'their own' : `${name}'s`} ${listed([...new Set(fields)]) || 'details'}`, note: 'The values before and after are not recorded for this.' };
      }
      case 'reset_password': return { what: `gave ${name} a new temporary password` };
      case 'change_password': return { what: 'changed their own password' };
      case 'delete_user': return { what: `deleted ${typeof this.detail['name'] === 'string' ? this.detail['name'] : name}'s account` };
      case 'disable_user': return { what: `switched off ${name}'s account` };
      case 'view_as_start': return { what: `began looking at the app as ${name}` };
      case 'view_as_end': return { what: `stopped looking at the app as ${name}` };
      case 'user_set_profile': {
        const [from, to] = [this.before['profile_id'], this.after['profile_id']];
        const what = same(from, to) ? `kept ${name}'s profile, ${this.profile(to)}`
          : from == null ? `gave ${name} the profile ${this.profile(to)}` : `changed ${name}'s profile from ${this.profile(from)} to ${this.profile(to)}`;
        return { what, changes: this.changes() };
      }
      case 'override_set': return this.exceptions(name);
      default: return null;
    }
  }

  private approved(name: string): Told {
    const as = this.after['profile_id'] == null ? '' : ` as ${this.profile(this.after['profile_id'])}`;
    const again = this.before['status'] === 'disabled';
    return { what: again ? `switched ${name}'s account on again${as}` : `let ${name} in${as}`, changes: this.changes() };
  }

  private exceptions(name: string): Told {
    const keys = this.differing(this.before, this.after);
    const changes = keys.map((key) => ({ field: this.module(key), before: this.grant(this.before[key]), after: this.grant(this.after[key]) }));
    const where = listed(changes.map((c) => c.field));
    if (!keys.length) return { what: `saved ${name}'s exceptions, with no change` };
    if (keys.every((key) => !(key in this.after))) return { what: `took away ${name}'s ${keys.length === 1 ? 'exception' : 'exceptions'} for ${where}`, changes };
    if (keys.every((key) => !(key in this.before))) return { what: `made ${keys.length === 1 ? 'an exception' : 'exceptions'} for ${name} in ${where}`, changes };
    return { what: `changed ${name}'s exceptions for ${where}`, changes };
  }

  // ---------- profiles ----------

  private aboutProfile(action: string): Told | null {
    if (!/^profile_(create|update|delete)$/.test(action)) return null;
    const [old, now] = [this.before['name'], this.after['name']];
    const grants = [valuesOf(this.before['grants']), valuesOf(this.after['grants'])] as const;
    const keys = this.differing(...grants);
    const rows = keys.map((key) => ({ field: this.module(key), before: this.grant(grants[0][key]), after: this.grant(grants[1][key]) }));
    if (action === 'profile_create') return { what: `made the profile ${now}`, changes: rows };
    if (action === 'profile_delete') return { what: `deleted the profile ${old}`, changes: rows };
    const renamed = !same(old, now);
    const changes = [...(renamed ? [{ field: 'Name', before: String(old), after: String(now) }] : []), ...rows];
    if (!changes.length) return { what: `saved the profile ${now}, with no change` };
    const may = `what the profile ${now} may do in ${listed(rows.map((r) => r.field))}`;
    if (!renamed) return { what: `changed ${may}`, changes };
    return { what: `renamed the profile ${old} to ${now}${rows.length ? `, and changed ${may}` : ''}`, changes };
  }

  // ---------- teams, roles, titles and lists ----------

  private listThing(verb: string, type: string): Told {
    const thing = THINGS[type] ?? spaced(type);
    const old = this.before['name'];
    const name = this.after['name'] ?? old ?? this.lookup(type) ?? '';
    const team = this.after['team_id'] ?? this.before['team_id'];
    const inTeam = type === 'role' && team != null ? ` in ${this.value('team_id', team)}` : '';
    if (verb === 'create') return { what: `added the ${thing} ${name}${inTeam}`, changes: this.changes().filter((c) => c.field !== FIELDS['sort']) };
    if (verb === 'delete') return { what: `deleted the ${thing} ${old ?? name}${inTeam}`, changes: this.changes().filter((c) => c.field !== FIELDS['sort']) };
    // only what was sent is in `after`: a field that is not there did not change
    const keys = this.differing(this.before, this.after).filter((key) => key in this.after && !HIDDEN_FIELDS.has(key));
    const changes = keys.map((key) => this.change(key));
    if (keys.length !== 1) return { what: keys.length ? `changed the ${thing} ${name}` : `saved the ${thing} ${name}, with no change`, changes };
    const key = keys[0];
    const to = this.after[key];
    const what: Record<string, string> = {
      name: `renamed the ${thing} ${old} to ${name}`,
      sort: `moved the ${thing} ${name} in the list`,
      team_id: `moved the role ${name} to ${this.value(key, to)}`,
      leader_id: to == null ? `left ${name} without a leader` : `made ${this.value(key, to)} the leader of ${name}`,
      lead_id: to == null ? `left ${name} without a lead` : `made ${this.value(key, to)} the lead of ${name}`,
    };
    return { what: what[key] ?? `changed the ${small(FIELDS[key] ?? spaced(key))} of the ${thing} ${name}`, changes };
  }

  private members(): Told {
    const ids = (value: unknown): number[] => (Array.isArray(value) ? value.map(Number) : []);
    const [before, after] = [ids(this.detail['before']), ids(this.detail['after'])];
    const people = (all: number[]): string[] => all.map((id) => this.person(id));
    const [joined, left] = [people(after.filter((id) => !before.includes(id))), people(before.filter((id) => !after.includes(id)))];
    const role = this.lookup('role') ?? 'a role since deleted';
    const what = joined.length && left.length ? `put ${listed(joined)} in ${role} in place of ${listed(left)}`
      : joined.length ? `put ${listed(joined)} in ${role}` : left.length ? `took ${listed(left)} out of ${role}` : `saved who is in ${role}, with no change`;
    return { what, changes: joined.length || left.length ? [{ field: 'People', before: people(before).join(', ') || null, after: people(after).join(', ') || null }] : [] };
  }

  /** Before: the place of each title. After: the title at each place. */
  private reordered(): Told {
    const title = (id: unknown): string => this.names.titles.get(Number(id)) ?? 'one since deleted';
    const places = Object.entries(this.before).sort(([, a], [, b]) => Number(a) - Number(b)).map(([id]) => title(id));
    const now = Object.entries(this.after).sort(([a], [b]) => Number(a) - Number(b)).map(([, id]) => title(id));
    return { what: 'put the job titles in another order', changes: [{ field: 'Order', before: places.join(', ') || null, after: now.join(', ') || null }] };
  }

  // ---------- settings ----------

  private setting(): Told {
    const key = Object.keys({ ...this.before, ...this.after })[0] ?? '';
    const [old, now] = [this.before[key], this.after[key]];
    if (key === 'logo') return { what: now == null ? 'removed the logo' : 'uploaded a logo' };
    if (key === 'modules_off') return this.switched(old, now);
    if (key === 'dataset_labels') {
      const [a, b] = [valuesOf(old), valuesOf(now)];
      const keys = this.differing(a, b);
      const changes = keys.map((k) => ({ field: this.settingName(k), before: String(a[k] ?? ''), after: String(b[k] ?? '') }));
      return { what: keys.length ? `renamed ${listed(changes.map((c) => `${quoted(c.before)} to ${quoted(c.after)}`))}` : 'saved the ticket names, with no change', changes };
    }
    const name = small(this.settingName(key));
    const [from, to] = [this.settingValue(key, old), this.settingValue(key, now)];
    const changes = [{ field: this.settingName(key), before: from, after: to }];
    if (typeof now === 'boolean') return { what: `switched ${now ? 'on' : 'off'} ${name}`, changes };
    if (to === null) return { what: `cleared the ${name}`, changes };
    const text = typeof now === 'string' && key !== 'timezone';
    const said = (value: string): string => (text ? quoted(value) : value);
    return { what: from === null ? `set the ${name} to ${said(to)}` : `changed the ${name} from ${said(from)} to ${said(to)}`, changes };
  }

  private switched(old: unknown, now: unknown): Told {
    const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
    const [was, is] = [list(old), list(now)];
    const off = is.filter((m) => !was.includes(m)).map((m) => this.module(m));
    const on = was.filter((m) => !is.includes(m)).map((m) => this.module(m));
    const what = [off.length ? `switched off ${listed(off)}` : '', on.length ? `switched on ${listed(on)}` : ''].filter(Boolean).join(' and ');
    return {
      what: what ? `${what} for everyone` : 'saved the modules, with no change',
      changes: [...off.map((field) => ({ field, before: 'On', after: 'Off' })), ...on.map((field) => ({ field, before: 'Off', after: 'On' }))],
    };
  }

  private settingName(key: string): string {
    return (FIELD_NAMES as Record<string, string>)[key] ?? titled(key);
  }

  private settingValue(key: string, value: unknown): string | null {
    if (value === '' || (Array.isArray(value) && !value.length)) return null;
    if (key === 'fy_start_month') return MONTH_NAMES[Number(value) - 1] ?? this.value(key, value);
    if (key === 'session_hours' && value != null) return `${value} ${Number(value) === 1 ? 'hour' : 'hours'}`;
    if (key === 'default_profile_id' && value != null) return this.profile(value);
    return this.value(key, value);
  }

  // ---------- anything else, and the parts ----------

  private unknown(): Told {
    const { action } = this.row;
    if (isValues(this.detail['before']) || isValues(this.detail['after'])) return { what: `did ${quoted(spaced(action))}`, changes: this.changes() };
    const changes = Object.entries(this.detail).map(([key, value]) => ({ field: FIELDS[key] ?? titled(key), before: null, after: this.value(key, value) }));
    return { what: `did ${quoted(spaced(action))}`, changes };
  }

  private changes(): Change[] {
    return this.differing(this.before, this.after).filter((key) => !HIDDEN_FIELDS.has(key)).map((key) => this.change(key));
  }

  private change(key: string): Change {
    return { field: FIELDS[key] ?? titled(key), before: this.value(key, this.before[key]), after: this.value(key, this.after[key]) };
  }

  private differing(a: Values, b: Values): string[] {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((key) => !same(a[key], b[key]));
  }

  private value(key: string, value: unknown): string | null {
    if (value === null || value === undefined || value === '') return null;
    if (key === 'profile_id') return this.profile(value);
    if (key === 'team_id') return this.names.teams.get(Number(value)) ?? 'a team since deleted';
    if (key === 'job_title_id') return this.names.titles.get(Number(value)) ?? 'a job title since deleted';
    if (key === 'leader_id' || key === 'lead_id') return this.person(Number(value));
    if (key === 'status') return STATUSES[String(value)] ?? titled(String(value));
    if (key === 'sort' && typeof value === 'number') return String(value + 1);
    if (key === 'colour') return titled(String(value));
    if (typeof value === 'boolean') return value ? 'On' : 'Off';
    if (Array.isArray(value)) return value.map((item) => (isValues(item) ? JSON.stringify(item) : String(item))).join(', ') || null;
    return isValues(value) ? JSON.stringify(value) : String(value);
  }

  /** An exception may name a level, a scope or both. */
  private grant(value: unknown): string | null {
    const { level, scope } = valuesOf(value) as { level?: AccessLevel | null; scope?: AccessScope | null };
    const said = [level ? (LEVELS[level] ?? String(level)) : '', scope && level !== 'hidden' ? (SCOPES[scope] ?? String(scope)) : ''].filter(Boolean).join(', ');
    return said ? said.charAt(0).toUpperCase() + said.slice(1) : null;
  }

  private target(): string {
    const name = this.after['target_name'];
    return typeof name === 'string' ? name : this.person(this.row.entity_id);
  }

  private lookup(type: string): string | undefined {
    const held = { title: this.names.titles, team: this.names.teams, role: this.names.roles }[type];
    return held?.get(this.row.entity_id ?? -1);
  }

  private person(id: number | null): string {
    return this.names.people.get(id ?? -1) ?? 'a deleted person';
  }

  private profile(id: unknown): string {
    return this.names.profiles.get(Number(id)) ?? 'one since deleted';
  }

  private module(key: string): string {
    return this.names.modules.get(key) ?? titled(key);
  }
}
