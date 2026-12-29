// What one call may take, and the count of it in the database before it is made (migrations/0050).
// The free plan's 8,000 tokens a minute are for the whole service, in and out together, so a request
// has to be small: the estimate counts a plain character as a third of a token, which is more than
// English takes, and any other character as two.
import type { Again } from "../shared/context.ts";
import { sql } from "../shared/sql.ts";

/** Why there is no answer from the AI service. */
export type Failure =
  /** The operator's switch, or the organisation's. */
  | "off"
  /** Today's part of this organisation, or of the whole service, is used up. */
  | "organisation" | "service"
  /** This minute's part is, or Groq said so itself. */
  | "minute"
  /** It could not be reached, refused, or took too long. */
  | "down"
  /** The text is longer than one request may be. */
  | "too long"
  /** It answered with nothing, with half an answer or with something else. */
  | "unreadable";

export class AiError extends Error {
  constructor(readonly failure: Failure) {
    super(`the AI service: ${failure}`);
  }
}

/** The most that goes into one request and comes back, with the model's own thinking. */
export const TOKENS = { in: 5_000, out: 1_500 } as const;

export function tokensOf(text: string): number {
  let count = 0;
  for (const char of text) count += char.charCodeAt(0) < 0x250 ? 1 / 3 : 2;
  return Math.ceil(count);
}

/** The beginning of a text that takes at most so many tokens. */
export function cutTo(text: string, tokens: number): string {
  let left = tokens, at = 0;
  for (const char of text) {
    left -= char.charCodeAt(0) < 0x250 ? 1 / 3 : 2;
    if (left < 0) return text.slice(0, at);
    at += char.length;
  }
  return text;
}

export async function reserve(again: Again, tokens: number): Promise<string> {
  const { call, refusal } = (await again((db) => db.one<{ call: string; refusal: Failure | null }>(sql`select * from servie.reserve_ai(${tokens})`)))!;
  if (refusal) throw new AiError(refusal);
  return call;
}

export async function settle(again: Again, call: string, tokens: number, notFree = false): Promise<void> {
  await again((db) => db.run(sql`select servie.settle_ai(${call}, ${tokens}, ${notFree})`));
}
