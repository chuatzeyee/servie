// Reads a pattern as Python's re does (the one of 3.12, which the self-hosted server runs), with its
// words for what is wrong. JavaScript's own syntax would take other patterns, and read some of these
// differently.
import { type Kind, type Letters, oneOf } from "./letters.ts";

export type Place = "start" | "line_start" | "end" | "line_end" | "very_end" | "word" | "no_word";
export type Node =
  | { k: "set"; letters: Letters }
  | { k: "seq"; items: Node[] }
  | { k: "alt"; options: Node[] }
  | { k: "repeat"; min: number; max: number; lazy: boolean; of: Node }
  | { k: "group"; n: number; of: Node }
  | { k: "atomic"; of: Node }
  | { k: "look"; ahead: boolean; not: boolean; width: number; of: Node }
  | { k: "at"; what: Place; ascii: boolean }
  | { k: "back"; n: number; fold: boolean }
  | { k: "if"; n: number; yes: Node; no: Node };

export interface Parsed {
  root: Node;
  groups: number;
}

/** Python's re.error */
export class PatternError extends Error {}

interface Flags {
  i: boolean;
  m: boolean;
  s: boolean;
  x: boolean;
  a: boolean;
}

const MOST_REPEATS = 4_294_967_295;
const ESCAPES: Record<string, number> = { a: 7, b: 8, f: 12, n: 10, r: 13, t: 9, v: 11, "\\": 92 };
const PLACES: Record<string, Place> = { A: "start", Z: "very_end", b: "word", B: "no_word" };
const DEEPEST = 100;

export function parse(pattern: string, flags = "i"): Parsed {
  return new Reader(pattern).read(flags);
}

class Reader {
  private at = 0;
  private groups = 0;
  private readonly names = new Map<string, number>();
  private readonly open = new Set<number>();
  private readonly widths = new Map<number, [number, number]>();
  private readonly text: string[];
  private depth = 0;
  /** Groups that a condition asks for, which may only come later. */
  private readonly asked: { n: number; at: number }[] = [];

  constructor(pattern: string) {
    this.text = [...pattern];
  }

  read(given: string): Parsed {
    const flags = { i: false, m: false, s: false, x: false, a: false };
    for (const flag of given) flags[flag as keyof Flags] = true;
    const global = /^\(\?([aiLmsux]+)\)/.exec(this.text.join(""));
    // global flags hold for all of it, and re wants them first
    for (const flag of global?.[1] ?? "") this.setFlag(flags, flag, 2);
    this.at = global?.[0].length ?? 0;
    const root = this.alternatives(flags);
    if (this.at < this.text.length) this.wrong("unbalanced parenthesis", this.at);
    const missing = this.asked.find(({ n }) => n > this.groups);
    if (missing) this.wrong(`invalid group reference ${missing.n}`, missing.at);
    return { root, groups: this.groups };
  }

  private wrong(words: string, at: number): never {
    const before = this.text.slice(0, at);
    const line = before.filter((letter) => letter === "\n").length + 1;
    const where = this.text.includes("\n") ? ` (line ${line}, column ${at - before.lastIndexOf("\n")})` : "";
    throw new PatternError(`${words} at position ${at}${where}`);
  }

  private take(what: string): boolean {
    if (this.text[this.at] !== what) return false;
    this.at += 1;
    return true;
  }

  private setFlag(flags: Flags, flag: string, at: number): void {
    if (flag === "L") this.wrong("bad inline flags: cannot use 'L' flag with a str pattern", at);
    if (flag === "u") flags.a = false;
    else flags[flag as keyof Flags] = true;
  }

  private alternatives(flags: Flags): Node {
    this.depth += 1;
    if (this.depth > DEEPEST) this.wrong("too many groups inside one another", this.at);
    const options = [this.sequence(flags)];
    while (this.take("|")) options.push(this.sequence(flags));
    this.depth -= 1;
    return options.length === 1 ? options[0] : { k: "alt", options };
  }

  private sequence(flags: Flags): Node {
    const items: Node[] = [];
    for (;;) {
      const letter = this.text[this.at], from = this.at;
      if (letter === undefined || letter === "|" || letter === ")") return items.length === 1 ? items[0] : { k: "seq", items };
      if (flags.x) {
        if (/[ \t\n\r\v\f]/.test(letter)) {
          this.at += 1;
          continue;
        }
        if (letter === "#") {
          while (this.at < this.text.length && !this.take("\n")) this.at += 1;
          continue;
        }
      }
      this.at += 1;
      if ("*+?{".includes(letter)) {
        const count = this.count(letter, from);
        if (!count) {
          items.push({ k: "set", letters: oneOf(123, flags.i, flags.a) });
          continue;
        }
        const item = items.pop();
        if (!item || item.k === "at") this.wrong("nothing to repeat", from);
        if (item.k === "repeat" || (item.k === "atomic" && item.of.k === "repeat" && this.text[from - 1] === "+")) this.wrong("multiple repeat", from);
        const lazy = this.take("?"), whole = !lazy && this.take("+");
        const repeat: Node = { k: "repeat", ...count, lazy, of: item };
        items.push(whole ? { k: "atomic", of: repeat } : repeat);
      } else {
        const item = this.item(letter, from, flags);
        if (item) items.push(item);
      }
    }
  }

  /** How often: null for a "{" that is only a character. */
  private count(letter: string, from: number): { min: number; max: number } | null {
    if (letter !== "{") return { min: letter === "+" ? 1 : 0, max: letter === "?" ? 1 : Infinity };
    const said = /^\{(\d*)(?:(,)(\d*))?\}/.exec(this.text.slice(from, from + 40).join(""));
    if (!said || said[0] === "{}") return null;
    this.at = from + said[0].length;
    const min = Number(said[1] || 0), max = !said[2] ? min : said[3] ? Number(said[3]) : Infinity;
    if (min >= MOST_REPEATS || (max !== Infinity && max >= MOST_REPEATS)) throw new PatternError("the repetition number is too large");
    if (max < min) this.wrong("min repeat greater than max repeat", from + 1);
    return { min, max };
  }

  private item(letter: string, from: number, flags: Flags): Node | null {
    switch (letter) {
      case ".":
        return { k: "set", letters: { not: true, ranges: flags.s ? [] : [[10, 10]], kinds: [], fold: false, ascii: false } };
      case "^":
        return { k: "at", what: flags.m ? "line_start" : "start", ascii: false };
      case "$":
        return { k: "at", what: flags.m ? "line_end" : "end", ascii: false };
      case "[":
        return { k: "set", letters: this.oneOfMany(from, flags) };
      case "(":
        return this.group(from, flags);
      case "\\":
        return this.escaped(from, flags);
      default:
        return { k: "set", letters: oneOf(letter.codePointAt(0)!, flags.i, flags.a) };
    }
  }

  // ---------- escapes ----------

  private escaped(from: number, flags: Flags): Node {
    const letter = this.text[this.at];
    if (letter === undefined) this.wrong("bad escape (end of pattern)", from);
    if (letter in PLACES) {
      this.at += 1;
      return { k: "at", what: PLACES[letter], ascii: flags.a };
    }
    if ("dDwWsS".includes(letter)) {
      this.at += 1;
      return { k: "set", letters: { not: false, ranges: [], kinds: [letter as Kind], fold: false, ascii: flags.a } };
    }
    if (/[1-9]/.test(letter)) {
      const digits = this.text.slice(this.at, this.at + 3).join("");
      if (!/^[0-3][0-7]{2}$/.test(digits)) {
        if (/^[4-7][0-7]{2}$/.test(digits)) this.wrong(`octal escape value \\${digits} outside of range 0-0o377`, from);
        const said = /^\d{1,2}/.exec(digits)![0];
        this.at += said.length;
        if (this.open.has(Number(said))) this.wrong("cannot refer to an open group", from);
        return this.reference(Number(said), from + 1, flags);
      }
    }
    return { k: "set", letters: oneOf(this.character(from), flags.i, flags.a) };
  }

  private reference(n: number, from: number, flags: Flags): Node {
    if (n > this.groups) this.wrong(`invalid group reference ${n}`, from);
    if (this.open.has(n)) this.wrong("cannot refer to an open group", from);
    return { k: "back", n, fold: flags.i };
  }

  /** The code of the character that an escape stands for, in a class or outside. */
  private character(from: number): number {
    const letter = this.text[this.at];
    if (letter === undefined) this.wrong("bad escape (end of pattern)", from);
    this.at += 1;
    if (letter === "x" || letter === "u" || letter === "U") {
      const size = { x: 2, u: 4, U: 8 }[letter];
      const digits = /^[0-9a-fA-F]*/.exec(this.text.slice(this.at, this.at + size).join(""))![0];
      this.at += digits.length;
      if (digits.length !== size) this.wrong(`incomplete escape \\${letter}${digits}`, from);
      const code = parseInt(digits, 16);
      if (code > 0x10ffff) this.wrong(`bad escape \\${letter}${digits}`, from);
      return code;
    }
    if (letter === "N") this.wrong("undefined character name", from);
    if (/[0-7]/.test(letter)) {
      const digits = letter + /^[0-7]{0,2}/.exec(this.text.slice(this.at, this.at + 2).join(""))![0];
      this.at += digits.length - 1;
      const code = parseInt(digits, 8);
      if (code > 0o377) this.wrong(`octal escape value \\${digits} outside of range 0-0o377`, from);
      return code;
    }
    if (letter in ESCAPES) return ESCAPES[letter];
    if (/[A-Za-z0-9]/.test(letter)) this.wrong(`bad escape \\${letter}`, from);
    return letter.codePointAt(0)!;
  }

  // ---------- classes ----------

  private oneOfMany(from: number, flags: Flags): Letters {
    const letters: Letters = { not: this.take("^"), ranges: [], kinds: [], fold: flags.i, ascii: flags.a };
    for (let first = true;; first = false) {
      const start = this.at;
      if (this.at >= this.text.length) this.wrong("unterminated character set", from);
      if (!first && this.take("]")) return letters;
      const low = this.member(flags);
      if (this.text[this.at] !== "-" || this.text[this.at + 1] === "]") {
        if (typeof low === "string") letters.kinds.push(low);
        else letters.ranges.push([low, low]);
        continue;
      }
      this.at += 1;
      if (this.at >= this.text.length) this.wrong("unterminated character set", from);
      const high = this.member(flags);
      if (typeof low === "string" || typeof high === "string" || high < low) {
        this.wrong(`bad character range ${this.text.slice(start, this.at).join("")}`, start);
      }
      letters.ranges.push([low, high]);
    }
  }

  private member(_flags: Flags): number | Kind {
    const from = this.at, letter = this.text[this.at];
    this.at += 1;
    if (letter !== "\\") return letter.codePointAt(0)!;
    const next = this.text[this.at];
    if (next !== undefined && "dDwWsS".includes(next)) {
      this.at += 1;
      return next as Kind;
    }
    return this.character(from);
  }

  // ---------- groups ----------

  private closed(from: number): void {
    if (!this.take(")")) this.wrong("missing ), unterminated subpattern", from);
  }

  private capture(from: number, flags: Flags, name?: string): Node {
    const n = this.groups += 1;
    if (name !== undefined) this.names.set(name, n);
    this.open.add(n);
    const of = this.alternatives(flags);
    this.closed(from);
    this.open.delete(n);
    this.widths.set(n, this.width(of));
    return { k: "group", n, of };
  }

  private name(end: string): string {
    const from = this.at;
    while (this.at < this.text.length && this.text[this.at] !== end) this.at += 1;
    const name = this.text.slice(from, this.at).join("");
    if (!name) this.wrong("missing group name", from);
    if (!this.take(end)) this.wrong(`missing ${end}, unterminated name`, from);
    return name;
  }

  private named(name: string, from: number): number {
    if (/^\d+$/.test(name)) {
      if (!Number(name)) this.wrong("bad group number", from);
      this.asked.push({ n: Number(name), at: from });
      return Number(name);
    }
    if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name)) this.wrong(`bad character in group name '${name}'`, from);
    return this.names.get(name) ?? this.wrong(`unknown group name '${name}'`, from);
  }

  private group(from: number, flags: Flags): Node | null {
    if (!this.take("?")) return this.capture(from, flags);
    const kind = this.text[this.at];
    if (kind === undefined) this.wrong("unexpected end of pattern", this.at);
    this.at += 1;
    if (kind === "P") return this.python(from, flags);
    if (kind === ":") return this.inside(from, flags);
    if (kind === ">") return { k: "atomic", of: this.inside(from, flags) };
    if (kind === "#") {
      while (this.at < this.text.length && this.text[this.at] !== ")") this.at += 1;
      if (!this.take(")")) this.wrong("missing ), unterminated comment", from);
      return null;
    }
    if (kind === "(") return this.condition(from, flags);
    if (kind === "=" || kind === "!") return { k: "look", ahead: true, not: kind === "!", width: 0, of: this.inside(from, flags) };
    if (kind === "<") {
      const not = this.text[this.at];
      if (not === undefined) this.wrong("unexpected end of pattern", this.at);
      if (not !== "=" && not !== "!") this.wrong(`unknown extension ?<${not}`, from + 1);
      this.at += 1;
      const of = this.inside(from, flags), [least, most] = this.width(of);
      if (least !== most) throw new PatternError("look-behind requires fixed-width pattern");
      return { k: "look", ahead: false, not: not === "!", width: least, of };
    }
    this.at -= 1;
    return this.withFlags(from, flags);
  }

  private inside(from: number, flags: Flags): Node {
    const of = this.alternatives(flags);
    this.closed(from);
    return { k: "seq", items: [of] };  // of its own: (?:a*)* and (?:^)* may be repeated, a** may not
  }

  private python(from: number, flags: Flags): Node {
    const at = this.at + 1;
    if (this.take("<")) {
      const name = this.name(">");
      if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name)) this.wrong(`bad character in group name '${name}'`, at);
      if (this.names.has(name)) {
        this.wrong(`redefinition of group name '${name}' as group ${this.groups + 1}; was group ${this.names.get(name)}`, at);
      }
      return this.capture(from, flags, name);
    }
    if (this.take("=")) return this.reference(this.named(this.name(")"), at), at, flags);
    if (this.at >= this.text.length) this.wrong("unexpected end of pattern", this.at);
    return this.wrong(`unknown extension ?P${this.text[this.at]}`, from + 1);
  }

  private condition(from: number, flags: Flags): Node {
    const at = this.at, n = this.named(this.name(")"), at);
    const yes = this.sequence(flags), no = this.take("|") ? this.sequence(flags) : { k: "seq" as const, items: [] };
    if (this.text[this.at] === "|") this.wrong("conditional backref with more than two branches", this.at);
    this.closed(from);
    return { k: "if", n, yes, no };
  }

  private withFlags(from: number, flags: Flags): Node | null {
    const said = /^([a-zA-Z]*)(?:-([a-zA-Z]*))?([:)]?)/.exec(this.text.slice(this.at).join(""))!;
    const [, on, off, end] = said;
    const unknown = [...on, ...(off ?? "")].findIndex((flag) => !"aiLmsux".includes(flag));
    if (!said[0] || (unknown === 0 && !"-:)".includes(this.text[this.at]))) this.wrong(`unknown extension ?${this.text[this.at]}`, from + 1);
    if (unknown > 0) this.wrong("unknown flag", this.at + unknown);
    if (!end || (off !== undefined && (!off || end === ")"))) this.wrong(off === undefined ? "missing -, : or )" : off ? "missing :" : "missing flag", this.at + said[0].length - end.length);
    if (end === ")") this.wrong("global flags not at the start of the expression", from);
    if (/[aLu]/.test(off ?? "")) this.wrong("bad inline flags: cannot turn off flags 'a', 'u' and 'L'", this.at + on.length + 2);
    const inner = { ...flags };
    for (const flag of on) this.setFlag(inner, flag, this.at);
    for (const flag of off ?? "") inner[flag as keyof Flags] = false;
    this.at += said[0].length;
    return this.inside(from, inner);
  }

  /** The least and the most characters that a part can take. */
  private width(node: Node): [number, number] {
    switch (node.k) {
      case "set":
        return [1, 1];
      case "seq":
        return node.items.map((item) => this.width(item)).reduce((a, b) => [a[0] + b[0], a[1] + b[1]], [0, 0]);
      case "alt":
        return node.options.map((option) => this.width(option)).reduce((a, b) => [Math.min(a[0], b[0]), Math.max(a[1], b[1])]);
      case "repeat": {
        const [least, most] = this.width(node.of);
        return [least * node.min, most && most * node.max];
      }
      case "group":
      case "atomic":
        return this.width(node.of);
      case "back":
        return this.widths.get(node.n) ?? [0, Infinity];
      case "if": {
        const [a, b] = [this.width(node.yes), this.width(node.no)];
        return [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
      }
      default:
        return [0, 0];
    }
  }
}
