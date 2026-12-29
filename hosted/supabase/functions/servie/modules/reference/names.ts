// The names of a list's rows, and the keys made from them.
import { refuse } from "../../shared/errors.ts";

const KEY_LENGTH = 20;
const trimHyphens = (text: string) => text.replace(/^-+|-+$/g, "");

/** A key made from the name: lower-case letters, digits and hyphens. `fallback` stands in for a name
 * with none of them, and a number is added to a key already taken. */
export function newKey(name: string, taken: readonly string[], fallback: string): string {
  // deno-lint-ignore no-control-regex
  const plain = name.normalize("NFKD").replace(/[^\x00-\x7f]/g, "").toLowerCase();
  const base = trimHyphens(trimHyphens(plain.replace(/[^a-z0-9]+/g, "-")).slice(0, KEY_LENGTH)) || fallback;
  let key = base;
  for (let n = 2; taken.includes(key); n += 1) {
    key = `${trimHyphens(base.slice(0, KEY_LENGTH - String(n).length - 1))}-${n}`;
  }
  return key;
}

/** As Python's casefold compares: "Straße" and "STRASSE" are one name, a dotless i is no i. */
const folded = (name: string) => name.split("ı").map((part) => part.toLowerCase().toUpperCase().toLowerCase()).join("ı");

export function refuseUsedName(name: string, others: readonly string[]): void {
  const used = others.find((other) => folded(other) === folded(name));
  if (used !== undefined) refuse(409, `The name ${used} is already used`);
}
