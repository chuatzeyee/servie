// The endpoints that only the hosted edition has, described as contract/endpoints.json describes the
// others. "account" is a Google account that may be in no organisation yet.
import type { Endpoint } from "../../app.ts";
import type { Node } from "../../shared/validate.ts";

const text = (most: number, least = 0): Node =>
  ({ t: "after", check: "_line", of: { t: "str", min_length: least, max_length: most, strip_whitespace: true } });
const optional = (of: Node, value: unknown): Node => ({ t: "default", of, value });
const email: Node = { t: "after", check: "EmailStr._validate", of: { t: "str", max_length: 254 } };

const none = { path: {}, query: {} };
/** Longer than an address can be: the rule itself is the database's (servie.address_refusal). */
const address: Node = { t: "str", max_length: 64 };

export const endpoints = {
  "GET /api/service-use": { access: "public", status: 200, limit: "30/minute", ...none },
  "GET /api/organisations": { access: "account", status: 200, ...none },
  "GET /api/organisations/addresses/{address}": { access: "account", status: 200, path: { address }, query: {} },
  "POST /api/organisations": { access: "account", status: 201, ...none, body: { json: { t: "model", name: "OrganisationIn" } } },
  "POST /api/organisations/people": { access: [["admin", "manage"]], status: 201, ...none, body: { json: { t: "model", name: "PeopleIn" } } },
  "POST /api/organisations/leave": { access: "signed-in", status: 200, ...none },
  "POST /api/organisations/export": { access: [["admin", "manage"]], status: 201, ...none },
  "GET /api/organisations/export/{table}": {
    access: [["admin", "manage"]],
    status: 200,
    path: { table: { t: "str", max_length: 64 } },
    query: { after: optional({ t: "nullable", of: { t: "str", max_length: 2000 } }, null) },
  },
  "POST /api/organisations/delete": { access: [["admin", "manage"]], status: 200, ...none, body: { json: { t: "model", name: "DeletionIn" } } },
} satisfies Record<string, Endpoint>;

/** The bodies, as contract/models.json holds the others. */
export const models = {
  OrganisationIn: {
    forbid: true,
    checks: [],
    fields: {
      name: text(120, 1),
      address,
      timezone: optional({ t: "after", check: "_known_zone", of: { t: "str" } }, "Asia/Singapore"),
      declaration: { t: "model", name: "DeclarationIn" },
    },
  },
  DeclarationIn: {
    forbid: true,
    checks: [],
    fields: {
      in_singapore: { t: "literal", values: [true] },
      terms: { t: "str", max_length: 40 },
      dpa: { t: "str", max_length: 40 },
      officer: { t: "model", name: "OfficerIn" },
    },
  },
  OfficerIn: {
    forbid: true,
    checks: [],
    fields: {
      name: text(100, 1),
      email,
      phone: optional({ t: "str", max_length: 30, pattern: "^(\\+?[0-9][0-9 ()-]{5,28})?$", strip_whitespace: true }, ""),
    },
  },
  DeletionIn: { forbid: true, checks: [], fields: { confirm_name: { t: "str", max_length: 400, strip_whitespace: true } } },
  PeopleIn: {
    forbid: true,
    checks: [],
    fields: { people: { t: "list", min_length: 1, max_length: 50, of: { t: "model", name: "PersonIn" } } },
  },
  PersonIn: {
    forbid: true,
    checks: [],
    fields: {
      email,
      full_name: text(120, 1),
      title: optional(text(120), ""),
      profile_id: optional({ t: "nullable", of: { t: "int" } }, null),
    },
  },
};

export type OrganisationIn = {
  name: string;
  address: string;
  timezone: string;
  declaration: { in_singapore: true; terms: string; dpa: string; officer: { name: string; email: string; phone: string } };
};
export type DeletionIn = { confirm_name: string };
export type PeopleIn = { people: { email: string; full_name: string; title: string; profile_id: number | null }[] };
