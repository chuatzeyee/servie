// Taking in the knowledge base. The browser has read the export (hosted/knowledge-reader), as the file is
// too much work for a function, and sends the articles as the form's file, knowledge.json, in parts. They
// wait until all are there; then they replace the old ones at once.
import { logAction } from "../../shared/audit.ts";
import type { Db } from "../../shared/db.ts";
import type { Member } from "../../shared/enter.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { sql } from "../../shared/sql.ts";
import { type Node, readFields } from "../../shared/validate.ts";

export const IMPORTED = "kb_imported_at";
/** The one that an article belongs to: an export names knowledge bases by number only. */
const KNOWLEDGE_BASE = "Knowledge base";
const MOST_PARTS = 20;
const MOST_ARTICLES = 5_000;

const text = (most: number): Node => ({ t: "str", max_length: most });
const UUID = "^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$";
const PART: Record<string, Node> = {
  import: { t: "str", max_length: 36, pattern: UUID },
  part: { t: "int", ge: 1, le: MOST_PARTS },
  of: { t: "int", ge: 1, le: MOST_PARTS },
  dropped: { t: "dict", of: { t: "int", ge: 0, le: 1_000_000 } },
};
const ARTICLE: Record<string, Node> = {
  number: text(40), title: text(300), body: text(2_000_000), has_images: { t: "bool" },
  updated_at: { t: "nullable", of: { t: "str", max_length: 20, pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$" } },
  valid_to: { t: "nullable", of: { t: "date" } },
};
interface Part { import: string; part: number; of: number; dropped: Record<string, number>; articles: unknown[] }

async function read(file: File): Promise<Part> {
  if (!file.name.toLowerCase().endsWith(".json")) refuse(400, "Choose the XML export of your knowledge base");
  let sent: Record<string, unknown>;
  try {
    sent = JSON.parse(await file.text());
  } catch {
    refuse(400, "Choose the XML export of your knowledge base");
  }
  if (typeof sent !== "object" || sent === null || !Array.isArray(sent.articles) || sent.articles.length > MOST_ARTICLES) refuse(422, "Part of this import can't be read. Import the file again");
  const { articles, ...rest } = sent;
  const about = readFields(PART, rest, ["file"], { forbid: true });
  const each = (articles as unknown[]).map((article) => typeof article === "object" && article !== null && !Array.isArray(article)
    ? readFields(ARTICLE, article as Record<string, unknown>, ["file"], { forbid: true })
    : { value: null, faults: [1] });
  if (about.faults.length || each.some(({ faults }) => faults.length)) refuse(422, "Part of this import can't be read. Import the file again");
  const part = about.value as Omit<Part, "articles">;
  if (part.part > part.of) refuse(422, "Part of this import can't be read. Import the file again");
  return { ...part, articles: each.map(({ value }) => value) };
}

export async function importPart(db: Db, user: Member, file: File, openToAll: boolean) {
  const sent = await read(file);
  await db.run(sql`select servie.check_room()`);
  // one import at a time, so that of two last parts each does not miss the other
  await db.run(sql`select pg_advisory_xact_lock(hashtextextended('servie knowledge ' || ${user.org_id}::text, 0))`);
  await db.run(sql`delete from kb_import_parts where at < now() - interval '1 hour'`);
  await db.run(sql`insert into kb_import_parts (import_id, part, articles, dropped)
    values (${sent.import}, ${sent.part}, ${JSON.stringify(sent.articles)}, ${JSON.stringify(sent.dropped)})
    on conflict (org_id, import_id, part) do update set articles = excluded.articles, dropped = excluded.dropped`);
  const here = (await db.value<number>(sql`select count(*) from kb_import_parts where import_id = ${sent.import} and part <= ${sent.of}`))!;
  if (here < sent.of) return ok({ received: here, of: sent.of });
  return ok(await replace(db, user, sent.import, openToAll));
}

async function replace(db: Db, user: Member, id: string, openToAll: boolean) {
  const kept = (await db.value<number>(sql`select coalesce(sum(jsonb_array_length(articles)), 0) from kb_import_parts where import_id = ${id}`))!;
  if (!kept) refuse(400, "No usable articles in this file. Export the Knowledge Articles list as XML.");
  if (kept > MOST_ARTICLES) refuse(413, `An organisation can have ${MOST_ARTICLES} articles at most`);
  const dropped = Object.fromEntries((await db.all<{ reason: string; n: number }>(sql`
    select d.key as reason, sum(d.value::int)::int as n from kb_import_parts, jsonb_each_text(dropped) d where import_id = ${id} group by d.key order by d.key`))
    .map(({ reason, n }) => [reason, n]));
  await db.run(sql`delete from kb_articles`);
  // the last of two with one number counts
  await db.run(sql`
    insert into kb_articles (number, title, knowledge_base, body, has_images, updated_at, valid_to, staff_only)
    select distinct on (a.number) a.number, a.title, ${KNOWLEDGE_BASE}, a.body, a.has_images, a.updated_at, a.valid_to, ${!openToAll}
    from kb_import_parts p, jsonb_array_elements(p.articles) with ordinality e(article, place),
         jsonb_to_record(e.article) a(number text, title text, body text, has_images boolean, updated_at timestamptz, valid_to date)
    where p.import_id = ${id} order by a.number, p.part desc, e.place desc`);
  await db.run(sql`delete from kb_import_parts where import_id = ${id}`);
  const stamp = `${db.now.toISOString().slice(0, 19)}+00:00`;
  await db.run(sql`insert into app_meta (key, value) values (${IMPORTED}, ${stamp}) on conflict (org_id, key) do update set value = excluded.value`);
  await logAction(db, user.id, "import_kb", "kb_article", null, { kept, dropped });
  return { kept, dropped, imported_at: stamp };
}
