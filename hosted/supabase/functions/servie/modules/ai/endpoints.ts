// The setting for the AI service, which only the hosted edition has.
import type { Endpoint } from "../../app.ts";

export const endpoints = {
  "GET /api/ai": { access: [["admin", "view"]], status: 200, path: {}, query: {} },
  "PUT /api/ai": { access: [["admin", "manage"]], status: 200, path: {}, query: {}, body: { json: { t: "model", name: "AiIn" } } },
} satisfies Record<string, Endpoint>;

export const models = {
  AiIn: {
    forbid: true,
    checks: [],
    fields: { on: { t: "bool" }, notice: { t: "default", of: { t: "str", max_length: 40 }, value: "" } },
  },
};
export type AiIn = { on: boolean; notice: string };
