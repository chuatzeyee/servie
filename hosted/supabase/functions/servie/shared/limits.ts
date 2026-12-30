// How often one address may call an endpoint that is limited on the self-hosted server too. Counted in
// each worker, as there in each process: it slows one caller down, and is no wall.
import { testing } from "./env.ts";
import { refuse } from "./errors.ts";

const WINDOWS: Record<string, number> = { second: 1_000, minute: 60_000, hour: 3_600_000, day: 86_400_000 };
const KEPT = 5_000;
const seen = new Map<string, { until: number; count: number }>();

/** Cloudflare, which stands in front of Supabase, writes this header itself. */
const addressOf = (request: Request) => request.headers.get("cf-connecting-ip") ?? "unknown";

export function checkLimit(limit: string, endpoint: string, request: Request, now = Date.now()): void {
  if (!testing) take(limit, `${endpoint} ${addressOf(request)}`, now);
}

/** A person loads a page with about 15 calls, and an import or an export sends its parts one by one. */
const AN_ACCOUNT = "300/minute";
/** A whole office may share one address, so this is far more than one person needs. */
const AN_ADDRESS = "1200/minute";

/** Refuses who calls far too often before the database hears of it: by address before the token is looked
 * at, by account after. */
export function checkFlood(request: Request, account?: string, now = Date.now()): void {
  if (testing || account === "") return;
  take(account ? AN_ACCOUNT : AN_ADDRESS, account ? `account ${account}` : `address ${addressOf(request)}`, now);
}

function take(limit: string, key: string, now: number): void {
  const [most, window] = limit.split("/");
  const held = seen.get(key);
  const current = held && held.until > now ? held : { until: now + WINDOWS[window], count: 0 };
  if (seen.size > KEPT) seen.clear();
  seen.set(key, { ...current, count: current.count + 1 });
  if (current.count >= Number(most)) refuse(429, "Too many requests. Wait a while and try again");
}
