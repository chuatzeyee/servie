// How Python's re compares letters where case does not matter, and what it takes for a digit, a letter
// and a space. JavaScript differs in a few: to Python, "i" is also the dotless and the dotted one.
import values from "../../../contract/tickets.json" with { type: "json" };

const small = (letter: string): string => {
  const odd = (values.letters.odd_capitals as Record<string, string>)[letter];
  if (odd) return odd;
  const lower = letter.toLowerCase();
  return lower.length === letter.length ? lower : letter;
};
const CAPITALS = new Map<string, string[]>();
for (const [capital, letter] of Object.entries(values.letters.odd_capitals)) CAPITALS.set(letter, [...(CAPITALS.get(letter) ?? []), capital]);
const ALIKE = new Map(values.letters.alike.flatMap((group) => [...group].map((letter) => [letter, [...group]] as const)));

const found = new Map<number, number[]>();
/** Every letter that `re.I` takes for this one, itself included. */
export function variants(code: number): number[] {
  let all = found.get(code);
  if (!all) {
    all = lookUp(code);
    if (found.size < 5_000) found.set(code, all);
  }
  return all;
}

function lookUp(code: number): number[] {
  const letter = String.fromCodePoint(code);
  const group = ALIKE.get(small(letter)) ?? [small(letter)];
  const all = group.flatMap((one) => {
    const upper = one.toUpperCase();
    return [one, ...(small(upper) === one ? [upper] : []), ...(CAPITALS.get(one) ?? [])];
  });
  return [...new Set([letter, ...all])].map((one) => one.codePointAt(0)!);
}

const DIGIT = /^\p{Nd}$/u, WORD = /^[\p{L}\p{N}_]$/u;
export const isSpace = (code: number): boolean =>
  (code >= 9 && code <= 13) || (code >= 0x1c && code <= 0x20) || code === 0x85 || code === 0xa0 || code === 0x1680 ||
  (code >= 0x2000 && code <= 0x200a) || code === 0x2028 || code === 0x2029 || code === 0x202f || code === 0x205f || code === 0x3000;
export const isDigit = (code: number): boolean => code < 128 ? code >= 48 && code <= 57 : DIGIT.test(String.fromCodePoint(code));
export const isWord = (code: number): boolean =>
  code < 128 ? (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || code === 95 : WORD.test(String.fromCodePoint(code));

/** str.casefold() */
const FOLDED = values.letters.casefold as Record<string, string>;
// deno-lint-ignore no-control-regex
const PLAIN = /^[\x00-\x7f]*$/;
export const casefold = (text: string): string => {
  const lower = text.toLowerCase();
  return PLAIN.test(lower) ? lower : lower.replace(/[^\x00-\x7f]/gu, (letter) => FOLDED[letter] ?? letter);
};

export type Kind = "d" | "D" | "w" | "W" | "s" | "S";

/** The characters that one place of a pattern takes. */
export interface Letters {
  not: boolean;
  ranges: [number, number][];
  kinds: Kind[];
  /** Case does not matter. */
  fold: boolean;
  /** (?a): only ASCII letters, digits and spaces are any. */
  ascii: boolean;
}

export const oneOf = (code: number, fold: boolean, ascii: boolean): Letters => ({ not: false, ranges: [[code, code]], kinds: [], fold, ascii });

const KINDS: Record<string, (code: number) => boolean> = { d: isDigit, w: isWord, s: isSpace };

export function kindTakes(kind: Kind, code: number, ascii: boolean): boolean {
  const is = (!ascii || code < 128) && KINDS[kind.toLowerCase()](code);
  return kind === kind.toLowerCase() ? is : !is;
}

export function takes(letters: Letters, code: number): boolean {
  const same = !letters.fold ? [code] : letters.ascii ? (code < 128 ? variants(code).filter((v) => v < 128) : [code]) : variants(code);
  const found = letters.ranges.some(([low, high]) => same.some((v) => v >= low && v <= high)) ||
    letters.kinds.some((kind) => kindTakes(kind, code, letters.ascii));
  return found !== letters.not;
}
