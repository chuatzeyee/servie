// The list as a workbook (backend/app/routes/tickets.py, download). A file of 50,000 tickets is 30 MB before it
// is packed, so the database writes the XML of the rows, some thousand at a time, and only the packed
// pieces are held.
import type { Db } from "../../shared/db.ts";
import { refuse } from "../../shared/errors.ts";
import { ident, join, sql, type Sql } from "../../shared/sql.ts";
import { familyOf, hiddenTopics } from "../../shared/ticket_topics.ts";
import { type Filters, explore, orderBy, type Period } from "./store.ts";
import { type Part, Packer, zip } from "./zip.ts";

const AT_ONCE = 2_000;
const HEADER = [
  "Number", "Dataset", "Opened", "Resolved", "Closed", "Hours to resolve", "Priority", "Caller", "Department String", "Incident Type",
  "Category", "Subcategory", "Description", "State", "Assignment group", "Team", "Assigned to", "Location", "Family", "Enquiries or Issues",
  "Topic", "Application",
];
const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
/** The parts of a workbook with one sheet, but for the sheet. */
const FRAME: Record<string, string> = {
  "[Content_Types].xml": `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/>` +
    `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="${TYPE}.worksheet+xml"/></Types>`,
  "_rels/.rels": `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  "xl/workbook.xml": `<workbook ${MAIN} xmlns:r="${OFFICE}"><sheets><sheet name="Classified" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
};

const row = (cells: readonly string[]) => `<row>${cells.map((cell) => `<c t="inlineStr"><is><t>${cell}</t></is></c>`).join("")}</row>`;

/** A cell with a text, which a spreadsheet never runs whatever it begins with. */
const cell = (text: Sql): Sql => sql`coalesce('<c t="inlineStr"><is><t xml:space="preserve">' || nullif(
  replace(replace(replace(regexp_replace(${text}, ${"[\\x01-\\x08\\x0b\\x0c\\x0e-\\x1f]"}, '', 'g'), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '') || '</t></is></c>', '<c/>')`;
// the export's own form, so that a downloaded file can be uploaded again
const stamp = (column: Sql): Sql => cell(sql`to_char(${column} at time zone 'UTC', 'DD/MM/YYYY HH24:MI:SS')`);

/** One row of the sheet, its columns in the order of HEADER. */
const LINE = join([
  cell(sql`r.number`), cell(sql`b.dataset`), stamp(sql`r.opened`), stamp(sql`r.resolved_at`), stamp(sql`r.closed_at`),
  sql`coalesce('<c><v>' || servie.resolution_hours(r.opened, coalesce(r.resolved_at, r.closed_at)) || '</v></c>', '<c/>')`,
  ...["priority", "caller", "department", "incident_type", "category", "subcategory", "description", "state", "assignment_group", "team", "assigned_to", "location"]
    .map((name) => cell(sql`r.${ident(name)}`)),
  cell(sql`f.family`), cell(sql`r.kind`), cell(sql`r.topic`), cell(sql`r.application`),
], " || ");

export async function download(db: Db, asked: Period & Filters & { q: string; sort: string; noise: string }): Promise<Response> {
  const order = orderBy(asked.sort), rows = await explore(db, asked), hidden = await hiddenTopics(db);
  // the order once, so that a page does not sort them all again
  const ids = await db.values<number>(sql`select r.id ${rows} order by ${order}`);
  if (!ids.length) refuse(404, "No tickets match these filters. Clear one and try again");
  const topics = await db.values<string>(sql`select distinct topic from ticket_rows`);
  const families = topics.map((topic) => familyOf(topic, hidden));
  const sheet = new Packer();
  await sheet.add(`${XML}<worksheet ${MAIN}><sheetData>${row(HEADER)}`);
  for (let at = 0; at < ids.length; at += AT_ONCE) {
    const text = await db.value<string>(sql`
      select string_agg('<row>' || ${LINE} || '</row>', '' order by o.place)
      from unnest(${ids.slice(at, at + AT_ONCE)}::int[]) with ordinality o(id, place) join ticket_rows r on r.id = o.id join ticket_batches b on b.id = r.batch_id
      left join unnest(${topics}::text[], ${families}::text[]) f(topic, family) on f.topic = r.topic`);
    await sheet.add(text!);
  }
  await sheet.add("</sheetData></worksheet>");
  const parts: Part[] = [];
  for (const [name, text] of Object.entries(FRAME)) parts.push(await new Packer().whole(name, XML + text));
  parts.push(await sheet.end("xl/worksheets/sheet1.xml"));
  // the kind and the days were checked, so they are safe in a header
  const name = `tickets_${asked.scope || "all"}_${asked.date_from || "start"}_${asked.date_to || "end"}.xlsx`;
  return new Response(zip(parts), { headers: { "content-type": `${TYPE}.sheet`, "content-disposition": `attachment; filename="${name}"` } });
}
