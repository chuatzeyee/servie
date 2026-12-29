import type { Db } from "./db.ts";

const quoted = (text: string) =>
  JSON.stringify(text).replace(/[\u007f-\uffff]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** A detail as Python's json.dumps writes it: a task's history shows the text itself. */
export function detailText(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(detailText).join(", ")}]`;
  if (value !== null && typeof value === "object") {
    const held = Object.entries(value).filter(([, item]) => item !== undefined);
    return `{${held.map(([key, item]) => `${quoted(key)}: ${detailText(item)}`).join(", ")}}`;
  }
  return typeof value === "string" ? quoted(value) : JSON.stringify(value);
}

/** Adds a line to the organisation's history (backend/app/audit.py). `actorId` is null for the app itself. */
export async function logAction(
  db: Db, actorId: number | null, action: string, entityType: string, entityId: number | null = null, detail: Record<string, unknown> = {},
): Promise<void> {
  await db.insert("audit_logs", { actor_id: actorId, action, entity_type: entityType, entity_id: entityId, detail: detailText(detail) });
}
