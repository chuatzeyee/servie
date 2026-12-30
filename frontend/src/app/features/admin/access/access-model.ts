import { AccessGrant, AccessLevel, AccessModuleDef, AccessProfileSummary, AccessScope, ModuleKey, UserOverrides } from '../../../core/models';
import { NAV_ITEMS } from '../../../layout/nav-items';

/** One choice of a segmented control. */
export interface Choice {
  readonly value: string;
  readonly label: string;
}

/** The levels, as the server names them, in the words the page uses. */
export const LEVELS: readonly (Choice & { readonly value: AccessLevel })[] = [
  { value: 'hidden', label: 'None' },
  { value: 'view', label: 'View' },
  { value: 'edit', label: 'Edit' },
  { value: 'manage', label: 'Manage' },
];
const SCOPES: readonly AccessScope[] = ['own', 'roles', 'teams', 'everyone'];
const WHOSE: Record<AccessScope, string> = {
  own: 'only their own',
  roles: "their role's",
  teams: "their team's",
  everyone: "everyone's",
};

export const levelWord = (level: AccessLevel): string => LEVELS.find((l) => l.value === level)?.label ?? level;
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** A module as a row shows it. */
export interface ModuleView {
  readonly key: ModuleKey;
  readonly name: string;
  readonly icon: string;
  readonly about: string;
  readonly scoped: boolean;
}

export interface ModuleGroup {
  readonly title: string;
  readonly modules: readonly ModuleView[];
}

/** What a module is for. One that only some editions have says no more than its name. */
const ABOUT: Partial<Record<string, string>> = {
  home: 'The first page, with what needs attention.',
  tickets: 'Ticket reports, trends and uploads.',
  ask: 'Questions and answers about IT.',
  tasks: 'The board, the timeline and the table.',
  workload: 'How much each person has to do.',
  inventory: 'Equipment, keys and loans.',
  stocktake: 'Counting what is really there.',
  huddles: 'Meetings, their agenda and slides.',
  leave: 'Who is away, and when.',
  requests: 'What other people ask your team for.',
  admin: 'These pages. People need Manage to open them.',
};

const GROUPS = ['Everyday', 'Plan', 'Assets', 'Team', 'Admin', 'Other'] as const;

/** The modules under the sidebar's headings, in the server's order. */
export function groupModules(defs: readonly AccessModuleDef[]): ModuleGroup[] {
  const placed = defs.map((def) => {
    const nav = NAV_ITEMS.find((item) => item.module === def.key);
    const group = def.key === 'admin' ? 'Admin' : nav ? nav.group || 'Everyday' : 'Other';
    // the server adds the names of the pages in brackets, which the description says
    const name = def.label.replace(/\s*\(.*\)$/, '');
    return { group, view: { key: def.key, name, icon: nav?.icon ?? 'lucideShieldCheck', about: ABOUT[def.key] ?? '', scoped: def.scoped } };
  });
  return GROUPS.map((title) => ({ title, modules: placed.filter((p) => p.group === title).map((p) => p.view) })).filter((g) => g.modules.length);
}

/** What a scope lets people see, for a scoped module: "Everyone's tasks". */
export const scopeWords = (scope: AccessScope, module: ModuleView): string => `${capital(WHOSE[scope])} ${module.name.toLowerCase()}`;
export const scopeChoices = (module: ModuleView): Choice[] => SCOPES.map((value) => ({ value, label: scopeWords(value, module) }));

export type Grants = Partial<Record<ModuleKey, AccessGrant>>;

export const sameGrant = (a: AccessGrant | undefined, b: AccessGrant | undefined): boolean => a?.level === b?.level && a?.scope === b?.scope;

/** A person's grants: the profile's, with what was set for that person on top. */
export function withOverrides(profile: AccessProfileSummary | null, overrides: UserOverrides): Grants {
  const out: Grants = { ...profile?.grants };
  for (const [key, field] of Object.entries(overrides) as [ModuleKey, UserOverrides[ModuleKey]][]) {
    const base = out[key];
    if (field) out[key] = { level: field.level ?? base?.level ?? 'hidden', scope: field.scope ?? base?.scope ?? null };
  }
  return out;
}

/** "Can manage 3 of 11 modules, edit 6 and view 1. Sees everyone's work." */
export function summary(grants: Grants, modules: readonly Pick<AccessModuleDef, 'key' | 'scoped'>[]): string {
  const at = (level: AccessLevel): number => modules.filter((m) => (grants[m.key]?.level ?? 'hidden') === level).length;
  const parts = (['manage', 'edit', 'view'] as const).map((level) => ({ level, n: at(level) })).filter((p) => p.n > 0);
  if (!parts.length) return 'Cannot open any module.';
  const [first, ...rest] = parts;
  const lead = first.n === modules.length ? `all ${first.n} modules` : `${first.n} of ${modules.length} modules`;
  const others = rest.map((p) => `${p.level} ${p.n}`);
  const words = [`${first.level} ${lead}`, ...others];
  const joined = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;

  const open = modules.filter((m) => m.scoped && (grants[m.key]?.level ?? 'hidden') !== 'hidden');
  const scopes = new Set(open.map((m) => grants[m.key]?.scope ?? 'own'));
  const [only] = scopes;
  const sees = !scopes.size ? '' : scopes.size === 1 ? ` Sees ${WHOSE[only]} work.` : ' Whose work they see differs by module.';
  return `Can ${joined}.${sees}`;
}

export const countOf = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** "Ada, Ben and 3 more" */
export function someNames(names: readonly string[], most = 3): string {
  if (names.length > most + 1) return `${names.slice(0, most).join(', ')} and ${names.length - most} more`;
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export const initialsOf = (name: string): string => {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase() || '?';
};
