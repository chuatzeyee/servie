// A pattern as JavaScript's own, much faster engine takes it. The letters of each place are written out,
// so that they are Python's. That engine cannot be stopped, so a pattern that somebody wrote runs there
// only on texts that are short enough for its worst case (ways).
import { isDigit, isSpace, isWord, type Letters, takes, variants } from "./letters.ts";
import { type Node, parse } from "./parse.ts";

/** Stand-ins for what is no ASCII: a letter, a space, and anything else. */
const LETTER = "_", SPACE = "\x1c", OTHER = "\x02";
const STAND_INS = [LETTER, SPACE, OTHER].map((letter) => letter.charCodeAt(0));
// deno-lint-ignore no-control-regex
const BEYOND = /[^\x00-\x7f]/, EVERY = /[^\x00-\x7f]/gu;

export interface Text {
  text: string;
  /** The text in ASCII, letter for letter; null where a digit of another script is in it, or a letter that Python
   * takes for an ASCII one, such as the dotless i. */
  plain: string | null;
  codes?: Int32Array;
}

export function readText(text: string): Text {
  if (!BEYOND.test(text)) return { text, plain: text };
  let foreign = false;
  const plain = text.replace(EVERY, (letter) => {
    const code = letter.codePointAt(0)!;
    if (isDigit(code) || variants(code).some((other) => other < 128)) foreign = true;
    return isSpace(code) ? SPACE : isWord(code) ? LETTER : OTHER;
  });
  return { text, plain: foreign ? null : plain };
}

export const codesOf = (text: Text): Int32Array => text.codes ??= Int32Array.from(text.text, (letter) => letter.codePointAt(0)!);

// ---------- what a pattern may cost ----------

/** In how many ways a pattern can go on from one place of a text of `length` characters, at most. */
export function ways(node: Node, length: number): number {
  switch (node.k) {
    case "seq":
      return node.items.reduce((n, item) => n * ways(item, length), 1);
    case "alt":
      return node.options.reduce((n, option) => n + ways(option, length), 0);
    case "group":
      return ways(node.of, length);
    case "repeat": {
      const each = ways(node.of, length), most = Math.min(node.max, Math.max(length, node.min));
      if (each === 1) return most - node.min + 1;
      let all = 0;
      for (let n = node.min; n <= most && all < 1e12; n += 1) all += each ** n;
      return all;
    }
    case "set":
    case "at":
      return 1;
    default:
      return Infinity;  // not worked out: only the patterns that come with Servie run here with one
  }
}

// ---------- writing it ----------

class Unwritable extends Error {}

const point = (code: number) => `\\u{${code.toString(16)}}`;
const short = (code: number) => `\\x${code.toString(16).padStart(2, "0")}`;

function plainLetters(letters: Letters): string {
  // a place that tells the stand-ins from what they stand for has to see the text itself
  const beyond = letters.ranges.some(([low, high]) => high > 127 || STAND_INS.some((code) => low <= code && high >= code));
  if (beyond || (letters.ascii && letters.kinds.length)) throw new Unwritable();
  return asciiLetters(letters);
}

/** The same few letters stand in most patterns, and a new worker reads them all. */
const kept = new Map<string, string>();
function asciiLetters(letters: Letters): string {
  const key = JSON.stringify(letters);
  let written = kept.get(key);
  if (written === undefined) {
    written = classOf(letters);
    if (kept.size < 2_000) kept.set(key, written);
  }
  return written;
}

function classOf(letters: Letters): string {
  const found: string[] = [];
  for (let code = 0; code < 128; code += 1) {
    if (!takes(letters, code)) continue;
    const from = code;
    while (code < 127 && takes(letters, code + 1)) code += 1;
    found.push(from === code ? short(from) : `${short(from)}-${short(code)}`);
  }
  return found.join("") === "\\x00-\\x7f" ? "[^]" : `[${found.join("")}]`;
}

const KINDS = { d: "\\p{Nd}", D: "\\P{Nd}", w: "\\p{L}\\p{N}_", s: "\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000" };
const WIDEST = 600;  // of a range whose letters are written out with their capitals

function anyLetters(letters: Letters): string {
  if (letters.ascii) throw new Unwritable();
  // "no word character" and "no space" are no part of a class beside others: they stand before it or for it
  const others = letters.kinds.filter((kind) => kind === "W" || kind === "S").map((kind) => KINDS[kind === "W" ? "w" : "s"]);
  const parts = letters.kinds.flatMap((kind) => kind === "W" || kind === "S" ? [] : KINDS[kind]);
  for (const [low, high] of letters.ranges) {
    parts.push(low === high ? point(low) : `${point(low)}-${point(high)}`);
    if (!letters.fold) continue;
    if (high - low > WIDEST) throw new Unwritable();
    const capitals = new Set<number>();
    for (let code = low; code <= high; code += 1) for (const other of variants(code)) if (other < low || other > high) capitals.add(other);
    parts.push(...[...capitals].map(point));
  }
  const one = `[${letters.not ? "^" : ""}${parts.join("")}]`;
  if (!others.length) return one;
  return letters.not ? `(?:${others.map((kind) => `(?=[${kind}])`).join("")}${one})` : `(?:${others.map((kind) => `[^${kind}]`).join("|")}|${one})`;
}

interface Style {
  letters: (l: Letters) => string;
  word: string;
  /** Whether a group is one of the result too. */
  groups: boolean;
}

function written(node: Node, style: Style): string {
  const inner = (one: Node) => written(one, style);
  switch (node.k) {
    case "set":
      return style.letters(node.letters);
    case "seq":
      return node.items.map(inner).join("");
    case "alt":
      return `(?:${node.options.map(inner).join("|")})`;
    case "group":
      return `(${style.groups ? "" : "?:"}${inner(node.of)})`;
    case "look":
      return `(?${node.ahead ? "" : "<"}${node.not ? "!" : "="}${inner(node.of)})`;
    case "repeat":
      return `(?:${inner(node.of)}){${node.min},${node.max === Infinity ? "" : node.max}}${node.lazy ? "?" : ""}`;
    case "at":
      if (node.ascii) throw new Unwritable();
      if (node.what === "word") return style.word;
      if (node.what === "start") return "^";
      if (node.what === "very_end") return "$";
      if (node.what === "end") return "(?=\\n?$)";
      throw new Unwritable();
    default:
      throw new Unwritable();
  }
}

const WORD = `[${KINDS.w}]`;
const EDGE = `(?:(?<=${WORD})(?!${WORD})|(?<!${WORD})(?=${WORD}))`;

/** The pattern for texts in ASCII, or for any text; null where only the engine of run.ts will do. */
export function native(root: Node, plain: boolean): RegExp | null {
  try {
    const style = plain ? { letters: plainLetters, word: "\\b", groups: false } : { letters: anyLetters, word: EDGE, groups: false };
    return new RegExp(written(root, style), plain ? "" : "u");
  } catch (problem) {
    // also what JavaScript finds too large
    if (problem instanceof Unwritable || problem instanceof SyntaxError) return null;
    throw problem;
  }
}

/** A pattern that comes with Servie, for all its matches with their groups: one for texts in ASCII, which is
 * much faster, and one for the others. */
export function everywhere(pattern: string, flags = ""): (text: string) => RegExp {
  const { root } = parse(pattern, flags);
  const plain = new RegExp(written(root, { letters: asciiLetters, word: "\\b", groups: true }), "g");
  const any = new RegExp(written(root, { letters: anyLetters, word: EDGE, groups: true }), "gu");
  return (text) => {
    const right = BEYOND.test(text) ? any : plain;
    right.lastIndex = 0;
    return right;
  };
}
