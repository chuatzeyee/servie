// deno-lint-ignore no-control-regex
const SPACE = /[\s\x1c-\x1f\x85]/;  // Python's; trim() leaves some of these
const isSpace = (char: string) => char !== "\ufeff" && SPACE.test(char);

/** Python's strip(). A loop, because a pattern that ends in + and $ takes a time that grows with the
 * square of a long run of spaces inside the text. */
export function strip(text: string): string {
  let from = 0, to = text.length;
  while (from < to && isSpace(text[from])) from += 1;
  while (to > from && isSpace(text[to - 1])) to -= 1;
  return text.slice(from, to);
}
