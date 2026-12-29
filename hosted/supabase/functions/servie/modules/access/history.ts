// GET /api/access/history: who changed what about access and the organisation.
import { refuse } from "../../shared/errors.ts";
import type { Db } from "../../shared/db.ts";
import { join, sql, type Sql } from "../../shared/sql.ts";
import { utcIso } from "../../shared/time.ts";

const KINDS = ["org", "profile", "override", "user", "setting", "view_as"];
const MOST = 500;
/** About a person, from before the names began with their kind. */
const USER_ACTIONS = ["register", "approve_user", "set_role", "update_user", "reset_password", "change_password", "delete_user", "disable_user"];

const kindOf = (action: string) =>
  USER_ACTIONS.includes(action) ? "user" : KINDS.find((kind) => action === kind || action.startsWith(`${kind}_`)) ?? null;

function ofKind(kind: string): Sql {
  const named = sql`(l.action = ${kind} or starts_with(l.action, ${`${kind}_`}))`;
  return kind === "user" ? sql`(${named} or l.action = any(${USER_ACTIONS}::text[]))` : named;
}

interface Line {
  id: number;
  at: string;
  actor_id: number | null;
  actor: string | null;
  action: string;
  entity_type: string;
  entity_id: number | null;
  detail: string;
}

/** What a line of the history says; {} for one that is no JSON. */
export function detailOf(text: string): unknown {
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

export async function history(db: Db, asked: { user_id: number | null; kind: string | null; limit: number; before_id: number | null }) {
  const { user_id, kind, before_id } = asked;
  if (kind !== null && !KINDS.includes(kind)) refuse(422, `Unknown kind: '${kind}'`);
  const conditions = [
    sql`(${join((kind === null ? KINDS : [kind]).map(ofKind), " or ")})`,
    // changes by this person, and changes to them
    ...(user_id === null ? [] : [sql`(l.actor_id = ${user_id} or (l.entity_type = 'user' and l.entity_id = ${user_id}))`]),
    ...(before_id === null ? [] : [sql`l.id < ${before_id}`]),
  ];
  const lines = await db.all<Line>(sql`
    select l.id, l.at, l.actor_id, u.full_name as actor, l.action, l.entity_type, l.entity_id, l.detail
    from audit_logs l left join users u on u.id = l.actor_id
    where ${join(conditions, " and ")} order by l.id desc limit ${Math.max(1, Math.min(asked.limit, MOST))}`);
  return lines.map((line) => ({
    id: line.id,
    at: utcIso(line.at),
    actor: line.actor_id === null ? null : { id: line.actor_id, full_name: line.actor },
    action: line.action,
    kind: kindOf(line.action),
    entity_type: line.entity_type,
    entity_id: line.entity_id,
    detail: detailOf(line.detail),
  }));
}
