// Runs a pattern step by step, trying the ways in Python's order, and never for long. Where nothing
// depends on what a group took, a step that failed at one place of the text fails there again: each is
// tried once, so the time grows with the length of the text and never with its square or worse. What
// that cannot help with ends when the steps allowed are used up.
import { isWord, variants } from "./letters.ts";
import type { Place } from "./parse.ts";
import { AGAIN, AT, BACK, DONE, ENTER, IF, JUMP, LOOK, OPEN, type Program, SPLIT, TAKE, WHOLE } from "./program.ts";

export class Endless extends Error {}

const FREE_STEPS = 2_000;  // before the places tried are written down
const MOST_BITS = 2 ** 26;

export class Run {
  private left: number;
  private readonly registers: Int32Array;
  private readonly looked = new Map<number, number>();
  private readonly tried: { bits: Uint32Array | null; from: number };

  private readonly program: Program;
  private readonly text: Int32Array;

  constructor(program: Program, text: Int32Array, most: number) {
    this.program = program;
    this.text = text;
    this.left = most;
    this.registers = new Int32Array(program.registers).fill(-1);
    const size = (program.steps.length / 3) * (text.length + 1);
    this.tried = { bits: null, from: program.remembers || size > MOST_BITS ? -Infinity : most - FREE_STEPS };
  }

  /** Whether the pattern is anywhere in the text, and what it took. */
  search(): { found: boolean; steps: number } {
    const before = this.left, { begins, atStart } = this.program, { text } = this;
    this.left -= text.length >> 4;
    let found = false;
    for (let at = 0; at <= (atStart ? 0 : text.length) && !found; at += 1) {
      if (begins && (at === text.length || !begins(text[at]))) continue;
      if (this.program.remembers) this.registers.fill(-1);
      found = this.from(0, at, true) >= 0;
    }
    return { found, steps: before - this.left };
  }

  /** Where the pattern ends that begins at this step and place, or -1. */
  private from(first: number, start: number, main: boolean): number {
    const { steps, letters, places } = this.program, { text, registers } = this, length = text.length;
    const width = length + 1;
    const stack: number[] = [first, start];
    while (stack.length) {
      let at = stack.pop()!, step = stack.pop()!;
      if (step < 0) {  // what a register held before the way that failed
        registers[-step - 1] = at;
        continue;
      }
      for (;;) {
        if (--this.left < 0) throw new Endless();
        if (main && this.left < this.tried.from) {
          const bits = this.tried.bits ??= new Uint32Array(Math.ceil((steps.length / 3) * width / 32));
          const place = step * width + at, bit = 1 << (place & 31);
          if (bits[place >>> 5] & bit) break;
          bits[place >>> 5] |= bit;
        }
        const what = steps[step * 3], a = steps[step * 3 + 1], b = steps[step * 3 + 2];
        if (what === TAKE) {
          if (at >= length || !letters[a](text[at])) break;
          at += 1;
          step += 1;
        } else if (what === SPLIT) {
          stack.push(b, at);
          step = a;
        } else if (what === JUMP) {
          step = a;
        } else if (what === DONE) {
          return at;
        } else if (what === AT) {
          if (!this.isAt(places[a].what, places[a].ascii, at)) break;
          step += 1;
        } else if (what === ENTER || what === OPEN) {
          stack.push(-a - 1, registers[a]);
          registers[a] = at;
          step += 1;
        } else if (what === AGAIN) {
          if (registers[a] === at) break;
          step += 1;
        } else if (what === LOOK) {
          if (!this.looks(step, at, b)) break;
          step = a;
        } else if (what === WHOLE) {
          const end = this.from(step + 1, at, false);
          if (end < 0) break;
          at = end;
          step = a;
        } else if (what === BACK) {
          const end = this.again(a, b === 1, at);
          if (end < 0) break;
          at = end;
          step += 1;
        } else if (what === IF) {
          step = registers[a * 2 + 1] >= 0 ? step + 1 : b;
        }
      }
    }
    return -1;
  }

  private looks(step: number, at: number, which: number): boolean {
    const { ahead, not, width } = this.program.looks[which];
    const key = step * (this.text.length + 1) + at;
    let end = this.program.remembers ? undefined : this.looked.get(key);
    if (end === undefined) {
      end = ahead ? this.from(step + 1, at, false) : at < width ? -1 : this.from(step + 1, at - width, false);
      if (this.looked.size < 100_000) this.looked.set(key, end);
    }
    return (end >= 0) !== not;
  }

  /** The end of what a group took, found again here; -1 where it is not. */
  private again(group: number, fold: boolean, at: number): number {
    const from = this.registers[group * 2], to = this.registers[group * 2 + 1], { text } = this;
    if (from < 0 || to < 0 || at + to - from > text.length) return -1;
    this.left -= to - from;
    for (let i = from; i < to; i += 1) {
      const other = text[at + i - from];
      if (text[i] !== other && !(fold && variants(text[i]).includes(other))) return -1;
    }
    return at + to - from;
  }

  private isAt(what: Place, ascii: boolean, at: number): boolean {
    const { text } = this, last = text.length;
    switch (what) {
      case "start":
        return at === 0;
      case "line_start":
        return at === 0 || text[at - 1] === 10;
      case "very_end":
        return at === last;
      case "end":
        return at === last || (at === last - 1 && text[at] === 10);
      case "line_end":
        return at === last || text[at] === 10;
      default: {
        if (!last) return false;
        const word = (i: number) => i >= 0 && i < last && (!ascii || text[i] < 128) && isWord(text[i]);
        return (word(at - 1) !== word(at)) === (what === "word");
      }
    }
  }
}
