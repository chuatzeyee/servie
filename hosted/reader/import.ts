// Sends a ticket export from the browser: looks into the file, asks the function for the match, and sends
// the rows in parts. The worker (worker.ts) runs this; it needs nothing of the page.
import { type Cell, cellText, strip } from "../supabase/functions/servie/modules/ticket_import/cells.ts";
import type { Asked, StartIn } from "../supabase/functions/servie/modules/ticket_import/wire.ts";
import { type Limits, LIMITS, Refused, TOO_LARGE } from "./limits.ts";
import { countDates, describeAsSent, describeMatched, sampleOf, type Table, tablesOf } from "./profile.ts";
import type { Kind } from "./read.ts";

/** Calls the function: a path under /api and the body to send. Resolves with the answer's status and JSON (null
 * where it is none), and rejects when there was no answer. */
export type Call = (path: string, body: unknown) => Promise<Answer>;
export interface Answer {
  status: number;
  // deno-lint-ignore no-explicit-any
  body: any;
}
export interface Chosen {
  name: string;
  bytes: Uint8Array;
}
/** The match that the person confirmed, as POST /api/tickets/upload takes it: `mapping` is JSON. */
export interface Confirmed {
  system?: string;
  mapping?: string;
  date_order?: string;
  dataset?: string;
}
export interface Options {
  limits?: Limits;
  /** The rows sent so far, of all. */
  progress?: (sent: number, all: number) => void;
  /** How long to wait before each further try of a call that got no answer. */
  waits?: readonly number[];
}

const IMPORT = "/api/tickets/import";
const PART_CHARACTERS = 400_000;
const WAITS = [500, 2_000, 5_000, 15_000];
/** Whether the gateway answered for a worker that ended or did not start: the function says what is wrong. */
const noAnswer = ({ status, body }: Answer) => status >= 500 && typeof body?.detail !== "string";

/** The function refused; the page shows it as it shows any other refusal. */
export class Declined extends Error {
  readonly answer: Answer;
  constructor(answer: Answer) {
    super(`refused with ${answer.status}`);
    this.answer = answer;
  }
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Each call may be sent again: the function takes one that it has had before for the same. */
async function ask(call: Call, path: string, body: unknown, waits: readonly number[]): Promise<Answer> {
  for (let attempt = 0;; attempt += 1) {
    const answer = await call(path, body).catch((problem: unknown) => {
      if (attempt >= waits.length) throw problem;
      return null;
    });
    if (answer && (!noAnswer(answer) || attempt >= waits.length)) {
      if (answer.status >= 300) throw new Declined(answer);
      return answer;
    }
    await pause(waits[attempt]);
  }
}

const ending = (name: string) => /\.([^./\\]*)$/.exec(name)?.[1].toLowerCase() ?? "";

function tableOf(file: Chosen, limits: Limits): Table {
  const kind = ending(file.name);
  if (file.bytes.length > limits.file) throw new Refused(TOO_LARGE, 413);
  if (kind !== "xlsx" && kind !== "csv") throw new Refused("Please upload an .xlsx or .csv export");
  return tablesOf(file.bytes, kind as Kind, limits)[0];
}

/** What a file holds and the match proposed for it, as POST /api/tickets/import/inspect answers. */
export async function inspectFile(call: Call, file: Chosen, system: string, { limits = LIMITS, waits = WAITS }: Options = {}): Promise<Answer> {
  const table = tableOf(file, limits), counts = countDates(table);
  const headers = table.headers.map(cellText);
  const columns = headers.map((name, i) => ({ name, dates: counts[i] }));
  const answer = await ask(call, `${IMPORT}/match`, { system, columns }, waits);
  const { matches, ...said } = answer.body.data;
  const data = {
    headers, matches, sample: sampleOf(table), rows: table.rows.length,
    dates: Object.fromEntries(columns.flatMap(({ name, dates }) => dates ? [[name, dates]] : [])), ...said, other_sheets: table.others,
  };
  return { status: answer.status, body: { ...answer.body, data } };
}

function numberColumn(table: Table, mapping: string | undefined): number {
  try {
    return table.headers.findIndex((header) => header === JSON.parse(mapping ?? "").number);
  } catch {
    return -1;  // the function says what is wrong with it
  }
}

/** Rows of one sheet in parts of so many, or fewer when they hold much text. */
function* partsOf(rows: readonly Cell[][], columns: readonly number[], most: number): Generator<Cell[][]> {
  let part: Cell[][] = [], size = 0;
  for (const row of rows) {
    const cells = columns.map((i) => row[i] ?? null);
    const length = cells.reduce((sum: number, cell) => sum + cellText(cell).length, 0);
    if (part.length && (part.length >= most || size + length > PART_CHARACTERS)) {
      yield part;
      [part, size] = [[], 0];
    }
    part.push(cells);
    size += length;
  }
  if (part.length) yield part;
}

/** Imports a file. The answer is that of POST /api/tickets/upload; nothing is kept unless it comes. */
export async function importFile(call: Call, file: Chosen, sent: Confirmed = {}, options: Options = {}): Promise<Answer> {
  const { limits = LIMITS, waits = WAITS, progress = () => {} } = options;
  const matched = [sent.system, sent.mapping, sent.date_order, sent.dataset].some((value) => value !== undefined);
  if (!matched && ending(file.name) !== "xlsx") throw new Refused("Please upload an .xlsx export");
  const tables = matched ? [tableOf(file, limits)] : tablesOf(file.bytes, "raw", limits);
  const described = matched ? describeMatched(tables[0], numberColumn(tables[0], sent.mapping)) : describeAsSent(tables);
  const start: StartIn = {
    id: crypto.randomUUID(), filename: file.name, system: sent.system ?? null, mapping: sent.mapping ?? null,
    date_order: sent.date_order ?? null, dataset: sent.dataset ?? null, ...described,
  };
  const asked: Asked = (await ask(call, `${IMPORT}/start`, start, waits)).body.data;
  const all = asked.sheets.reduce((n, { sheet }) => n + tables[sheet].rows.length, 0);
  const names = new Set<string>();
  for (const { sheet, people } of asked.sheets) {
    for (const row of tables[sheet].rows) for (const i of people) if (!isEmpty(row[i])) names.add(strip(cellText(row[i])));
  }
  let part = 0, done = 0;
  for (const { sheet, columns } of asked.sheets) {
    for (const rows of partsOf(tables[sheet].rows, columns, asked.part_rows)) {
      await ask(call, `${IMPORT}/${asked.id}/parts/${part}`, { sheet, rows, names: [...names] }, waits);
      part += 1;
      done += rows.length;
      progress(done, all);
    }
  }
  return await ask(call, `${IMPORT}/${asked.id}/finish`, undefined, waits);
}

const isEmpty = (cell: Cell | undefined): boolean => strip(cellText(cell)) === "";
