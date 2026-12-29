// The built-in answer of IT help, which needs no AI service (closest() of backend/app/ai/chat.py). The
// built-in minutes are in modules/huddles, the built-in summary of tickets in modules/ticket_insight.
import type { Source } from "./prompts.ts";

const CLOSEST_CHARS = 900;

/** The best source, quoted. */
export function closest(sources: readonly Source[], why = "AI answers are off"): string {
  const [best] = sources;
  const label = best.internal ? " (internal, for IT support staff)" : "";
  return `${why}, so here is the closest match, from ${best.ref}, ${best.title}${label}:\n\n${[...best.text].slice(0, CLOSEST_CHARS).join("")}`;
}
