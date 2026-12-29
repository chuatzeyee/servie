// Satisfaction survey answers, which arrive as an export of their own (backend/app/ticket_surveys.py).
import { type Cell, cellText, cut, strip, words } from "./cells.ts";
import { parseStamp } from "./dates.ts";

type Field = "value" | "taken" | "ticket" | "survey" | "low" | "high" | "question" | "instance" | "created";
export type SurveyColumns = Partial<Record<Field, number>>;
export interface Answer {
  instance: string;
  question: string;
  survey: string;
  ticket: string;
  value: number;
  low: number | null;
  high: number | null;
  taken_at: string | null;
}

// the first field that a header passes wins, so "metric type" comes before "metric"
const TESTS: [Field, (header: string) => boolean][] = [
  ["value", (h) => h.endsWith("actual value")],
  ["taken", (h) => h.endsWith("taken on")],
  ["ticket", (h) => h.includes("trigger") || h.endsWith("task")],
  ["survey", (h) => h.includes("metric type") || h === "survey" || h === "assessment"],
  ["low", (h) => h === "min" || h.endsWith(" min")],
  ["high", (h) => h === "max" || h.endsWith(" max")],
  ["question", (h) => h === "metric" || h === "question" || h.endsWith(" question")],
  ["instance", (h) => h === "instance" || h === "assessment instance"],
  ["created", (h) => h === "created"],
];
const LIMITS = { instance: 40, question: 300, survey: 160, ticket: 40 };
const TICKET_NUMBER = /(?<![\p{L}\p{N}_])[A-Z]{2,}\p{Nd}{4,}(?![\p{L}\p{N}_])/u;
const SHORT_NUMBER = /(?<![\p{L}\p{N}_@.-])[A-Z#-]*\p{Nd}+(?![\p{L}\p{N}_@.-])/u;

/** Field and column of a survey export; null for a sheet that is none. */
export function surveyColumns(header: readonly string[]): SurveyColumns | null {
  const found: SurveyColumns = {};
  header.forEach((raw, i) => {
    const name = words(raw.replaceAll(".", " ").toLowerCase()).join(" ");
    const field = name ? TESTS.find(([, test]) => test(name))?.[0] : undefined;
    if (field && found[field] === undefined) found[field] = i;
  });
  return found.value !== undefined && found.instance !== undefined && found.question !== undefined ? found : null;
}

function numberOf(cell: Cell): number | null {
  const text = strip(cellText(cell).replaceAll(",", ""));
  if (!/^[+-]?(\d+(_\d+)*\.?(\d+(_\d+)*)?|\.\d+(_\d+)*)([eE][+-]?\d+)?$/.test(text)) return null;
  const value = Number(text.replaceAll("_", ""));
  return Number.isFinite(value) ? value : null;
}

/** What `cell or ""` gives in Python, where 0 and False are nothing. */
const said = (cell: Cell): string =>
  cell === false || (cell !== null && typeof cell === "object" && "n" in cell && Number(cell.n) === 0) ? "" : cellText(cell);

/** One answer, its columns in the order of `fields`; null for a text, a date or a skipped question. */
export function surveyAnswer(fields: readonly Field[], row: readonly Cell[]): Answer | null {
  const cell = (field: Field): Cell => row[fields.indexOf(field)] ?? null;
  const value = numberOf(cell("value"));
  if (value === null || value < 0) return null;
  const text = (field: keyof typeof LIMITS) => cut(strip(said(cell(field))), LIMITS[field]);
  const [instance, question, about] = [text("instance"), text("question"), text("ticket")];
  if (!instance || !question) return null;
  // a document's name reads "Incident: INC0012399"; a survey can also be about a person
  const ticket = (TICKET_NUMBER.exec(about) ?? SHORT_NUMBER.exec(about))?.[0] ?? "";
  return {
    instance, question, survey: text("survey"), ticket, value, low: numberOf(cell("low")), high: numberOf(cell("high")),
    taken_at: parseStamp(cell("taken")) ?? parseStamp(cell("created")),
  };
}
