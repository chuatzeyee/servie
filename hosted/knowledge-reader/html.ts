// HTML to plain text as backend/app/kb.py makes it: block elements end lines, list items start with
// "- ". A web worker has no DOM, so the tags are read here, as Python's HTMLParser reads them.
import { BARE, ENTITIES } from "./entities.ts";

const REFERENCE = /&(#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[^\t\n\f <&#;]{1,32};?)/g;
/** What browsers make of these numbers, which are no characters (Windows-1252). */
const WINDOWS = "\u20ac\x81\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\x8d\u017d\x8f\x90\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\x9d\u017e\u0178";

function numbered(code: number): string {
  if (code >= 0x80 && code <= 0x9f) return WINDOWS[code - 0x80];
  if (code === 0 || (code >= 0xd800 && code <= 0xdfff) || code > 0x10ffff) return "\ufffd";
  if (code === 0x0d) return "\r";
  const nothing = (code >= 1 && code <= 8) || (code >= 0xb && code <= 0x1f && code !== 0xc) || code === 0x7f || (code >= 0xfdd0 && code <= 0xfdef) || (code & 0xfffe) === 0xfffe;
  return nothing ? "" : String.fromCodePoint(code);
}

/** Python's html.unescape(). */
export function unescape(text: string): string {
  return text.replace(REFERENCE, (whole, name: string) => {
    if (name[0] === "#") {
      const hex = name[1] === "x" || name[1] === "X";
      return numbered(parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10));
    }
    if (name.endsWith(";") && ENTITIES.has(name.slice(0, -1))) return ENTITIES.get(name.slice(0, -1))!;
    // the longest beginning that is a name by itself: &notit is "not" and "it"
    for (let end = name.length; end > 1; end -= 1) {
      const beginning = name.slice(0, end);
      if (BARE.has(beginning)) return ENTITIES.get(beginning)! + name.slice(end);
    }
    return whole;
  });
}

const BLOCKS = new Set(["p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "table", "ul", "ol", "pre"]);
const TAG_NAME = /^[a-zA-Z][^\t\n\r\f />\0]*/;
const BULLET = /^[\u2022\u00b7\u25aa\u25e6\u25cf\uf0b7]\s*/;

/** Where the tag that begins at `from` ends: the first ">" outside quotes, or -1. */
function endOfTag(html: string, from: number): number {
  let quote = "";
  for (let at = from; at < html.length; at += 1) {
    const char = html[at];
    if (quote) {
      if (char === quote) quote = "";
    } else if ((char === '"' || char === "'") && /=\s*$/.test(html.slice(Math.max(0, at - 8), at))) quote = char;
    else if (char === ">") return at;
  }
  return -1;
}

function parts(html: string): string[] {
  const out: string[] = [];
  let at = 0;
  const say = (text: string) => { if (text) out.push(unescape(text)); };
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open < 0) break;
    say(html.slice(at, open));
    const closing = html[open + 1] === "/";
    const name = TAG_NAME.exec(html.slice(open + (closing ? 2 : 1), open + 80))?.[0].toLowerCase();
    if (name) {
      const end = endOfTag(html, open + 1);
      if (end < 0) return out;  // a tag that never ends holds the rest
      if (BLOCKS.has(name)) out.push("\n");
      if (!closing && name === "li") out.push("- ");
      if (!closing && html[end - 1] === "/" && BLOCKS.has(name)) out.push("\n");  // <br/> opens and closes
      at = end + 1;
      if (!closing && (name === "script" || name === "style") && html[end - 1] !== "/") {
        const close = html.toLowerCase().indexOf(`</${name}`, at);
        out.push(html.slice(at, close < 0 ? html.length : close));
        at = close < 0 ? html.length : close;
      }
    } else if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      at = end < 0 ? html.length : end + 3;
    } else if (html[open + 1] === "!" || html[open + 1] === "?" || closing) {
      const end = html.indexOf(">", open + 2);
      at = end < 0 ? html.length : end + 1;
    } else {
      out.push("<");
      at = open + 1;
    }
  }
  say(html.slice(at));
  return out;
}

// what Python's splitlines() takes for the end of a line
// deno-lint-ignore no-control-regex
const LINES = /\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/;

export function htmlToText(body: string): string {
  const html = body.includes("&lt;") && !body.includes("<") ? unescape(body) : body;  // an escaped body
  const lines = parts(html).join("").split(LINES).map((line) => line.replace(/[ \t\u00a0]+/g, " ").trim().replace(BULLET, "- "));
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
