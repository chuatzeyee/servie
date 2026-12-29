// The patterns of ticket rules. Administrators write them, and some, such as (a+)+$, take hours on a
// short text, which would end the worker with every request in it: JavaScript cannot stop its own engine.
//
// So each pattern is read here as Python's re reads it, and runs in one of two ways with the same result:
//   - in JavaScript's engine, written out so that each place takes Python's letters, when it comes with
//     Servie, or when its worst case on this text is small;
//   - else step by step in run.ts, which counts its steps and stops.
// One that is stopped matches nothing for the rest of the run, as on the self-hosted server.
import { codesOf, native, type Text, ways } from "./native.ts";
import { type Parsed, parse, PatternError } from "./parse.ts";
import { compile, type Program } from "./program.ts";
import { Endless, Run } from "./run.ts";

/** Steps that one pattern may take on one text, about 0.04 s. */
const TEXT_STEPS = 2_000_000;
/** And all patterns together on all texts of one run, about 0.2 s. */
const RUN_STEPS = 10_000_000;
/** Characters times ways that JavaScript's engine may be given: it passes them in about 10 ms at worst, and the
 * time it takes is counted. So "printer.*jam" runs there on texts of up to 2,000 characters. */
const SAFE = 8_000_000;
/** Below this it is not worth looking at the clock. */
const QUICK = 20_000;
const STEPS_PER_MS = 50_000;

/** What the patterns of one run may still take together. */
export class Purse {
  left = RUN_STEPS;
}

export class Pattern {
  readonly source: string;
  /** It took too long, and is left out from then on. */
  stopped = false;
  private readonly trusted: boolean;
  private readonly purse: Purse;
  private readonly parsed: Parsed;
  private readonly made = new Map<boolean, RegExp | null>();
  private readonly costs = new Map<number, number>();
  private program?: Program | null;

  /** `trusted`: it comes with Servie. Throws PatternError where re.compile would. */
  constructor(source: string, trusted: boolean, purse: Purse) {
    this.source = source;
    this.trusted = trusted;
    this.purse = purse;
    this.parsed = parse(source);
  }

  /** Whether the pattern is anywhere in the text: re.search(source, text, re.I). */
  isIn(text: Text): boolean {
    if (this.stopped) return false;
    const cost = this.trusted ? 0 : this.cost(text.text.length);
    if (cost <= SAFE) {
      const plain = text.plain !== null && this.nativeFor(true);
      const engine = plain || this.nativeFor(false);
      if (engine) {
        const begun = cost > QUICK ? performance.now() : 0;
        const found = engine.test(plain ? text.plain! : text.text);
        if (begun) this.spend((performance.now() - begun) * STEPS_PER_MS);
        return found;
      }
    }
    return this.step(text);
  }

  private nativeFor(plain: boolean): RegExp | null {
    if (!this.made.has(plain)) this.made.set(plain, native(this.parsed.root, plain));
    return this.made.get(plain)!;
  }

  /** For lengths up to the next power of two, so that each is worked out once. */
  private cost(length: number): number {
    const most = 2 ** Math.ceil(Math.log2(Math.max(length, 16)));
    if (!this.costs.has(most)) this.costs.set(most, most * ways(this.parsed.root, most));
    return this.costs.get(most)!;
  }

  private spend(steps: number): void {
    this.purse.left -= steps;
    if (this.purse.left <= 0) this.stopped = true;
  }

  private step(text: Text): boolean {
    if (this.program === undefined) this.program = compile(this.parsed);
    if (!this.program || this.purse.left <= 0) {
      this.stopped = true;
      return false;
    }
    const most = Math.min(TEXT_STEPS, this.purse.left);
    try {
      const { found, steps } = new Run(this.program, codesOf(text), most).search();
      this.spend(steps);
      return found;
    } catch (problem) {
      if (!(problem instanceof Endless)) throw problem;
      this.purse.left -= most;
      this.stopped = true;
      return false;
    }
  }
}

/** Python's word for what is wrong with a pattern, or null. */
export function patternProblem(source: string): string | null {
  try {
    parse(source);
    return null;
  } catch (problem) {
    if (problem instanceof PatternError) return problem.message;
    throw problem;
  }
}

export { readText, type Text } from "./native.ts";
