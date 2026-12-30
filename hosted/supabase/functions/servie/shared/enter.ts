// Entering an organisation at the start of a request's transaction (supabase/migrations/0004). From
// then on row security shows and takes the rows of that organisation only.
import { atLeast, accessOf } from "./access.ts";
import type { Db } from "./db.ts";
import { refuse } from "./errors.ts";
import type { User } from "./people.ts";
import { sql } from "./sql.ts";
import type { Caller, ViewAs } from "./token.ts";

export type Member = User & { org_id: string };

const READS = new Set(["GET", "HEAD", "OPTIONS"]);

/** The organisation that a page means: its address, which is no secret and gives no access. */
export function addressOf(request: Request, url: URL): string | null {
  // an <img> of the logo cannot send a header
  const address = request.headers.get("x-servie-org") ?? url.searchParams.get("org");
  return address === null ? null : address.slice(0, 64);
}

export async function enter(db: Db, caller: Caller | ViewAs, address: string | null, method: string): Promise<Member> {
  const viewing = "target" in caller;
  if (viewing && !READS.has(method)) refuse(403, "You can't change anything while viewing as someone else.");
  const signedIn = (await db.one<Member>(sql`select * from servie.enter(${caller.account}, ${caller.session}, ${address})`))!;
  if (!viewing) return signedIn;
  // the administrator must still be one, in the organisation where the session began
  if (signedIn.org_id !== caller.org || signedIn.id !== caller.viewer || !atLeast((await accessOf(db, signedIn)).admin, "manage")) {
    refuse(401, "Invalid or expired token");
  }
  const target = await db.one<Member>(sql`select * from users where id = ${caller.target} and status = 'active'`);
  return target ?? refuse(401, "Account not active");
}

export async function enterPublic(db: Db, address: string | null): Promise<void> {
  if (address === null) refuse(400, "Say which organisation this is for");
  await db.run(sql`select servie.enter_public(${address})`);
}
