// The organisation's names as the pages and texts use them (backend/app/org_profile.py).
import values from "../contract/values.json" with { type: "json" };
import type { Db } from "./db.ts";
import { type Settings, settings } from "./settings.ts";

const words = values.org_defaults;

const fill = (text: string, names: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, name) => names[name]);

/** The starter wording about tickets, with the organisation's own names in it. */
export function ticketWords(s: Settings): Record<string, string> {
  const names = { team: s.short_name, recipient: s.weekly_recipient, ...s.dataset_labels };
  return Object.fromEntries(Object.entries(values.ticket_words).map(([key, text]) => [key, fill(text, names)]));
}

export const approver = (s: Settings) => fill(words.approver, { team: s.short_name });

/** How the file name of a ticket summary picture begins. */
export const pictureName = (s: Settings) =>
  `${s.short_name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "it"}_ticket_summary`;

export async function pageWords(db: Db): Promise<Record<string, unknown>> {
  const s = await settings(db);
  const said = ticketWords(s);
  const [heading, note] = s.weekly_recipient ? [said.weekly_heading, said.weekly_note] : ["", ""];
  return {
    dataset_labels: s.dataset_labels,
    storage_label: s.storage_label,
    storage_item: words.storage_item,
    storage_note: words.storage_note,
    storage_title: words.storage_title,
    weekly_heading: heading || s.weekly_label,
    weekly_note: note || `The ${s.weekly_label} always covers both.`,
    picture_name: pictureName(s),
    uploads: said.uploads,
    alerts_reason: said.alerts_reason,
    facilities_reason: said.facilities_reason,
    ...values.page_words,
  };
}

export async function ticketSystem(db: Db): Promise<Record<string, unknown>> {
  const s = await settings(db);
  return {
    name: s.ticket_system_name,
    url: s.ticket_system_url,
    incident_type_field: values.incident_type_field,
    direct_upload: words.direct_upload,
  };
}

/** A name as it reads inside a sentence: "storage device", but "USB". */
export const midSentence = (name: string) => /^.\p{Lu}/u.test(name) ? name : name.charAt(0).toLowerCase() + name.slice(1);
