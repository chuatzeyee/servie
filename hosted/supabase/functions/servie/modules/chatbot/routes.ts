// backend/app/routes/chatbot.py
import { type Ai, AiError, openAi, type Question, why } from "../../ai/provider.ts";
import { aiState, NOTICE } from "../../ai/setting.ts";
import type { AskIn } from "../../contract/types.ts";
import { atLeast, type Grants } from "../../shared/access.ts";
import { afterwards, type Again, type Routes } from "../../shared/context.ts";
import type { Db } from "../../shared/db.ts";
import type { Member } from "../../shared/enter.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { ticketWords } from "../../shared/profile.ts";
import { settings } from "../../shared/settings.ts";
import { sql } from "../../shared/sql.ts";
import { figures, maySeeFigures } from "./figures.ts";
import { insights, KEEP_DAYS } from "./insights.ts";
import { IMPORTED, importPart } from "./knowledge.ts";
import { type Card, cards, find, type Found, forModel, names } from "./sources.ts";

const SHOWN_SOURCES = 3;
const ANALYSER_HINT = " For ticket figures, open the Ticket Analyser.";

/** How one question is answered, decided before any answer is written. */
interface Plan {
  ai: Ai;
  asked: Question;
  found: Found[];
  cards: Card[];
  /** The model or the closest source has something to say; otherwise `nothing` is the answer. */
  answers: boolean;
  nothing: string;
  /** The figures tools run after the question's transaction, in others of their own. */
  begin(again: Again): void;
}

async function plan(db: Db, user: Member, access: Grants, body: AskIn, request: Request): Promise<Plan> {
  const s = await settings(db);
  const ai = await openAi(db, request);
  // from the person's access, never from the question
  const full = atLeast(access.tickets, "view");
  const stats = maySeeFigures(access);
  const every = await find(db, body.question, body.history, full, !s.modules_off.includes("tickets"));
  // without the model the reply quotes its source: no ticket for somebody who may not see one
  const found = full || ai.on ? every : every.filter((each) => each.kind !== "ticket");
  let later: Again | undefined;
  const tools = stats && ai.on ? await figures(db, user, () => later!) : undefined;
  return {
    ai, found, asked: { question: body.question, history: body.history, sources: forModel(found), tools }, cards: cards(found, s.ticket_system_url),
    answers: found.length > 0 || tools !== undefined,
    nothing: `I could not find this in the IT knowledge base or past tickets. ${ticketWords(s).no_answer}${stats ? ANALYSER_HINT : ""}`,
    begin(again) { later = again; },
  };
}

const event = (name: string, data: unknown) => new TextEncoder().encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);

/** 'sources' (every source found, with the question's number for feedback), 'delta' pieces of text, then
 * 'done' with the sources that the answer cites, or 'error'. */
async function* told(again: Again, id: number, p: Plan): AsyncGenerator<Uint8Array> {
  yield event("sources", { id, sources: p.cards });
  if (!p.answers) {
    yield event("delta", { text: p.nothing });
    yield event("done", { id, cited: [], matched: false });
    return;
  }
  let answer = "";
  try {
    for await (const text of p.ai.stream(again, p.asked)) {
      answer += text;
      yield event("delta", { text });
    }
    const cited = p.cards.filter((card) => names(card.ref, answer)).map((card) => card.ref);
    // the log keeps the real numbers
    const real = p.found.filter((each) => cited.includes(each.hidden ?? each.ref)).map((each) => each.ref);
    await again((db) => db.run(sql`update chat_questions set cited = ${real.join(",").slice(0, 400)} where id = ${id}`));
    yield event("done", { id, cited, matched: true });
  } catch (error) {
    if (!(error instanceof AiError)) console.error("an answer stopped", error instanceof Error ? error.name : "");
    const said = error instanceof AiError && !answer ? why(error.failure) : "The AI service stopped answering";
    yield event("error", { message: `${said}. Try again${error instanceof AiError && ["organisation", "service"].includes(error.failure) ? " tomorrow" : ""}.` });
  }
}

export const routes: Routes = {
  "GET /api/chatbot/status": async ({ db, access }) => {
    const bases = await db.all<{ knowledge_base: string; n: number }>(sql`select knowledge_base, count(*) as n from kb_articles group by knowledge_base`);
    const { on, available } = await aiState(db);
    return ok({
      articles: bases.reduce((sum, { n }) => sum + n, 0),
      knowledge_bases: Object.fromEntries(bases.map(({ knowledge_base, n }) => [knowledge_base, n])),
      tickets: await db.value(sql`select count(*) from search_passages where kind = 'ticket'`),
      imported_at: await db.value(sql`select value from app_meta where key = ${IMPORTED}`) ?? null,
      can_import: atLeast(access.ask, "manage"),
      import_asks_readers: true,
      servicenow_url: (await settings(db)).ticket_system_url,
      ticket_form: null,  // the self-hosted server's operator can name a form; an organisation here cannot yet
      ai_provider: on && available ? NOTICE.provider : null,  // so that the page can say where a question goes
    });
  },

  "POST /api/chatbot/kb": ({ db, user, body }) => importPart(db, user, body.file, body.open_to_all),

  "POST /api/chatbot/ask": async ({ db, user, access, body, request }) => {
    const p = await plan(db, user, access, body, request);
    if (!p.answers) return ok({ answer: p.nothing, sources: [] });
    return afterwards(async (again) => {
      p.begin(again);
      const { value, failure } = await p.ai.answer(again, p.asked);
      if (value === null) refuse(503, `${why(failure ?? "off")}. Try again shortly.`);
      const named = p.cards.filter((card) => names(card.ref, value));
      return ok({ answer: value, sources: named.length ? named : p.cards.slice(0, SHOWN_SOURCES) });
    });
  },

  "POST /api/chatbot/ask/stream": async ({ db, user, access, body, request }) => {
    const p = await plan(db, user, access, body, request);
    const { id } = await db.insert<{ id: number }>("chat_questions", { user_id: user.id, question: body.question, matched: p.answers });
    await db.run(sql`delete from chat_questions where created_at < ${db.now.toISOString()}::timestamptz - make_interval(days => ${KEEP_DAYS})`);
    return afterwards((again) => {
      p.begin(again);
      return Promise.resolve(new Response(ReadableStream.from(told(again, id, p)), {
        headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", "x-accel-buffering": "no" },
      }));
    });
  },

  /** Helpful (1), not helpful (-1) or cleared (0), on one of your own questions. */
  "POST /api/chatbot/feedback": async ({ db, user, body }) => {
    const changed = await db.run(sql`update chat_questions set rating = ${body.rating} where id = ${body.id} and user_id = ${user.id}`);
    if (!changed) refuse(404, "Question not found");
    return ok({ id: body.id, rating: body.rating });
  },

  "GET /api/chatbot/insights": async ({ db, access, query }) => ok(await insights(db, query.days, atLeast(access.tickets, "view"))),
};
