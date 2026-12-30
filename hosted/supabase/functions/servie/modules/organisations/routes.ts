// Organisations: which ones the Google account is in, registering one, adding people by e-mail, leaving.
// The rules that reach over organisations are in supabase/migrations/0004 and 0006.
import { atLeast, effectiveAccess, lockAccess } from "../../shared/access.ts";
import type { Nothing } from "../../contract/types.ts";
import { logAction } from "../../shared/audit.ts";
import type { Route } from "../../shared/context.ts";
import { ok, refuse } from "../../shared/errors.ts";
import type { Member } from "../../shared/enter.ts";
import type { User } from "../../shared/people.ts";
import { settings } from "../../shared/settings.ts";
import { sql } from "../../shared/sql.ts";
import { fullUsersOut } from "../users/out.ts";
import type { DeletionIn, endpoints as described, OrganisationIn, PeopleIn } from "./endpoints.ts";
import { exportPart, startExport } from "./export.ts";

export { endpoints } from "./endpoints.ts";

const REASONS: Record<string, string> = {
  shape: "Use 3 to 32 lower-case letters, digits and hyphens, with a letter or a digit at each end and no two hyphens together",
  reserved: "This address is reserved. Choose another",
  taken: "This address is taken. Choose another",
};
interface Inputs {
  "GET /api/service-use": { path: Nothing; query: Nothing; body: undefined };
  "GET /api/organisations": { path: Nothing; query: Nothing; body: undefined };
  "GET /api/organisations/addresses/{address}": { path: { address: string }; query: Nothing; body: undefined };
  "POST /api/organisations": { path: Nothing; query: Nothing; body: OrganisationIn };
  "POST /api/organisations/people": { path: Nothing; query: Nothing; body: PeopleIn };
  "POST /api/organisations/leave": { path: Nothing; query: Nothing; body: undefined };
  "POST /api/organisations/export": { path: Nothing; query: Nothing; body: undefined };
  "GET /api/organisations/export/{table}": { path: { table: string }; query: { after: string | null }; body: undefined };
  "POST /api/organisations/delete": { path: Nothing; query: Nothing; body: DeletionIn };
}

export const routes: { [K in keyof typeof described]: Route<Inputs[K]> } = {
  /** For the operator's watch (.github/workflows/watch.yml in the public repository). */
  "GET /api/service-use": async ({ db }) => ok(await db.value(sql`select servie.service_use()`)),

  "GET /api/organisations": async ({ db, caller }) => {
    const mine = await db.all(sql`select * from servie.my_organisations(${caller.account}, ${caller.session})`);
    const { refusal, ...account } = (await db.one<{ refusal: string | null }>(
      sql`select * from servie.may_register(${caller.account}, ${caller.session})`))!;
    return ok({ ...account, organisations: mine, may_register: refusal === null, why_not: refusal });
  },

  "GET /api/organisations/addresses/{address}": async ({ db, caller, path }) => {
    const reason = await db.value<string | null>(sql`select servie.address_answer(${caller.account}, ${caller.session}, ${path.address})`) ?? null;
    return ok({ address: path.address, available: reason === null, reason, message: reason && REASONS[reason] });
  },

  "POST /api/organisations": async ({ db, caller, body }) => {
    const { terms, dpa, officer } = body.declaration;
    const founder = (await db.one<Member>(sql`select * from servie.register_organisation(
      ${caller.account}, ${caller.session}, ${body.address}, ${body.name}, ${body.timezone}, ${terms}, ${dpa},
      ${officer.name}, ${officer.email}, ${officer.phone})`))!;
    await logAction(db, founder.id, "register_organisation", "user", founder.id, { address: body.address, terms, dpa });
    return ok({ address: body.address, name: body.name });
  },

  /** All of the list or none of it. Each joins by signing in with the Google account of that address. */
  "POST /api/organisations/people": async ({ db, user, body }) => {
    await lockAccess(db);  // the count of people, and the profiles they are given
    const people = body.people.map((person) => ({ ...person, email: person.email.toLowerCase() }));
    const emails = people.map((person) => person.email);
    const twice = emails.find((email, at) => emails.indexOf(email) !== at);
    if (twice) refuse(422, `${twice} is in the list twice`);
    const [known] = await db.values<string>(sql`select email from users where email = any(${emails}) order by email`);
    if (known) refuse(409, `${known} is already in this organisation`);
    if (people.length > (await db.value<number>(sql`select servie.people_left()`))!) {
      refuse(409, "Your organisation has reached its limit of people. Delete an account you no longer need first");
    }
    const profiles = await db.values<number>(sql`select id from access_profiles`);
    if (people.some(({ profile_id }) => profile_id !== null && !profiles.includes(profile_id))) refuse(422, "profile_id does not exist");
    const joiner = (await settings(db)).default_profile_id;
    const added: User[] = [];
    for (const { email, full_name, title, profile_id } of people) {
      const person = await db.insert<User>("users", { email, full_name, title, status: "active", profile_id: profile_id ?? joiner });
      await logAction(db, user.id, "add_user", "user", person.id, { profile_id: person.profile_id });
      added.push(person);
    }
    return ok(await fullUsersOut(db, added.map((person) => person.id)));
  },

  /** The person's records stay, as those of an account that was disabled do. */
  "POST /api/organisations/leave": async ({ db, user }) => {
    await lockAccess(db);  // of two administrators who leave at once, the second sees that the first has gone
    const leaver = (await db.update<User>("users", user.id, { status: "disabled" }))!;
    // only people who have signed in: an address with a mistake in it would leave nobody who can get in
    const others = await db.all<User>(sql`select * from users where status = 'active' and id in (select servie.joined_people())`);
    const theirs = await effectiveAccess(db, [leaver, ...others]);
    if (atLeast(theirs.get(leaver.id)?.admin, "manage") && !others.some((person) => atLeast(theirs.get(person.id)?.admin, "manage"))) {
      refuse(409, "You're the only one who can manage Admin. Give a teammate that access first, and leave once they have signed in");
    }
    await logAction(db, user.id, "leave_organisation", "user", user.id);
    await db.run(sql`select servie.end_membership(${user.id})`);
    return ok();
  },

  "POST /api/organisations/export": async ({ db, user }) => ok(await startExport(db, user)),

  "GET /api/organisations/export/{table}": ({ db, user, caller, path, query }) => exportPart(db, user, caller, path.table, query.after),

  /** Everything it holds, at once and for good. Its address stays taken, so that nobody inherits its links. */
  "POST /api/organisations/delete": async ({ db, caller, body }) => {
    if (body.confirm_name !== (await settings(db)).org_name.trim()) {
      refuse(422, "To delete the organisation, type its name exactly as it is written");
    }
    await db.run(sql`select servie.delete_this_organisation(${caller.account}, ${caller.session})`);
    return ok();
  },
};
