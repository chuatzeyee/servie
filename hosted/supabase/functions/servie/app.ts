// One request: find the endpoint, open a transaction, enter the caller's organisation, check their
// access and what they sent, run the route, count the call with its answer, commit. The order of the
// refusals is FastAPI's (what they may do, then what they sent), but who is calling comes before the body
// is read: a stranger costs neither that nor a query.
import endpoints from "./contract/endpoints.json" with { type: "json" };
import type { Module } from "./contract/types.ts";
import { modules } from "./modules.ts";
import { endpoints as aiEndpoints, routes as aiRoutes } from "./modules/ai/routes.ts";
import { endpoints as own, routes as ownRoutes } from "./modules/organisations/routes.ts";
import { endpoints as importEndpoints, routes as importRoutes } from "./modules/ticket_import/parts.ts";
import { accessOf, atLeast, type Grants, type Level } from "./shared/access.ts";
import { Afterwards, type Context } from "./shared/context.ts";
import { type Db, transaction } from "./shared/db.ts";
import { addressOf, enter, enterPublic, type Member } from "./shared/enter.ts";
import { origins, testing } from "./shared/env.ts";
import { errorResponse, refuse } from "./shared/errors.ts";
import { drain, type Input, readBody, readInput, refuseLarge, type Takes } from "./shared/input.ts";
import { checkFlood, checkLimit } from "./shared/limits.ts";
import { sql } from "./shared/sql.ts";
import { type Caller, readToken, type ViewAs } from "./shared/token.ts";
import { background, count, countCheaply, isStream, notePause, refuseWhilePaused, weighed, weighedLater } from "./shared/usage.ts";

export interface Endpoint extends Takes {
  /** "public", "signed-in", "account" (a Google account in no organisation yet), or any one of these. */
  access: string | string[][];
  status: number;
  limit?: string;
  left_out?: string;
}
// deno-lint-ignore no-explicit-any
type AnyRoute = (c: Context<any>) => Promise<unknown>;

const all = { ...own, ...aiEndpoints, ...importEndpoints, ...endpoints } as unknown as Record<string, Endpoint>;
const routes = Object.assign({}, ownRoutes, aiRoutes, importRoutes, ...modules) as Record<string, AnyRoute>;
// in the self-hosted server's order: the first that fits is the one
const table = Object.entries(all).filter(([, endpoint]) => !endpoint.left_out).map(([key, endpoint]) => {
  const [method, path] = key.split(" ");
  const names = [...path.matchAll(/\{(\w+)(:path)?\}/g)].map((match) => match[1]);
  // {code:path} takes slashes too
  const pattern = new RegExp(`^${path.replace(/\{\w+:path\}/g, "(.+)").replace(/\{\w+\}/g, "([^/]+)")}$`);
  return { key, method, endpoint, names, pattern };
});

function find(method: string, path: string) {
  const fitting = table.flatMap((entry) => {
    const match = entry.pattern.exec(path);
    return match ? [{ ...entry, match }] : [];
  });
  if (!fitting.length) refuse(404, "Not Found");
  const found = fitting.find((entry) => entry.method === method) ?? refuse(405, "Method Not Allowed");
  const path_ = Object.fromEntries(found.names.map((name, at) => [name, decodeURIComponent(found.match[at + 1])]));
  return { ...found, path: path_ };
}

/** These say nothing of any organisation and need none. */
const HEALTH = "GET /api/health", OF_NONE = new Set([HEALTH, "GET /api/service-use"]);
const isExport = (key: string) => key.startsWith("GET /api/organisations/export/");

const mayEnter = (needs: string[][], access: Grants) => needs.some(([module, level]) => atLeast(access[module as Module], level as Level));

function moment(request: Request): Date {
  const set = testing && request.headers.get("x-servie-test-now");
  return set ? new Date(set) : new Date();
}

async function answer(request: Request, url: URL, path: string): Promise<Response> {
  const { key, endpoint, path: sent } = find(request.method, path);
  const route = routes[key] as AnyRoute | undefined;
  const address = addressOf(request, url);
  const now = moment(request);
  if (!OF_NONE.has(key)) refuseWhilePaused();
  checkFlood(request);
  if (key === HEALTH) {  // anybody may ask it as often as they like: it does without the database
    countCheaply();
    return Response.json(await route!({} as Context));
  }
  if (endpoint.body) refuseLarge(request);  // a route that reads its body itself has words of its own
  const caller = endpoint.access === "public" ? undefined : await readToken(request.headers.get("authorization"));
  checkFlood(request, caller?.account ?? "");
  const body = await readBody(request, endpoint);
  const open = async (db: Db): Promise<{ user?: Member; access?: Grants }> => {
    if (endpoint.access === "account") {
      // the administrator's own account, which a "View as" session has nothing to do with
      if (caller && "target" in caller) refuse(403, "While viewing as someone else you see one organisation only, and you can't change anything.");
      return {};
    }
    if (!caller) return OF_NONE.has(key) ? {} : (await enterPublic(db, address), {});
    const user = await enter(db, caller, address, request.method);
    return { user, access: await accessOf(db, user) };
  };

  let due = false;
  const result = await transaction(now, async (db) => {
    const { user, access } = await open(db);
    if (Array.isArray(endpoint.access) && !mayEnter(endpoint.access, access!)) refuse(403, "You don't have access to this. Ask an administrator");
    const input = readInput(endpoint, sent, url.searchParams, body);
    if (endpoint.limit) checkLimit(endpoint.limit, key, request);
    if (!route) refuse(501, `Not ported yet: ${key}`);
    const done = await route(contextOf(db, input, request, caller, user, access));
    const answered = done instanceof Afterwards ? undefined : await weighed(done, endpoint.status);
    due = await count(db, { bytes: answered?.bytes ?? 0, exported: isExport(key), wrote: request.method !== "GET" });
    return answered?.response ?? done as Afterwards;
  });
  const again = <T>(work: (db: Db) => Promise<T>) => transaction(now, async (db) => (await open(db), await work(db)));
  if (due) background(again((db) => db.run(sql`select servie.measure_organisation()`)));
  if (!(result instanceof Afterwards)) return result;
  const countLater = (bytes: number) => background(again((db) => count(db, { bytes, calls: 0 })));
  const late = await result.work(again);
  if (isStream(late)) return weighedLater(late, countLater);
  const { response, bytes } = await weighed(late, endpoint.status);
  countLater(bytes);
  return response;
}

function contextOf(db: Db, input: Input, request: Request, caller?: Caller | ViewAs, user?: Member, access?: Grants): Context {
  return {
    db, ...input, request,
    get user() { return user ?? nobody(); },
    get access() { return access ?? nobody(); },
    get caller() { return caller ?? nobody(); },
  };
}

function nobody(): never {
  throw new Error("a public route has no caller");
}

function withHeaders(response: Response, request: Request): Response {
  const headers = new Headers(response.headers);
  headers.set("vary", "Origin");
  if (!headers.has("x-content-type-options")) headers.set("x-content-type-options", "nosniff");
  const origin = request.headers.get("origin");
  if (origin && (origins.includes(origin) || (testing && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)))) {
    headers.set("access-control-allow-origin", origin);
    headers.set("access-control-allow-headers", "authorization, apikey, content-type, x-client-info, x-servie-org");
    headers.set("access-control-allow-methods", "GET, POST, PUT, PATCH, DELETE");
    headers.set("access-control-expose-headers", "content-disposition");
    headers.set("access-control-max-age", "86400");
  }
  return new Response(response.body, { status: response.status, headers });
}

export async function handle(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return withHeaders(new Response(null, { status: 204 }), request);
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/servie(?=\/)/, "");  // Supabase leaves the function's name in
  const response = await answer(request, url, path).catch((error) => {
    notePause(error);
    countCheaply();
    return errorResponse(error);
  });
  await drain(request);
  return withHeaders(response, request);
}
