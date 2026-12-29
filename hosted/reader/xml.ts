// XML as a stream of tags and texts, for the few kinds of part that a workbook has. No document type is
// taken, so there are no entities to expand or fetch but the five that every XML has.
import { Broken, Refused, TOO_BIG } from "./limits.ts";

export const OPEN = 1, CLOSE = 2, TEXT = 3, END = 0;

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
// deno-lint-ignore no-control-regex
const FORBIDDEN = /[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/;
/** Characters of one text or tag. */
const LONGEST = 16 * 1024 * 1024;
const NAME = /^[^\s/>=<"'&]+/;

export function decode(text: string): string {
  if (FORBIDDEN.test(text)) throw new Broken("character");
  const lines = text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text;
  if (!lines.includes("&")) return lines;
  return lines.replace(/&([^;]{0,12})(;?)/g, (_, name: string, end: string) => {
    if (!end) throw new Broken("entity");
    if (name in NAMED) return NAMED[name];
    const number = /^#(?:x([0-9a-fA-F]+)|(\d+))$/.exec(name);
    const code = number ? parseInt(number[1] ?? number[2], number[1] ? 16 : 10) : NaN;
    if (!(code <= 0x10ffff) || (code >= 0xd800 && code < 0xe000)) throw new Broken("entity");
    const letter = String.fromCodePoint(code);
    if (FORBIDDEN.test(letter)) throw new Broken("entity");
    return letter;
  });
}

export class Tags {
  /** The tag's name without its prefix. */
  name = "";
  /** Of a TEXT, already decoded. */
  text = "";
  private attributes = "";
  private held = "";
  private at = 0;
  private closes = false;
  private readonly source: Iterator<string>;
  private readonly open: string[] = [];

  constructor(source: Iterable<string>) {
    this.source = source[Symbol.iterator]();
  }

  get depth(): number {
    return this.open.length;
  }

  /** More text behind what is held; false at the end. */
  private more(): boolean {
    const next = this.source.next();
    if (next.done) return false;
    this.held = this.held.slice(this.at) + next.value;
    this.at = 0;
    return true;
  }

  /** Where `what` begins, looked for `from` characters on; -1 when the end comes first. */
  private find(what: string, from = 0): number {
    let ahead = from;
    for (;;) {
      const found = this.held.indexOf(what, this.at + ahead);
      if (found >= 0) return found;
      ahead = Math.max(from, this.held.length - this.at - what.length + 1);
      if (ahead > LONGEST) throw new Refused(TOO_BIG);
      if (!this.more()) return -1;
    }
  }

  private until(what: string, from: number): string {
    const found = this.find(what, from);
    if (found < 0) throw new Broken("end");
    const text = this.held.slice(this.at + from, found);
    this.at = found + what.length;
    return text;
  }

  /** OPEN, CLOSE, TEXT or END. An empty tag opens and closes. */
  next(): number {
    if (this.closes) {
      this.closes = false;
      this.open.pop();
      return CLOSE;
    }
    for (;;) {
      if (this.at >= this.held.length && !this.more()) return this.end();
      if (this.at >= this.held.length) continue;
      if (this.held.charCodeAt(this.at) !== 60) {
        const found = this.find("<");
        const end = found < 0 ? this.held.length : found;
        this.text = decode(this.held.slice(this.at, end));
        this.at = end;
        if (this.open.length) return TEXT;
        if (this.text.trim()) throw new Broken("text outside");
        continue;
      }
      while (this.held.length - this.at < 9 && this.more());
      const next = this.held[this.at + 1];
      if (next === "?") {
        this.until("?>", 2);
      } else if (next === "!") {
        if (this.held.startsWith("<!--", this.at)) {
          this.until("-->", 4);
        } else if (this.held.startsWith("<![CDATA[", this.at) && this.open.length) {
          this.text = this.until("]]>", 9);
          return TEXT;
        } else {
          throw new Broken("document type");
        }
      } else {
        return next === "/" ? this.close() : this.start();
      }
    }
  }

  private end(): number {
    if (this.open.length) throw new Broken("not closed");
    return END;
  }

  private close(): number {
    const name = this.until(">", 2).trimEnd();
    if (this.open.pop() !== name) throw new Broken("closed wrongly");
    this.name = local(name);
    return CLOSE;
  }

  private start(): number {
    let tag = this.until(">", 1);
    // a ">" may stand inside an attribute
    while (cutShort(tag)) tag += `>${this.until(">", 0)}`;
    this.closes = tag.endsWith("/");
    const name = NAME.exec(tag)?.[0];
    if (!name) throw new Broken("tag");
    this.attributes = tag.slice(name.length, this.closes ? -1 : undefined);
    this.open.push(name);
    this.name = local(name);
    return OPEN;
  }

  /** An attribute of the tag that was opened last, by its name without a prefix. */
  attribute(name: string): string | undefined {
    const written = this.attributes;
    if (!written.includes("'")) {  // as nearly every program writes them: name="value"
      const from = written.indexOf(` ${name}="`);
      if (from >= 0) return decode(written.slice(from + name.length + 3, written.indexOf('"', from + name.length + 3)));
      if (!/[:\t\r\n]|\s=|=\s/.test(written)) return undefined;
    }
    for (const [, key, double, single] of written.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      if (local(key) === name) return decode(double ?? single);
    }
    return undefined;
  }

  /** The texts up to the end of the tag that was opened last, without those of the tags inside it. */
  own(): string {
    const depth = this.open.length;
    let text = "", kind: number;
    while (this.open.length >= depth && (kind = this.next()) !== END) if (kind === TEXT && this.open.length === depth) text += this.text;
    return text;
  }

  /** Passes over the rest of the tag that was opened last. */
  skip(): void {
    const depth = this.open.length;
    while (this.open.length >= depth && this.next() !== END);
  }
}

const local = (name: string) => name.slice(name.indexOf(":") + 1);

/** Whether a tag that was read up to a ">" ends inside a quoted value. */
function cutShort(tag: string): boolean {
  if (!tag.includes("'")) {
    // a quote right behind "=" opens a value; any other one closes it
    const end = tag.length - (tag.endsWith("/") ? 2 : 1);
    if (tag[end] === '"' ? /[^\s=]/.test(tag[end - 1]) : !tag.includes('"')) return false;
  }
  let quote = "";
  for (const letter of tag) {
    if (quote) quote = letter === quote ? "" : quote;
    else if (letter === '"' || letter === "'") quote = letter;
  }
  return quote !== "";
}
