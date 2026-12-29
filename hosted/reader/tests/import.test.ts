// Sending a file when answers get lost.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Call, Declined, importFile, inspectFile } from "../import.ts";
import { Refused } from "../limits.ts";

const file = (text: string, name = "a.csv") => ({ name, bytes: new TextEncoder().encode(text) });
const ok = (data: unknown) => ({ status: 200, body: { success: true, data, error: null } });
const mapping = JSON.stringify({ number: "ID", description: "Subject", caller: "Who" });
const waits = [1, 1, 1];

/** A function that takes everything, and loses the answers that `lose` names. */
function made(lose: (path: string, time: number) => boolean) {
  const calls: { path: string; body: any }[] = [], times = new Map<string, number>();
  const call: Call = (path, body) => {
    const time = (times.get(path) ?? 0) + 1;
    times.set(path, time);
    calls.push({ path, body });
    if (lose(path, time)) return time % 2 ? Promise.reject(new Error("network")) : Promise.resolve({ status: 546, body: { code: "WORKER_LIMIT" } });
    if (path.endsWith("/start")) return Promise.resolve(ok({ id: (body as { id: string }).id, part_rows: 2, sheets: [{ sheet: 0, columns: [0, 1, 2], people: [2] }] }));
    return Promise.resolve(path.endsWith("/finish") ? { status: 201, body: { data: "receipt" } } : ok({}));
  };
  return { call, calls };
}
const FIVE = "ID,Subject,Who\n1,a,Ann\n2,b,\n3,c,Bo\n4,d,Ann\n5,e,Cy\nnote,,\n";

test("a call without an answer is sent again with the same content", async () => {
  const { call, calls } = made((_, time) => time < 3);
  const seen: number[] = [];
  const answer = await importFile(call, file(FIVE), { system: "other", mapping }, { waits, progress: (sent) => seen.push(sent) });
  assert.deepEqual([answer.status, answer.body.data, seen], [201, "receipt", [2, 4, 5]]);
  const starts = calls.filter(({ path }) => path.endsWith("/start"));
  assert.equal(starts.length, 3);
  assert.equal(new Set(starts.map(({ body }) => JSON.stringify(body))).size, 1);
  assert.deepEqual([starts[0].body.skipped, starts[0].body.sheets[0].rows], [1, 5]);
  const parts = calls.filter(({ path }) => path.includes("/parts/"));
  assert.deepEqual(parts[0].body, { sheet: 0, rows: [["1", "a", "Ann"], ["2", "b", ""]], names: ["Ann", "Bo", "Cy"] });
  assert.equal(new Set(parts.map(({ path }) => path)).size, 3);
});

test("a refusal is not sent again, and lost for good is an error", async () => {
  const refusing: Call = () => Promise.resolve({ status: 422, body: { detail: "no" } });
  await assert.rejects(importFile(refusing, file(FIVE), { mapping }, { waits }), (problem) => problem instanceof Declined && problem.answer.body.detail === "no");
  const { call } = made(() => true);
  await assert.rejects(inspectFile(call, file(FIVE), "other", { waits: [1] }), Declined);
});

test("what is too large or no spreadsheet is never read", async () => {
  const { call, calls } = made(() => false);
  const large = { name: "a.xlsx", bytes: new Uint8Array(30 * 1024 * 1024 + 1) };
  await assert.rejects(importFile(call, large, {}), (problem) => problem instanceof Refused && problem.status === 413);
  await assert.rejects(importFile(call, file(FIVE), {}), Refused);
  await assert.rejects(inspectFile(call, file(FIVE, "a.pdf"), "other"), Refused);
  assert.equal(calls.length, 0);
});

test("a part ends early when its rows hold much text", async () => {
  const { call, calls } = made(() => false);
  await importFile(call, file(`ID,Subject,Who\n1,${"x".repeat(32_000)},\n`.concat(...Array.from({ length: 30 }, (_, n) => `${n},${"y".repeat(32_000)},\n`))), { mapping });
  const sizes = calls.filter(({ path }) => path.includes("/parts/")).map(({ body }) => JSON.stringify(body).length);
  assert.ok(sizes.every((size) => size < 1_000_000));
});
