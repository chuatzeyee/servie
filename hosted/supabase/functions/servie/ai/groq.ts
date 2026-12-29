// Groq's OpenAI-compatible API, on its free plan (hosted/README.md has the limits and the data terms).
// The address is a constant: no setting can point the function at another host, and a local stack only
// ever calls its own stand-in (local/gateway/groq.ts). Nothing that Groq says in an error is read or
// logged: it could repeat the request, or the key.
import type { Again } from "../shared/context.ts";
import { groqKey, projectUrl, testing } from "../shared/env.ts";
import { AiError, reserve, settle, TOKENS, tokensOf } from "./budget.ts";

const URL_ = "https://api.groq.com/openai/v1/chat/completions";
export const MODEL = "openai/gpt-oss-120b";
/** The free plan's tokens a minute for this model. An answer that names a larger limit, or none, is
 * from an account that could be charged: the AI then goes off for everybody. */
const FREE_TOKENS_PER_MINUTE = 8_000;
const LIMIT_MS = 60_000;
const WHOLE: unknown[] = [undefined, null, "", "stop", "tool_calls"];

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}
export type Message =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };
export type Extra = { response_format?: unknown; tools?: unknown[]; tool_choice?: "none" };
export interface Reply {
  content: string;
  tool_calls: ToolCall[];
}

/** One request's way to the service: all of its calls end by the same moment. */
export class Line {
  private readonly signal: AbortSignal;
  private readonly address: string;

  constructor(private readonly again: Again, request: Request) {
    // a test names the replies that it has left at the stand-in, and may shorten the wait
    const [id, limit] = (testing && request.headers.get("x-servie-test-ai") || "none").split(" ");
    this.address = testing ? `${projectUrl}/stand-in/groq/${encodeURIComponent(id)}/chat/completions` : URL_;
    this.signal = AbortSignal.timeout(testing && Number(limit) || LIMIT_MS);
  }

  private async open(messages: Message[], extra: Extra, stream: boolean): Promise<{ answer: Response; call: string }> {
    if (this.signal.aborted) throw new AiError("down");
    const call = await reserve(this.again, tokensOf(JSON.stringify(messages) + JSON.stringify(extra)) + TOKENS.out);
    let answer: Response;
    try {
      answer = await fetch(this.address, {
        method: "POST",
        headers: { authorization: `Bearer ${groqKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: MODEL, messages, ...extra, reasoning_effort: "low", include_reasoning: false, max_completion_tokens: TOKENS.out,
          ...(stream ? { stream: true, stream_options: { include_usage: true } } : {}),
        }),
        redirect: "error",
        signal: this.signal,
      });
    } catch {
      throw new AiError("down");  // it may have been counted there: the call stays spent
    }
    if (!answer.ok) {
      await answer.body?.cancel().catch(() => {});
      // refused: nothing was used, but the call itself still counts
      await settle(this.again, call, 0);
      throw new AiError(answer.status === 429 ? "minute" : "down");
    }
    if (!onFreePlan(answer.headers)) {
      await answer.body?.cancel().catch(() => {});
      await settle(this.again, call, TOKENS.in + TOKENS.out, true);
      console.error("the AI service's account is not on the free plan: AI is switched off");
      throw new AiError("off");
    }
    return { answer, call };
  }

  /** The whole reply. */
  async ask(messages: Message[], extra: Extra = {}): Promise<Reply> {
    const { answer, call } = await this.open(messages, extra, false);
    const body = await answer.json().catch(() => {
      throw new AiError(this.signal.aborted ? "down" : "unreadable");
    });
    const used = usedBy(body);
    if (used) await settle(this.again, call, used);
    const choice = body?.choices?.[0];
    const said = choice?.message?.content;
    const calls = Array.isArray(choice?.message?.tool_calls) ? choice.message.tool_calls as ToolCall[] : [];
    if (body?.error || !WHOLE.includes(choice?.finish_reason) || !(calls.length || (typeof said === "string" && said.trim()))) {
      throw new AiError("unreadable");
    }
    return { content: typeof said === "string" ? said : "", tool_calls: calls };
  }

  /** The reply in pieces, as it is written. Throws, also after some pieces, when it stops early. */
  async *stream(messages: Message[]): AsyncGenerator<string> {
    const { answer, call } = await this.open(messages, {}, true);
    let used = 0, ended = false, written = false;
    try {
      for await (const data of events(answer.body!)) {
        if (data === "[DONE]") {
          ended = true;
          break;
        }
        const event = parsed(data);
        used = usedBy(event) || used;
        const choice = event.choices?.[0];
        if (event.error || !WHOLE.includes(choice?.finish_reason)) throw new AiError("unreadable");
        ended ||= Boolean(choice?.finish_reason);
        const piece = choice?.delta?.content;
        if (typeof piece === "string" && piece) {
          written ||= Boolean(piece.trim());
          yield piece;
        }
      }
    } catch (error) {
      throw error instanceof AiError ? error : new AiError("down");
    } finally {
      if (used) await settle(this.again, call, used);
    }
    if (!written || !ended) throw new AiError("unreadable");
  }
}

function onFreePlan(headers: Headers): boolean {
  const limit = Number(headers.get("x-ratelimit-limit-tokens")?.trim() || NaN);
  return limit > 0 && limit <= FREE_TOKENS_PER_MINUTE;
}

// deno-lint-ignore no-explicit-any
function usedBy(body: any): number {
  const total = (body?.usage ?? body?.x_groq?.usage)?.total_tokens;
  return Number.isInteger(total) && total > 0 ? Math.min(total, 1_000_000) : 0;
}

// deno-lint-ignore no-explicit-any
function parsed(data: string): any {
  try {
    const event = JSON.parse(data);
    if (event && typeof event === "object") return event;
  } catch { /* below */ }
  throw new AiError("unreadable");
}

/** The data of each server-sent event. */
async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  let rest = "";
  for await (const text of body.pipeThrough(new TextDecoderStream())) {
    const lines = (rest + text).split("\n");
    rest = lines.pop()!;
    for (const line of lines) if (line.startsWith("data:")) yield line.slice(5).trim();
  }
  if (rest.startsWith("data:")) yield rest.slice(5).trim();
}
