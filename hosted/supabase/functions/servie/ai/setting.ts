// Whether an organisation uses the AI service. Off until one of its administrators has read the notice
// and turned it on; a notice that says something else needs a new yes.
import type { Db } from "../shared/db.ts";
import { groqKey } from "../shared/env.ts";
import { sql } from "../shared/sql.ts";
import { MODEL } from "./groq.ts";

const KEY = "ai";

/** Change `version` with any change of what is sent, to whom, or what they keep. */
export const NOTICE = {
  version: "2026-12-28",
  provider: "Groq",
  model: MODEL,
  place: "United States",
  terms: "https://console.groq.com/docs/legal/services-agreement",
  data: "https://console.groq.com/docs/your-data",
  sent: [
    "IT help: the question, the last few turns of the conversation, and the parts of knowledge articles and resolved tickets that match it",
    "Ticket figures asked for in IT help: the figures and, for a list of tickets, their numbers, topics and descriptions",
    "Huddle minutes: the notes or transcript that are to be tidied",
    "Ticket labels: the descriptions of the tickets that no rule could label",
    "Ticket analysis: the figures of the period",
  ],
  removed: "E-mail addresses, phone numbers and names are replaced before anything is sent, and put back into the answer here. "
    + "Names are found by your list of people and by where they stand, such as after a greeting, so the name of somebody else in the middle of a sentence can remain.",
  kept: "Groq says that it does not train models on what is sent and by default does not keep it. "
    + "It may keep it for up to 30 days to look into a fault or misuse.",
} as const;

export interface State {
  /** The operator offers it: a key, and the switch. */
  available: boolean;
  /** This organisation's own choice. */
  on: boolean;
  calls: number;
  calls_per_day: number;
}

export async function aiState(db: Db): Promise<State> {
  const service = (await db.one<{ available: boolean; calls: number; calls_per_day: number }>(sql`select * from servie.ai_state()`))!;
  const chosen = await db.value<string>(sql`select value from app_settings where key = ${KEY}`);
  return { ...service, available: service.available && groqKey !== "", on: chosen === JSON.stringify(NOTICE.version) };
}

/** The version of the notice that was agreed to is what is stored. */
export async function setAi(db: Db, on: boolean): Promise<void> {
  await db.run(sql`insert into app_settings (key, value) values (${KEY}, ${JSON.stringify(on ? NOTICE.version : null)})
                   on conflict (org_id, key) do update set value = excluded.value`);
}
