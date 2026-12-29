// What the Admin page sends about access, read as backend/app/routes/access.py reads it.
import type { GrantIn, Module, OverrideFieldIn } from "../../contract/types.ts";
import { type Grant, type Level, LEVELS, MODULES, SCOPED, type Scope, SCOPES } from "../../shared/access.ts";
import { refuse } from "../../shared/errors.ts";

export type Fields = { level: Level | null; scope: Scope | null };

/** A text as Python's repr() writes it into a message. */
const quoted = (text: string) => {
  const plain = text.replaceAll("\\", "\\\\");
  return text.includes("'") && !text.includes('"') ? `"${plain}"` : `'${plain.replaceAll("'", "\\'")}'`;
};

function known<T extends string>(kind: string, all: readonly T[], sent: string): T {
  return all.find((one) => one === sent) ?? refuse(422, `Unknown ${kind}: ${quoted(sent)}`);
}

export const noGrant = (module: Module): Grant => ({ level: "hidden", scope: SCOPED.has(module) ? "everyone" : null });
export const noGrants = () => Object.fromEntries(MODULES.map((module) => [module, noGrant(module)])) as Record<Module, Grant>;

function readScope(module: Module, sent: string | null): Scope | null {
  if (sent === null) return null;
  if (!SCOPED.has(module)) refuse(422, `${quoted(module)} does not carry a scope`);
  return known("scope", SCOPES, sent);
}

/** A profile's grants. A scope that was not sent is null: the one that the profile has stays. */
export function readGrants(sent: Record<string, GrantIn>): [Module, { level: Level; scope: Scope | null }][] {
  return Object.entries(sent).map(([name, raw]) => {
    const module = known("module", MODULES, name);
    const level = known("level", LEVELS, raw.level);
    return [module, { level, scope: readScope(module, raw.scope) }];
  });
}

/** One person's exceptions. Null is "as in the profile", and "hidden" is a level like any other. */
export function readOverrides(sent: Record<string, OverrideFieldIn>): [Module, Fields][] {
  return Object.entries(sent).map(([name, raw]) => {
    const module = known("module", MODULES, name);
    if (raw.level === null && raw.scope === null) refuse(422, `${quoted(module)} override must set level or scope`);
    const level = raw.level === null ? null : known("level", LEVELS, raw.level);
    return [module, { level, scope: readScope(module, raw.scope) }];
  });
}
