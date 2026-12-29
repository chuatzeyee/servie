// Minutes without an AI service (LocalProvider in backend/app/ai/provider.py): what was said, line by
// line, and the lines that sound like something to do. Also what is left when the service fails.
import { strip } from "../../shared/text.ts";
import type { Minutes } from "../../ai/provider.ts";

// deno-lint-ignore no-control-regex
const LINES = /\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/;
const SPEAKER = /^([A-Za-z .'-]{2,40}):\s*(.+)$/;
const WORD = "[\\p{L}\\p{N}_]";
const TO_DO = new RegExp(`(?<!${WORD})(?:action|to do|follow up|will|by ${WORD}+ \\p{Nd}{1,2})(?!${WORD})`, "iu");
const MAX_ACTIONS = 20, MAX_LENGTH = 500;

function bullet(line: string): string {
  const said = SPEAKER.exec(line);
  return said ? `- **${strip(said[1])}**: ${strip(said[2])}` : `- ${line}`;
}

export function builtIn(text: string, title: string, today: string): Minutes {
  const lines = text.split(LINES).map(strip).filter((line) => line);
  return {
    cleaned: `# Huddle Minutes, ${today}\n\n_${title}_\n\n${lines.map(bullet).join("\n")}\n`,
    actions: lines.filter((line) => TO_DO.test(line)).slice(0, MAX_ACTIONS).map((line) => [...line].slice(0, MAX_LENGTH).join("")),
    model: "local",
  };
}
