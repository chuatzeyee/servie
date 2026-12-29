// What a request costs of what the service may use in a month, and what is refused without asking the
// database. Counting itself is one statement at the end of the request's own transaction (count_call of
// supabase/migrations/0070). Refused requests are only added up here, in the worker, and go along with
// the next statement: the few that a worker has not passed on when it ends are lost.
import { type Db, transaction } from "./db.ts";
import { testing } from "./env.ts";
import { Refusal, sqlState } from "./errors.ts";
import { sql } from "./sql.ts";

// deno-lint-ignore no-explicit-any
const runtime = (globalThis as any).EdgeRuntime as { waitUntil?: (work: Promise<unknown>) => void } | undefined;

/** Work that nobody waits for. The runtime keeps the worker until it is done. */
export function background(work: Promise<unknown>): void {
  const done = work.catch((error) => console.error("counting failed", sqlState(error) ?? "", error instanceof Error ? error.name : ""));
  runtime?.waitUntil?.(done);
}

// ---------- counting ----------

export interface Cost {
  bytes: number;
  exported?: boolean;
  /** Changed something, so that what the organisation keeps may have to be measured. */
  wrote?: boolean;
  calls?: number;
}
const PASSED_ON = 50;
let aside = 0;

/** Counts a call of the transaction's organisation. True when it is time to measure what it keeps. */
export async function count(db: Db, { bytes, exported = false, wrote = false, calls = 1 }: Cost): Promise<boolean> {
  const others = aside;
  aside = 0;
  try {
    return (await db.value<boolean>(sql`select servie.count_call(${bytes}, ${exported}, ${calls}, ${others}, ${wrote})`))!;
  } catch (error) {
    aside += others;
    throw error;
  }
}

/** For a request that never came to the database: refused, or only asking for health. */
export function countCheaply(): void {
  aside += 1;
  if (aside >= PASSED_ON) background(transaction(new Date(), (db) => count(db, { bytes: 0, calls: 0 })));
}

/** An answer with its size, uncompressed. JSON is written here, once. */
export async function weighed(result: unknown, status: number): Promise<{ response: Response; bytes: number }> {
  if (!(result instanceof Response)) {
    const body = new TextEncoder().encode(JSON.stringify(await result));
    return { response: new Response(body, { status, headers: { "content-type": "application/json" } }), bytes: body.length };
  }
  if (!result.body) return { response: result, bytes: 0 };
  const body = await result.arrayBuffer();
  return { response: new Response(body, { status: result.status, headers: result.headers }), bytes: body.byteLength };
}

/** An answer that is sent while it is made: `then` gets its size once all of it was. */
export function weighedLater(response: Response, then: (bytes: number) => void): Response {
  let bytes = 0;
  const scales = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, out) {
      bytes += chunk.length;
      out.enqueue(chunk);
    },
    flush: () => then(bytes),
  });
  return new Response(response.body!.pipeThrough(scales), { status: response.status, headers: response.headers });
}

export const isStream = (result: unknown): result is Response =>
  result instanceof Response && (result.headers.get("content-type") ?? "").startsWith("text/event-stream");

// ---------- the pause ----------

const KEPT_MS = 60_000;
let pause: { words: string; until: number } | undefined;

/** Keeps in mind that the whole service is paused, when the database has just said so. */
export function notePause(error: unknown, now = Date.now()): void {
  if (sqlState(error) === "SV503" && (error as { hint?: string }).hint === "service") {
    pause = { words: (error as Error).message, until: now + KEPT_MS };
  }
}

export function refuseWhilePaused(now = Date.now()): void {
  if (pause && !testing && now < pause.until) throw new Refusal(503, pause.words);
}
