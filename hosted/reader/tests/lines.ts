// What hosted/tests/test_reader.py runs: the lines of each file asked for on the standard input, one
// answer a line. A cell comes as its kind and its text, as Python would write it.
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { type Cell, cellText } from "../../supabase/functions/servie/modules/ticket_import/cells.ts";
import { type Kind, read } from "../read.ts";
import { type Limits, LIMITS, Refused } from "../limits.ts";

const shown = (cell: Cell) => cell === null ? null : [typeof cell === "object" ? Object.keys(cell)[0] : typeof cell, cellText(cell)];

function lines(path: string, kind: Kind, limits: Partial<Limits>): unknown[] {
  const found: unknown[] = [];
  try {
    for (const line of read(new Uint8Array(readFileSync(path)), kind, { ...LIMITS, ...limits })) {
      found.push([line.kind, line.cells.map(shown), ...("others" in line ? [line.others] : [])]);
    }
  } catch (problem) {
    if (!(problem instanceof Refused)) throw problem;
    found.push(["E", problem.message]);
  }
  return found;
}

for await (const line of createInterface({ input: process.stdin })) {
  const [path, kind, limits] = JSON.parse(line);
  process.stdout.write(`${JSON.stringify(lines(path, kind, limits))}\n`);
}
