// Reads a ServiceNow export of knowledge articles (the list as XML) in the browser and keeps those worth
// answering from, as backend/app/kb.py does on the self-hosted server. The function has two seconds for a
// request and an export can be 30 MB, so only the text of the articles is sent, in parts.
//
//   const { articles, dropped } = readKnowledge(await file.text(), today);
//   for (const part of partsOf(articles, dropped)) await send(part);   // in this order, one at a time
//
// No framework and no DOM: worker.ts runs it beside the page.
import { htmlToText, unescape } from "./html.ts";

export interface Article {
  number: string;
  title: string;
  body: string;
  has_images: boolean;
  /** 2026-05-10T03:22:11Z */
  updated_at: string | null;
  valid_to: string | null;
}
export interface Knowledge {
  articles: Article[];
  /** Why articles were left out, and how many. */
  dropped: Record<string, number>;
}
export interface Part extends Knowledge {
  import: string;
  part: number;
  of: number;
}

export const MAX_FILE = 30 * 1024 * 1024;
const MIN_BODY = 20;  // shorter ones live in screenshots or attachments
/** What one part may hold, in bytes: the function refuses a request of 4 MB. */
const PART_BYTES = 1_500_000;

/** What each <tag> holds. No regular expression: one takes hours on a file of opening tags alone. */
function* between(text: string, tag: string): Generator<string> {
  const opening = `<${tag}>`, closing = `</${tag}>`;
  let end = 0;
  while (true) {
    const start = text.indexOf(opening, end);
    const stop = start < 0 ? -1 : text.indexOf(closing, start + opening.length);
    if (stop < 0) return;
    yield text.slice(start + opening.length, stop);
    end = stop + closing.length;
  }
}

function field(record: string, name: string): string {
  const [found] = between(record, name);
  const value = (found ?? "").trim();
  return value.length >= 12 && value.startsWith("<![CDATA[") && value.endsWith("]]>") ? value.slice(9, -3).trim() : value;
}

function day(value: string): string | null {
  const text = value.slice(0, 10);
  const read = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00Z`) : null;
  return read && !Number.isNaN(read.getTime()) && read.toISOString().startsWith(text) ? text : null;
}

function moment(value: string): string | null {
  const found = /^(\d{4}-\d{2}-\d{2}) ([01]\d|2[0-3]):([0-5]\d):([0-5]\d)$/.exec(value);
  return found && day(found[1]) ? `${found[1]}T${value.slice(11)}Z` : null;
}

const firstChars = (text: string, most: number) => text.length <= most ? text : [...text].slice(0, most).join("");

/** Why this article is not kept, or the article. */
function read(record: string, today: string): Article | string {
  const valid_to = day(field(record, "valid_to"));
  if (field(record, "workflow_state") !== "published" || field(record, "active") === "false") return "not published";
  if (field(record, "latest") === "false") return "older version";
  if (valid_to !== null && valid_to < today) return "expired";
  const raw = field(record, "text");
  const body = htmlToText(raw);
  if ([...body.slice(0, 2 * MIN_BODY)].length < MIN_BODY) return "no text";
  return {
    number: firstChars(field(record, "number"), 40),
    title: firstChars(unescape(field(record, "short_description")), 300),
    body,
    has_images: /<img|&lt;img/i.test(raw),
    updated_at: moment(field(record, "sys_updated_on")),
    valid_to,
  };
}

/** `today` is the organisation's day, as 2026-12-28: an article that has expired by then is left out. */
export function readKnowledge(xml: string, today: string): Knowledge {
  const articles: Article[] = [];
  const dropped: Record<string, number> = {};
  for (const record of between(xml, "kb_knowledge")) {
    const found = read(record, today);
    if (typeof found === "string") dropped[found] = (dropped[found] ?? 0) + 1;
    else articles.push(found);
  }
  return { articles, dropped };
}

/** The parts to send, each small enough. Always at least one, so that the function can say that nothing was found. */
export function partsOf({ articles, dropped }: Knowledge, id: string = crypto.randomUUID()): Part[] {
  const groups: Article[][] = [[]];
  let size = 0;
  for (const article of articles) {
    const bytes = new TextEncoder().encode(JSON.stringify(article)).length + 1;
    if (size && size + bytes > PART_BYTES) {
      groups.push([]);
      size = 0;
    }
    groups.at(-1)!.push(article);
    size += bytes;
  }
  return groups.map((group, at) => ({ import: id, part: at + 1, of: groups.length, articles: group, dropped: at ? {} : dropped }));
}
