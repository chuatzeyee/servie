// The one way to the AI service, for every module. Each method answers in any case: with what the
// service wrote, or with the built-in version, and says which.
//
//   const ai = await openAi(db, request);              // in the request's transaction
//   return afterwards(async (again) => {               // never call the service inside one
//     const { by, value } = await ai.summary(again, digest, builtIn, source);
//
// minutes() alone is a function of its own that answers null, as modules/huddles has its built-in version.
// `by` is "groq" or "local". With `failure` the service was asked for, and that is why it did not write;
// without, the AI is off here (`ai.on`). What is sent is made smaller and rid of people first
// (redact.ts), and every call is counted before it is made (budget.ts).
import type { Again } from "../shared/context.ts";
import type { Db } from "../shared/db.ts";
import { ticketWords } from "../shared/profile.ts";
import { settings } from "../shared/settings.ts";
import { sql } from "../shared/sql.ts";
import { AiError, cutTo, type Failure, TOKENS, tokensOf } from "./budget.ts";
import { type Extra, Line, type Message } from "./groq.ts";
import * as local from "./local.ts";
import {
  answerPrompt, LABELS_FORMAT, labelsPrompt, MINUTES_FORMAT, minutesPrompt, type Names, noStats, type Source, summaryPrompt, type Ticket, type Turn,
} from "./prompts.ts";
import { Redactor, whole } from "./redact.ts";
import { aiState } from "./setting.ts";

export { AiError, type Failure } from "./budget.ts";
export type { Source, Ticket, Turn } from "./prompts.ts";

export type By = "groq" | "local";
export interface Written<T> {
  by: By;
  value: T;
  failure?: Failure;
}
export interface Label {
  id: number;
  kind: "Issue" | "Enquiry";
  topic: string;
  application: string;
}
export interface Minutes {
  /** The minutes, in Markdown. */
  cleaned: string;
  actions: string[];
  /** Who wrote them. */
  model: string;
}
/** What the model may look up while it answers. `run` checks the caller's rights itself. */
export interface Tools {
  specs: { name: string; description: string; parameters: unknown }[];
  /** Added to the rules: how to use them. */
  brief: string;
  run(name: string, args: unknown): Promise<unknown>;
}
export interface Question {
  question: string;
  history: readonly Turn[];
  /** Best first, and only what the person asking may read. */
  sources: readonly Source[];
  tools?: Tools;
}

/** The most tickets that labels() takes at once: more would not fit the minute's allowance. */
export const LABELS_AT_ONCE = 12;
const DESCRIPTION_CHARS = 500;
const HISTORY_TOKENS = 500;
const TURN_TOKENS = 250;
const TOOL_ROUNDS = 4;
/** What a tool may answer, in characters of JSON. Tools make their lists fit it themselves. */
export const TOOL_CHARS = 3_000;
const SOURCE_TOKENS = 3_300;
const SOURCE_TOKENS_WITH_TOOLS = 1_000;
const LEAST_SOURCE = 60;
const WORDS: Partial<Record<Failure, string>> = {
  organisation: "Today's AI answers are used up", service: "Today's AI answers are used up", minute: "The AI service is busy",
};
const LINK = /https?:\/\/[^\s<>()[\]]+/gi;
const linksOf = (text: string) => (text.match(LINK) ?? []).map((link) => link.replace(/[.,;:!?'"]+$/, ""));

const failureOf = (error: unknown): Failure => {
  if (error instanceof AiError) return error.failure;
  throw error;
};

/** Why there is no answer, for people. */
export const why = (failure: Failure): string => WORDS[failure] ?? "The AI service did not answer";

export async function openAi(db: Db, request: Request): Promise<Ai> {
  const state = await aiState(db);
  const s = await settings(db);
  const words = ticketWords(s);
  const names: Names = {
    org: s.org_name, team: s.short_name, ticketSystem: s.ticket_system_name, getHelp: words.get_help, exampleArticle: words.example_article,
  };
  const on = state.on && state.available;
  const people = on ? await db.values<string>(sql`select full_name from users`) : [];
  return new Ai(on, names, people, request);
}

/** The minutes of a huddle, or null when the service is off or did not answer: the caller then writes them
 * itself. Call it after the request's transaction. */
export async function minutes(text: string, { title, again, request }: { title: string; again: Again; request: Request }): Promise<Minutes | null> {
  const ai = await again((db) => openAi(db, request));
  const { value, failure } = await ai.minutes(again, text, title);
  if (failure) console.warn("AI minutes failed, using the built-in version:", failure);
  return value;
}

export class Ai {
  private line?: Line;

  constructor(readonly on: boolean, private readonly names: Names, private readonly people: string[], private readonly request: Request) {}

  /** One for the request, so that its time limit covers all of its calls. */
  private to(again: Again): Line {
    return this.line ??= new Line(again, this.request);
  }

  private async write<T>(builtIn: () => T, work: () => Promise<T>): Promise<Written<T>> {
    if (!this.on) return { by: "local", value: builtIn() };
    try {
      return { by: "groq", value: await work() };
    } catch (error) {
      return { by: "local", value: builtIn(), failure: failureOf(error) };
    }
  }

  private async json(again: Again, messages: Message[], extra: Extra): Promise<unknown> {
    if (tokensOf(JSON.stringify(messages)) > TOKENS.in) throw new AiError("too long");
    const { content } = await this.to(again).ask(messages, extra);
    try {
      return JSON.parse(content);
    } catch {
      throw new AiError("unreadable");
    }
  }

  /** Notes or a transcript as minutes, with the action items in them. Null when the service is off or did not answer. */
  async minutes(again: Again, transcript: string, context: string): Promise<Written<Minutes | null>> {
    return await this.write<Minutes | null>(() => null, async () => {
      const people = new Redactor(this.people, true);
      people.read(transcript);
      const said = await this.json(again, minutesPrompt(this.names, people.hide(transcript), people.hide(context)), { response_format: MINUTES_FORMAT }) as { minutes: string; actions: unknown[] };
      if (typeof said?.minutes !== "string" || !said.minutes.trim() || !Array.isArray(said.actions)) throw new AiError("unreadable");
      const actions = said.actions.map((item) => people.restore(String(item)).trim()).filter(Boolean);
      return { model: "groq", cleaned: people.restore(said.minutes).trim(), actions: actions.slice(0, 20).map((item) => [...item].slice(0, 500).join("")) };
    });
  }

  /** A kind, a topic and an application for tickets that no rule labelled. The built-in version labels none. */
  labels(again: Again, tickets: readonly Ticket[], topics: readonly string[]): Promise<Written<Label[]>> {
    if (tickets.length > LABELS_AT_ONCE) throw new Error(`labels() takes ${LABELS_AT_ONCE} tickets at once`);
    return this.write<Label[]>(() => [], async () => {
      if (!tickets.length) return [];
      const people = new Redactor(this.people);
      const sent = tickets.map(({ id, description }) => ({ id, description: people.hide(description).slice(0, DESCRIPTION_CHARS) }));
      const said = await this.json(again, labelsPrompt(this.names, sent, topics), { response_format: LABELS_FORMAT }) as { labels: Label[] };
      if (!Array.isArray(said?.labels)) throw new AiError("unreadable");
      const known = new Set(tickets.map(({ id }) => id));
      return said.labels.flatMap((label) => {
        const topic = String(label?.topic ?? "").trim().slice(0, 160);
        // a topic with a person in it is no topic
        if (!known.delete(label?.id) || !["Issue", "Enquiry"].includes(label.kind) || !topic || people.restore(topic) !== topic) return [];
        return [{ id: label.id, kind: label.kind, topic, application: String(label.application ?? "").trim().slice(0, 160) }];
      });
    });
  }

  /** An analysis of the digest of a period's tickets; the built-in version is the caller's own short summary. */
  summary(again: Again, digest: string, builtIn: string, source: string): Promise<Written<string>> {
    return this.write(() => builtIn, async () => {
      const people = new Redactor(this.people);
      const { content } = await this.to(again).ask(summaryPrompt(this.names, cutTo(people.hide(digest), TOKENS.in - 500), source));
      return people.restore(content).trim();
    });
  }

  /** The closest source, quoted: never another person's ticket, nor steps for support staff only. Null
   * when there is nothing to quote. */
  private quote({ sources }: Question, failure: Failure): string | null {
    const quotable = sources.filter((source) => !source.private && !source.internal);
    return quotable.length ? `${local.closest(quotable, why(failure))} [${quotable[0].ref}]` : null;
  }

  private prepare(asked: Question): { messages: Message[]; people: Redactor; clean: (text: string) => string } {
    const people = new Redactor(this.people);
    for (const text of [asked.question, ...asked.history.map((turn) => turn.content), ...asked.sources.map((source) => source.text)]) people.read(text);
    let left: number = asked.tools ? SOURCE_TOKENS_WITH_TOOLS : SOURCE_TOKENS;
    const sources = asked.sources.flatMap((source) => {
      if (left < LEAST_SOURCE) return [];
      const text = cutTo(people.hide(source.text), left);
      left -= tokensOf(text);
      return [{ ...source, title: people.hide(source.title), text }];
    });
    let turns = HISTORY_TOKENS;
    const history = [...asked.history].reverse().flatMap((turn) => {
      const content = cutTo(people.hide(turn.content), Math.min(TURN_TOKENS, turns));
      turns -= tokensOf(content);
      return content.trim() ? [{ role: turn.role, content }] : [];
    }).reverse();
    const question = people.hide(asked.question);
    // An answer passes on only the addresses that the person typed or that stand in an article: a
    // ticket can be written by anybody, and a model can be talked into making one up.
    const known = new Set([question, ...sources.filter((source) => source.article).map((source) => source.text)].flatMap(linksOf));
    const clean = (text: string) => people.restore(text.replace(LINK, (link) => linksOf(link).every((each) => known.has(each)) ? link : "[link removed]"));
    return { messages: answerPrompt(this.names, question, history, sources, asked.tools?.brief ?? noStats(this.names)), people, clean };
  }

  private async ask(again: Again, asked: Question): Promise<string> {
    const { messages, people, clean } = this.prepare(asked);
    const line = this.to(again);
    if (!asked.tools) return clean((await line.ask(messages)).content).trim();
    const { specs, run } = asked.tools;
    const tools = specs.map((each) => ({ type: "function", function: each }));
    for (let round = 1; round <= TOOL_ROUNDS; round += 1) {
      // the last round may not look anything up: the model must answer
      const { content, tool_calls } = await line.ask(messages, { tools, ...(round === TOOL_ROUNDS ? { tool_choice: "none" as const } : {}) });
      if (!tool_calls.length) return clean(content).trim();
      const calls = tool_calls.slice(0, 3).map(({ id, function: called }) => ({
        id: String(id), type: "function" as const, function: { name: String(called?.name), arguments: String(called?.arguments ?? "") },
      }));
      messages.push({ role: "assistant", content: content || null, tool_calls: calls });
      for (const { id, function: called } of calls) {
        messages.push({ role: "tool", tool_call_id: id, content: people.hide(await result(called, people, run)) });
      }
    }
    throw new AiError("unreadable");
  }

  /** An answer from the sources. Null when the service did not answer and nothing may be quoted. */
  async answer(again: Again, asked: Question): Promise<Written<string | null>> {
    if (!this.on) return { by: "local", value: asked.sources.length ? local.closest(asked.sources) : null };
    try {
      return { by: "groq", value: await this.ask(again, asked) };
    } catch (error) {
      const failure = failureOf(error);
      return { by: "local", value: this.quote(asked, failure), failure };
    }
  }

  /** The same in pieces, as it is written. An answer that needed tools comes in one. Throws an AiError
   * when it stopped part-way, or when nothing may be quoted instead. */
  async *stream(again: Again, asked: Question): AsyncGenerator<string> {
    if (!this.on || asked.tools) {
      const { value, failure } = await this.answer(again, asked);
      if (value === null) throw new AiError(failure ?? "off");
      yield value;
      return;
    }
    let begun = false;
    try {
      const { messages, clean } = this.prepare(asked);
      for await (const piece of whole(this.to(again).stream(messages), clean)) {
        begun ||= Boolean(piece.trim());
        yield piece;
      }
    } catch (error) {
      const failure = failureOf(error);
      const instead = begun ? null : this.quote(asked, failure);
      if (instead === null) throw error;
      yield instead;
    }
  }
}

async function result(called: { name: string; arguments: string }, people: Redactor, run: Tools["run"]): Promise<string> {
  let args: unknown;
  try {
    args = called.arguments ? JSON.parse(people.restore(called.arguments)) : {};
  } catch {
    return JSON.stringify({ error: "arguments were not valid JSON" });
  }
  const text = JSON.stringify(await run(called.name, args));
  return text.length <= TOOL_CHARS ? text : `${text.slice(0, TOOL_CHARS)} [truncated]`;
}
