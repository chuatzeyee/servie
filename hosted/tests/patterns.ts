// What hosted/tests/test_patterns.py runs: each line of the standard input is a pattern and texts, and the
// answer says for each text whether the pattern is in it, by each engine that can say so.
import { createInterface } from "node:readline";
import { codesOf, native, readText } from "../supabase/functions/servie/modules/ticket_rules/pattern/native.ts";
import { parse, PatternError } from "../supabase/functions/servie/modules/ticket_rules/pattern/parse.ts";
import { Pattern, Purse } from "../supabase/functions/servie/modules/ticket_rules/pattern/pattern.ts";
import { compile } from "../supabase/functions/servie/modules/ticket_rules/pattern/program.ts";
import { Endless, Run } from "../supabase/functions/servie/modules/ticket_rules/pattern/run.ts";

function step(program: NonNullable<ReturnType<typeof compile>>, codes: Int32Array): boolean | null {
  try {
    return new Run(program, codes, 200_000).search().found;
  } catch (problem) {
    if (problem instanceof Endless) return null;
    throw problem;
  }
}

function answer(pattern: string, texts: string[]): unknown {
  try {
    const parsed = parse(pattern), program = compile(parsed);
    const [plain, any] = [native(parsed.root, true), native(parsed.root, false)];
    return texts.map((raw) => {
      const text = readText(raw);
      return {
        plain: plain && text.plain !== null ? plain.test(text.plain) : null,
        any: any ? any.test(text.text) : null,
        steps: program && step(program, codesOf(text)),
      };
    });
  } catch (problem) {
    if (problem instanceof PatternError) return problem.message;
    throw problem;
  }
}

/** How long the slowest answer took, and whether the pattern was stopped. */
function timed(pattern: string, texts: string[]): unknown {
  const made = new Pattern(pattern, false, new Purse());
  const begun = performance.now();
  const found = texts.map((text) => made.isIn(readText(text)));
  return { found, stopped: made.stopped, ms: performance.now() - begun };
}

for await (const line of createInterface({ input: process.stdin })) {
  const [pattern, texts, clock] = JSON.parse(line);
  process.stdout.write(`${JSON.stringify(clock ? timed(pattern, texts) : answer(pattern, texts))}\n`);
}
