// Runs the AI provider outside the function, for what no endpoint shows by itself (ai_help.py starts
// it). Reads jobs from the standard input: [{"do", "args", "script", "org", "on", "people"}].
import { Ai, LABELS_AT_ONCE } from "../supabase/functions/servie/ai/provider.ts";
import { Redactor, whole } from "../supabase/functions/servie/ai/redact.ts";
import type { Again } from "../supabase/functions/servie/shared/context.ts";
import { transaction } from "../supabase/functions/servie/shared/db.ts";
import { sql } from "../supabase/functions/servie/shared/sql.ts";

const NAMES = { org: "Example Ltd", team: "IT", ticketSystem: "", getHelp: "raising a ticket", exampleArticle: "KB0000001" };

// deno-lint-ignore no-explicit-any
async function run(job: any): Promise<unknown> {
  const again: Again = (work) => transaction(new Date(), async (db) => {
    await db.run(sql`select set_config('servie.org_id', ${job.org}, true)`);
    return await work(db);
  });
  const request = new Request("http://127.0.0.1/", { headers: { "x-servie-test-ai": job.script ?? "none" } });
  const ai = new Ai(job.on ?? true, NAMES, job.people ?? [], request);
  switch (job.do) {
    case "minutes": return await ai.minutes(again, job.args[0], job.args[1]);
    case "labels": return await ai.labels(again, job.args[0], job.args[1]);
    case "summary": return await ai.summary(again, job.args[0], job.args[1], job.args[2]);
    case "answer": return await ai.answer(again, job.args[0]);
    case "at once": return LABELS_AT_ONCE;
    case "hide": {
      const people = new Redactor(job.people ?? [], job.speakers ?? false);
      for (const text of job.args) people.read(text);
      const hidden = job.args.map((text: string) => people.hide(text));
      return { hidden, restored: hidden.map((text: string) => people.restore(text)) };
    }
    case "whole": {
      const pieces = [];
      for await (const piece of whole(ReadableStream.from(job.args as string[]), (text) => text)) pieces.push(piece);
      return pieces;
    }
  }
}

const done = [];
for (const job of JSON.parse(await new Response(Deno.stdin.readable).text())) {
  done.push(await run(job).catch((error) => ({ error: String(error) })));
}
console.log(JSON.stringify(done));
Deno.exit(0);
