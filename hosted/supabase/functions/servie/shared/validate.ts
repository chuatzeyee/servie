// Reads a value as Pydantic does, from the nodes that tools/emit_contract.py wrote, with the same
// errors in the same order. hosted/tests/test_validation.py compares the two on every endpoint.
import contract from "../contract/models.json" with { type: "json" };
import { models as ai } from "../modules/ai/endpoints.ts";
import { models as own } from "../modules/organisations/endpoints.ts";
import { models as ofImports } from "../modules/ticket_import/endpoints.ts";
import { CHECKS, Problem } from "./checks.ts";
import { readDate } from "./dates.ts";

// deno-lint-ignore no-explicit-any
export type Node = { t: string; [key: string]: any };
export interface Fault {
  type: string;
  loc: (string | number)[];
  msg: string;
  input: unknown;
  ctx?: Record<string, unknown>;
}
interface Model {
  fields: Record<string, Node>;
  forbid: boolean;
  checks: string[];
}
const models = { ...own, ...ai, ...ofImports, ...contract } as unknown as Record<string, Model>;
type Loc = (string | number)[];
type Read = { value: unknown; faults: Fault[] };

const good = (value: unknown): Read => ({ value, faults: [] });
const bad = (type: string, loc: Loc, msg: string, input: unknown, ctx?: Record<string, unknown>): Read =>
  ({ value: undefined, faults: [{ type, loc, msg, input, ...(ctx ? { ctx } : {}) }] });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function guarded(work: () => unknown, loc: Loc, input: unknown): Read {
  try {
    return good(work());
  } catch (problem) {
    if (problem instanceof Problem) return bad(problem.type, loc, problem.message, input, problem.ctx);
    throw problem;
  }
}

function str(node: Node, input: unknown, loc: Loc): Read {
  if (typeof input !== "string") return bad("string_type", loc, "Input should be a valid string", input);
  const value = node.strip_whitespace ? input.trim() : input;
  const length = [...value].length;
  if (length < node.min_length) {
    return bad("string_too_short", loc, `String should have at least ${plural(node.min_length, "character")}`, input, { min_length: node.min_length });
  }
  if (length > node.max_length) {
    return bad("string_too_long", loc, `String should have at most ${plural(node.max_length, "character")}`, input, { max_length: node.max_length });
  }
  if (node.pattern && !new RegExp(node.pattern, "u").test(value)) {
    return bad("string_pattern_mismatch", loc, `String should match pattern '${node.pattern}'`, input, { pattern: node.pattern });
  }
  return good(value);
}

function int(node: Node, input: unknown, loc: Loc): Read {
  let value: number;
  if (typeof input === "number" || typeof input === "boolean") {
    value = Number(input);
    if (!Number.isInteger(value)) {
      return bad("int_from_float", loc, "Input should be a valid integer, got a number with a fractional part", input);
    }
  } else if (typeof input === "string") {
    if (!/^[+-]?\d+(_\d+)*(\.0*)?$/.test(input.trim())) {
      return bad("int_parsing", loc, "Input should be a valid integer, unable to parse string as an integer", input);
    }
    value = Number(input.replaceAll("_", ""));
  } else {
    return bad("int_type", loc, "Input should be a valid integer", input);
  }
  if (value > node.le) return bad("less_than_equal", loc, `Input should be less than or equal to ${node.le}`, input, { le: node.le });
  if (value < node.ge) return bad("greater_than_equal", loc, `Input should be greater than or equal to ${node.ge}`, input, { ge: node.ge });
  return good(value);
}

const TRUE = new Set(["1", "on", "t", "true", "y", "yes"]);
const FALSE = new Set(["0", "off", "f", "false", "n", "no"]);

function bool(input: unknown, loc: Loc): Read {
  if (typeof input === "boolean") return good(input);
  if (typeof input === "string" || typeof input === "number") {
    const text = String(input).toLowerCase();
    if (TRUE.has(text)) return good(true);
    if (FALSE.has(text)) return good(false);
    if (typeof input === "number" && !Number.isInteger(input)) return bad("bool_type", loc, "Input should be a valid boolean", input);
    return bad("bool_parsing", loc, "Input should be a valid boolean, unable to interpret input", input);
  }
  return bad("bool_type", loc, "Input should be a valid boolean", input);
}

function choice(node: Node, input: unknown, loc: Loc): Read {
  if (node.values.includes(input)) return good(input);
  // to Python true is 1
  if (node.t === "literal" && typeof input === "boolean" && node.values.includes(Number(input))) return good(Number(input));
  const shown = node.values.map((value: unknown) => typeof value === "string" ? `'${value}'` : String(value));
  const expected = shown.length < 2 ? shown.join() : `${shown.slice(0, -1).join(", ")} or ${shown.at(-1)}`;
  return bad(node.t === "enum" ? "enum" : "literal_error", loc, `Input should be ${expected}`, input, { expected });
}

function list(node: Node, input: unknown, loc: Loc): Read {
  if (!Array.isArray(input)) return bad("list_type", loc, "Input should be a valid list", input);
  const count = input.length;
  const size = (limit: number) => ({ field_type: "List", ...(count > node.max_length ? { max_length: limit } : { min_length: limit }), actual_length: count });
  if (count > node.max_length) {
    return bad("too_long", loc, `List should have at most ${plural(node.max_length, "item")} after validation, not ${count}`, input, size(node.max_length));
  }
  const read = input.map((item, at) => validate(node.of, item, [...loc, at]));
  const faults = read.flatMap((item) => item.faults);
  if (faults.length) return { value: undefined, faults };
  if (count < node.min_length) {
    return bad("too_short", loc, `List should have at least ${plural(node.min_length, "item")} after validation, not ${count}`, input, size(node.min_length));
  }
  return good(read.map((item) => item.value));
}

const isObject = (input: unknown): input is Record<string, unknown> =>
  typeof input === "object" && input !== null && !Array.isArray(input);

function dict(node: Node, input: unknown, loc: Loc): Read {
  if (!isObject(input)) return bad("dict_type", loc, "Input should be a valid dictionary", input);
  const read = Object.entries(input).map(([key, item]) => [key, validate(node.of, item, [...loc, key])] as const);
  const faults = read.flatMap(([, item]) => item.faults);
  return faults.length ? { value: undefined, faults } : good(Object.fromEntries(read.map(([key, item]) => [key, item.value])));
}

/** The fields of a model, a form, or a query: what is missing, wrong or, where that is refused, extra. */
export function readFields(fields: Record<string, Node>, input: Record<string, unknown>, loc: Loc, options: { partial?: boolean; forbid?: boolean; whole?: unknown } = {}): Read {
  const value: Record<string, unknown> = {};
  const faults: Fault[] = [];
  for (const [name, node] of Object.entries(fields)) {
    if (!Object.hasOwn(input, name) || input[name] === undefined) {
      if (node.t !== "default") faults.push({ type: "missing", loc: [...loc, name], msg: "Field required", input: "whole" in options ? options.whole : input });
      else if (!options.partial) value[name] = structuredClone(node.value);
      continue;
    }
    const read = validate(node, input[name], [...loc, name], value);
    faults.push(...read.faults);
    if (!read.faults.length) value[name] = read.value;
  }
  if (options.forbid) {
    for (const name of Object.keys(input)) {
      if (!Object.hasOwn(fields, name)) faults.push({ type: "extra_forbidden", loc: [...loc, name], msg: "Extra inputs are not permitted", input: input[name] });
    }
  }
  return { value, faults };
}

function model(node: Node, input: unknown, loc: Loc): Read {
  const { fields, forbid, checks } = models[node.name];
  if (!isObject(input)) {
    return bad("model_attributes_type", loc, "Input should be a valid dictionary or object to extract fields from", input);
  }
  // of a PATCH only what was sent counts (Pydantic's exclude_unset)
  const read = readFields(fields, input, loc, { forbid, partial: node.name.endsWith("Patch") });
  if (read.faults.length) return read;
  return checks.reduce<Read>((so_far, name) =>
    so_far.faults.length ? so_far : guarded(() => CHECKS[name](so_far.value, {}), loc, input), read);
}

/** `before`: the fields of the same model that were read already, for the checks that look at them. */
export function validate(node: Node, input: unknown, loc: Loc, before: Record<string, unknown> = {}): Read {
  switch (node.t) {
    case "default":
      return validate(node.of, input, loc, before);
    case "nullable":
      return input === null ? good(null) : validate(node.of, input, loc, before);
    case "before":
      return validate(node.of, CHECKS[node.check](input, before), loc, before);
    case "after": {
      const read = validate(node.of, input, loc, before);
      return read.faults.length ? read : guarded(() => CHECKS[node.check](read.value, before), loc, input);
    }
    case "str":
      return str(node, input, loc);
    case "int":
      return int(node, input, loc);
    case "bool":
      return bool(input, loc);
    case "date":
      return guarded(() => readDate(input), loc, input);
    case "enum":
    case "literal":
      return choice(node, input, loc);
    case "list":
      return list(node, input, loc);
    case "dict":
      return dict(node, input, loc);
    case "model":
      return model(node, input, loc);
    case "any":  // checked by the route
      return good(input);
    case "file":
      return input instanceof File ? good(input) : bad("value_error", loc, `Value error, Expected UploadFile, received: <class 'str'>`, input, { error: {} });
    default:
      throw new Error(`a node the validator does not know: ${node.t}`);
  }
}
