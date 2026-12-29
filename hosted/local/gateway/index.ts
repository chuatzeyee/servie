// What stands in front of the function on the hosted project, for a local stack: the gateway's two
// paths, /auth/v1 (a stand-in for Google sign-in, auth.ts) and /functions/v1/<name>. Groq has its
// stand-in here too (groq.ts).
import { answerAuth, publicKeys } from "./auth.ts";
import { answerGroq } from "./groq.ts";

const FUNCTIONS = "/servie/functions";
// Supabase's documented limits (hosted/README.md)
const LIMITS = { memoryLimitMb: 256, workerTimeoutMs: 150_000, cpuTimeSoftLimitMs: 1_800, cpuTimeHardLimitMs: 2_000 };
const HERE = "http://127.0.0.1:9000";

let version = 0;
let checked = 0;

/** When any file of the functions last changed: new workers then take over, with no restart. */
async function newest(folder: string): Promise<number> {
  let latest = 0;
  for await (const entry of Deno.readDir(folder)) {
    const path = `${folder}/${entry.name}`;
    const at = entry.isDirectory ? await newest(path) : (await Deno.stat(path)).mtime?.getTime() ?? 0;
    latest = Math.max(latest, at);
  }
  return latest;
}

async function currentVersion(): Promise<number> {
  if (Date.now() - checked > 500) {
    checked = Date.now();
    version = await newest(FUNCTIONS);
  }
  return version;
}

function environment(): [string, string][] {
  const passed = ["SERVIE_DB_URL", "SERVIE_SIGNING_KEY", "SERVIE_DB_CONNECTIONS"];
  return [
    ...passed.map((name): [string, string] => [name, Deno.env.get(name) ?? ""]),
    ["SUPABASE_URL", HERE],
    ["SERVIE_TEST", "1"],
    ["GROQ_API_KEY", "stand-in-key"],
  ];
}

async function callFunction(request: Request, name: string, rest: string): Promise<Response> {
  const poolKey = `${name}:${await currentVersion()}`;  // workers of an earlier version get nothing more
  // a worker that has used up its processor time is replaced, as on the hosted project
  const body = request.body ? await request.arrayBuffer() : undefined;
  for (let attempt = 0;; attempt += 1) {
    // @ts-ignore EdgeRuntime is the runtime's own
    const worker = await EdgeRuntime.userWorkers.create({
      ...LIMITS, servicePath: `${FUNCTIONS}/${name}`, poolKey, noModuleCache: false, forceCreate: false, envVars: environment(),
    });
    try {
      const passed = new Request(`${HERE}/${name}${rest}`, { method: request.method, headers: request.headers, body });
      // @ts-ignore EdgeRuntime is the runtime's own
      EdgeRuntime.applySupabaseTag(request, passed);
      const answer = await worker.fetch(passed);
      // Now and then the runtime says 503 for a worker that retired as the request came: nothing ran.
      // The function's own answers all carry this header.
      if (attempt < 3 && answer.status === 503 && !answer.headers.has("x-content-type-options")) continue;
      return answer;
    } catch (error) {
      // @ts-ignore the runtime's own error
      if (attempt < 3 && error instanceof Deno.errors.WorkerAlreadyRetired) continue;
      console.error(error);
      return Response.json({ code: "WORKER_ERROR", message: String(error) }, { status: 546 });
    }
  }
}

Deno.serve({ port: 9000 }, (request: Request) => {
  const url = new URL(request.url);
  if (url.pathname === "/auth/v1/.well-known/jwks.json") return Response.json(publicKeys);
  if (url.pathname.startsWith("/auth/v1/")) return answerAuth(request, url);
  if (url.pathname.startsWith("/stand-in/groq/")) return answerGroq(request, url);
  const called = url.pathname.match(/^\/functions\/v1\/([a-z][a-z0-9-]*)(\/.*)?$/);
  if (called) return callFunction(request, called[1], `${called[2] ?? ""}${url.search}`);
  return Response.json({ message: "no Route matched with those values" }, { status: 404 });
});
