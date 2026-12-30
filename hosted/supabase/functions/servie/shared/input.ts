// What a request sends, read as FastAPI reads it for the endpoint: path, query, then body.
import { refuse } from "./errors.ts";
import { jsonProblem } from "./json.ts";
import { type Fault, type Node, readFields, validate } from "./validate.ts";

export interface Takes {
  path: Record<string, Node>;
  query: Record<string, Node>;
  body?: { json: Node } | { form: Record<string, Node> };
}
export interface Input {
  path: Record<string, unknown>;
  query: Record<string, unknown>;
  body: unknown;
}

const MB = 1024 * 1024;
/** A picture's own route refuses it at 1 MB with its own words; any other body is refused here. */
const LIMIT = 4 * MB;
const TOO_LARGE = "This is too large to send. Make it smaller and try again";

/** For a request that says itself that it is too large: refused before anything else, signed in or not. */
export function refuseLarge(request: Request, limit = LIMIT, words = TOO_LARGE): void {
  if (Number(request.headers.get("content-length") ?? 0) > limit) refuse(413, words);
}

/** The body's bytes, refused as soon as they pass the limit. */
export async function readCapped(request: Request, limit = LIMIT, words = TOO_LARGE): Promise<Uint8Array> {
  refuseLarge(request, limit, words);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.length;
    if (size > limit) refuse(413, words);
    chunks.push(chunk);
  }
  const whole = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    whole.set(chunk, at);
    at += chunk.length;
  }
  return whole;
}

/** Reads and forgets a body that nobody read. An answer that comes before the whole request has arrived
 * now and then leaves the edge runtime waiting until the caller gives up. */
export async function drain(request: Request): Promise<void> {
  if (request.body && !request.bodyUsed) await readCapped(request).catch(() => {});
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    const { message, at } = jsonProblem(text);
    refuse(422, [{ type: "json_invalid", loc: ["body", at], msg: "JSON decode error", input: {}, ctx: { error: message } }]);
  }
}

/** The body before it is checked. FastAPI refuses what is no JSON before it asks who is calling. */
export async function readBody(request: Request, takes: Takes): Promise<unknown> {
  if (!takes.body) return undefined;
  const bytes = await readCapped(request);
  const type = request.headers.get("content-type") ?? "";
  if ("form" in takes.body) {
    try {
      const form = await new Response(bytes, { headers: { "content-type": type } }).formData();
      return Object.fromEntries([...form.entries()].filter(([, value]) => value !== ""));
    } catch {
      return {};
    }
  }
  if (!bytes.length) return undefined;
  const text = new TextDecoder().decode(bytes);
  return /^application\/([^;]+\+)?json\s*(;|$)/i.test(type) ? parseJson(text) : text;
}

function readJson(node: Node, body: unknown): { value: unknown; faults: Fault[] } {
  if (body !== undefined && body !== null) return validate(node, body, ["body"]);
  if (node.t === "default") return { value: node.value, faults: [] };
  if (body === null && node.t === "nullable") return { value: null, faults: [] };
  return { value: undefined, faults: [{ type: "missing", loc: ["body"], msg: "Field required", input: null }] };
}

export function readInput(takes: Takes, path: Record<string, string>, query: URLSearchParams, body: unknown): Input {
  const sent = Object.fromEntries(query);  // of one name sent twice, the last counts
  const read = {
    path: readFields(takes.path, path, ["path"], { whole: null }),
    query: readFields(takes.query, sent, ["query"], { whole: null }),
    body: !takes.body
      ? { value: undefined, faults: [] }
      : "form" in takes.body
      ? readFields(takes.body.form, body as Record<string, unknown>, ["body"], { whole: null })
      : readJson(takes.body.json, body),
  };
  const faults = [...read.path.faults, ...read.query.faults, ...read.body.faults];
  if (faults.length) refuse(422, faults);
  return {
    path: read.path.value as Record<string, unknown>,
    query: read.query.value as Record<string, unknown>,
    body: read.body.value,
  };
}
