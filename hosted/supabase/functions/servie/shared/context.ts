// What a route gets, and how it is written: hosted/README.md has a worked example.
import type { Inputs } from "../contract/types.ts";
import type { Grants } from "./access.ts";
import type { Db } from "./db.ts";
import type { Member } from "./enter.ts";
import type { Caller, ViewAs } from "./token.ts";

export interface Context<I = { path: unknown; query: unknown; body: unknown }> {
  /** This request's transaction, in the caller's organisation. */
  db: Db;
  /** Who is calling. On a public route there is nobody, and reading it throws. */
  user: Member;
  /** The caller's own access, as it was when the request came. */
  access: Grants;
  /** What the endpoint takes, checked. */
  path: I extends { path: infer P } ? P : never;
  query: I extends { query: infer Q } ? Q : never;
  body: I extends { body: infer B } ? B : never;
  request: Request;
  /** The Google account behind the request (modules/organisations, "View as"). */
  caller: Caller | ViewAs;
}

/** A route answers with the JSON to send, usually `ok(...)`, with a Response of its own, or with
 * `afterwards(...)`. */
export type Route<I> = (c: Context<I>) => Promise<unknown>;
export type Routes = { [K in keyof Inputs]?: Route<Inputs[K]> };

/** Opens another transaction in the same organisation. */
export type Again = <T>(work: (db: Db) => Promise<T>) => Promise<T>;

export class Afterwards {
  constructor(readonly work: (again: Again) => Promise<unknown>) {}
}

/** For what must not hold a database connection, such as a call to the AI service: the request's
 * transaction is committed first, then `work` runs and gives the answer. */
export const afterwards = (work: (again: Again) => Promise<unknown>) => new Afterwards(work);
