// What an answer is written from: the passages that match the question, as the person asking may see them
// (_find, _for_model and _cards of backend/app/routes/chatbot.py).
//
// Whoever has no access to tickets gets of a ticket only how it was fixed, under the name CASE1, with
// ticket numbers blanked; and never an article that is for support staff only. The database leaves those
// out of the search itself, so nothing later can let them through, the AI service included.
import type { Source, Turn } from "../../ai/provider.ts";
import type { Db } from "../../shared/db.ts";
import { sql } from "../../shared/sql.ts";

const MOST = 6;
const CONTEXT_CHARS = 6_000;
export const CASE_TITLE = "Based on a past resolved case";
const TICKET_NUMBER = /\b(INC|RITM|REQ|CHG|SCTASK|TASK|PRB|IMS)[ -]?\d+\b/gi;
const FIX = "\nResolution: ";

interface Hit { kind: "kb" | "ticket"; ref: string; part: number }
interface Passage extends Hit { title: string; body: string; has_images: boolean; staff_only: boolean }
export interface Card { kind: string; ref: string; title: string; url: string | null; has_images: boolean }
/** Of one article or ticket: the found passages with their neighbours, in reading order. */
export interface Found extends Passage {
  /** CASE1 and so on, for a person who may not see tickets. */
  hidden: string | null;
}

/** `tickets`: whether resolved tickets may be used at all; `full`: whether this person may see them. */
export async function find(db: Db, question: string, history: readonly Turn[], full: boolean, tickets: boolean): Promise<Found[]> {
  const search = (text: string) => db.all<Hit>(sql`select kind, ref, part from servie.search(${text}, ${MOST}, ${full}, ${tickets})`);
  let hits = await search(question);
  const previous = history.findLast((turn) => turn.role === "user")?.content;
  // a short follow-up ("what about on a Mac?") also searches with the question before it; a longer one
  // that finds nothing is a new topic
  if (!hits.length && previous && (await db.value<number>(sql`select count(*) from servie.search_words(${question})`))! <= 2) {
    hits = await search(`${question} ${previous}`);
  }
  return hits.length ? gather(await passages(db, hits), hits, full) : [];
}

function passages(db: Db, hits: readonly Hit[]): Promise<Passage[]> {
  return db.all<Passage>(sql`
    select p.kind, p.ref, p.part, p.title, p.has_images, p.staff_only,
           case p.kind when 'ticket' then (servie.ticket_passage(r)).body else p.body end as body
    from search_passages p left join ticket_rows r on r.id = p.row_id
    where exists (select 1 from unnest(${hits.map((hit) => hit.kind)}::text[], ${hits.map((hit) => hit.ref)}::text[], ${hits.map((hit) => hit.part)}::int[])
                    as h(kind, ref, part)
                  where h.kind = p.kind and h.ref = p.ref and p.part between h.part - 1 and h.part + 1)
    order by p.kind, p.ref, p.part`);
}

function gather(read: readonly Passage[], hits: readonly Hit[], full: boolean): Found[] {
  const first = hits.filter((hit, at) => hits.findIndex((other) => other.kind === hit.kind && other.ref === hit.ref) === at);
  let cases = 0;
  return first.flatMap(({ kind, ref }) => {
    const mine = read.filter((passage) => passage.kind === kind && passage.ref === ref);
    if (!mine.length) return [];
    const body = mine.map((passage) => passage.body).join("\n");
    return [{ ...mine[0], body, hidden: kind === "ticket" && !full ? `CASE${cases += 1}` : null }];
  });
}

const cap = (text: string) => text.length <= CONTEXT_CHARS ? text : [...text].slice(0, CONTEXT_CHARS).join("");

/** Only how it was fixed. The last "Resolution:" counts, so that the problem's own words never slip in. */
function fixOnly(body: string): string {
  const at = body.lastIndexOf(FIX);
  return cap(at < 0 ? "" : body.slice(at + FIX.length).replace(TICKET_NUMBER, "[ticket]"));
}

export const forModel = (found: readonly Found[]): Source[] => found.map((each) => each.hidden
  ? { ref: each.hidden, title: CASE_TITLE, text: fixOnly(each.body), internal: false, private: true, article: false }
  : { ref: each.ref, title: each.title, text: cap(each.body), internal: each.staff_only, article: each.kind === "kb" });

/** What the person can open, best first. */
export const cards = (found: readonly Found[], base: string): Card[] => found.map((each) => each.hidden
  ? { kind: "case", ref: each.hidden, title: CASE_TITLE, url: null, has_images: false }
  : {
    kind: each.kind, ref: each.ref, title: each.title,
    url: base && each.kind === "kb" ? `${base}/kb_view.do?sysparm_article=${each.ref}` : null, has_images: each.has_images,
  });

/** Whether the answer cites this source, and not another whose number only begins or ends the same. */
export function names(ref: string, answer: string): boolean {
  return new RegExp(`(?<![\\p{L}\\p{N}_-])${ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_-])`, "u").test(answer);
}
