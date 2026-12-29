// A pattern as a list of steps, for the engine in run.ts.
import { type Letters, takes } from "./letters.ts";
import type { Node, Parsed, Place } from "./parse.ts";

export const TAKE = 0, SPLIT = 1, JUMP = 2, DONE = 3, AT = 4, LOOK = 5, WHOLE = 6, OPEN = 7, BACK = 8, IF = 9, ENTER = 10, AGAIN = 11;

export interface Program {
  /** For each step what it is and its two figures: where to go, or which letters, place or group. */
  steps: Int32Array;
  letters: ((code: number) => boolean)[];
  places: { what: Place; ascii: boolean }[];
  looks: { ahead: boolean; not: boolean; width: number }[];
  /** Registers: the ends of the groups, then where each round of a repeat began. */
  registers: number;
  groups: number;
  /** Whether what follows depends on what a group took: then a place reached twice may differ. */
  remembers: boolean;
  /** Whether the pattern can begin with this letter; null where it need not take one. */
  begins: ((code: number) => boolean) | null;
  /** It can only begin where the text does. */
  atStart: boolean;
}

/** Counted repeats are written out, so (a{900}){900} would be long: such a pattern is not run. */
const LONGEST = 6_000;

export function compile({ root, groups }: Parsed): Program | null {
  const steps: number[] = [], letters: Program["letters"] = [], places: Program["places"] = [], looks: Program["looks"] = [];
  let registers = (groups + 1) * 2, remembers = false, short = true;
  const known = new Map<string, number>();

  const put = (what: number, a = 0, b = 0): number => {
    if (steps.length > LONGEST * 3) short = false;
    else steps.push(what, a, b);
    return steps.length / 3 - 1;
  };
  const here = () => steps.length / 3;
  const set = (step: number, a: number, b: number) => {
    steps[step * 3 + 1] = a;
    steps[step * 3 + 2] = b;
  };
  const lettersOf = (one: Letters): number => {
    const key = JSON.stringify(one);
    if (!known.has(key)) known.set(key, letters.push(quick(one)) - 1);
    return known.get(key)!;
  };

  function repeat(node: Node & { k: "repeat" }): void {
    for (let n = 0; n < node.min && short; n += 1) write(node.of);
    const split = (step: number, on: number, out: number) => node.lazy ? set(step, out, on) : set(step, on, out);
    if (node.max === Infinity) {
      const register = registers++, first = put(SPLIT);
      put(ENTER, register);
      write(node.of);
      put(AGAIN, register);  // a round that took nothing ends here
      put(JUMP, first);
      split(first, first + 1, here());
      return;
    }
    const splits: number[] = [];
    for (let n = node.min; n < node.max && short; n += 1) {
      splits.push(put(SPLIT));
      write(node.of);
    }
    for (const step of splits) split(step, step + 1, here());
  }

  function write(node: Node): void {
    if (!short) return;
    switch (node.k) {
      case "set":
        put(TAKE, lettersOf(node.letters));
        break;
      case "seq":
        node.items.forEach(write);
        break;
      case "alt": {
        const ends: number[] = [];
        node.options.forEach((option, i) => {
          if (i === node.options.length - 1) return write(option);
          const split = put(SPLIT);
          write(option);
          ends.push(put(JUMP));
          set(split, split + 1, here());
        });
        for (const step of ends) set(step, here(), 0);
        break;
      }
      case "repeat":
        repeat(node);
        break;
      case "group":
        put(OPEN, node.n * 2);
        write(node.of);
        put(OPEN, node.n * 2 + 1);
        break;
      case "atomic":
      case "look": {
        const look = node.k === "look" ? looks.push(node) - 1 : 0;
        const step = put(node.k === "look" ? LOOK : WHOLE);
        write(node.of);
        put(DONE);
        set(step, here(), look);
        break;
      }
      case "at":
        put(AT, places.push(node) - 1);
        break;
      case "back":
        remembers = true;
        put(BACK, node.n, node.fold ? 1 : 0);
        break;
      case "if": {
        remembers = true;
        const step = put(IF);
        write(node.yes);
        const end = put(JUMP);
        set(step, node.n, here());
        write(node.no);
        set(end, here(), 0);
      }
    }
  }
  write(root);
  put(DONE);
  if (!short) return null;
  const atStart = steps[0] === AT && places[steps[1]].what === "start";
  return { steps: Int32Array.from(steps), letters, places, looks, registers, groups, remembers, atStart, begins: firstLetters(steps, letters) };
}

function firstLetters(steps: readonly number[], letters: Program["letters"]): Program["begins"] {
  const seen = new Set<number>(), found = new Set<number>(), next = [0];
  while (next.length) {
    const step = next.pop()!;
    if (seen.has(step)) continue;
    seen.add(step);
    const [what, a, b] = steps.slice(step * 3, step * 3 + 3);
    if (what === TAKE) found.add(a);
    else if (what === SPLIT) next.push(a, b);
    else if (what === JUMP) next.push(a);
    else if (what === AT || what === OPEN || what === ENTER || what === AGAIN) next.push(step + 1);
    else return null;
  }
  const tests = [...found].map((one) => letters[one]);
  const ascii = Uint8Array.from({ length: 128 }, (_, code) => tests.some((test) => test(code)) ? 1 : 0);
  return (code) => code < 128 ? ascii[code] === 1 : tests.some((test) => test(code));
}

/** The same test with the answers for ASCII ready, and each other one kept. */
function quick(letters: Letters): (code: number) => boolean {
  const ascii = Uint8Array.from({ length: 128 }, (_, code) => takes(letters, code) ? 1 : 0);
  const others = new Map<number, boolean>();
  return (code) => {
    if (code < 128) return ascii[code] === 1;
    let found = others.get(code);
    if (found === undefined) {
      found = takes(letters, code);
      if (others.size < 5_000) others.set(code, found);
    }
    return found;
  };
}
