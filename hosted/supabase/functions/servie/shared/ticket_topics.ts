// What kind of topic a label is, and its family (backend/app/ticket_taxonomy.py). In SQL:
// servie.ticket_topic_class(topic, hidden), and "Hide alerts" is `topic <> all (hidden)`.
import values from "../contract/values.json" with { type: "json" };
import type { Db } from "./db.ts";
import { sql } from "./sql.ts";
import { strip } from "./text.ts";

export type TopicClass = "demand" | "fallback" | "context";

export const FALLBACK_APP = "Unspecified";
export const CONTEXT_FAMILY = "Facilities & Alerts";
const FROM_CATEGORY = "(from category)";
const UNMATCHED_FAMILY = "Unclassified";
const OTHER_FAMILY = "Other topics";
const FAMILIES = new Map(Object.entries(values.topic_families).reverse().flatMap(([family, topics]) => topics.map((topic) => [topic, family])));

/** Every topic that is not IT demand: alerts, facilities, and those that a manager excluded. */
export async function hiddenTopics(db: Db): Promise<string[]> {
  const excluded = await db.values<string>(sql`select topic from ticket_exclusions`);
  return [...new Set([...Object.values(values.context_topics), ...excluded])];
}

export function topicClass(topic: string, hidden: readonly string[]): TopicClass {
  if (hidden.includes(topic)) return "context";
  return topic.startsWith("General ") || topic.startsWith("Unclassified") || topic.endsWith(FROM_CATEGORY) ? "fallback" : "demand";
}

export function familyOf(topic: string, hidden: readonly string[]): string {
  const named = FAMILIES.get(topic);
  if (named) return named;
  if (topic.endsWith(FROM_CATEGORY)) {
    const category = strip(topic.slice(0, -FROM_CATEGORY.length)).toLowerCase();
    return values.category_families.find(([prefix]) => category.startsWith(prefix))?.[1] ?? UNMATCHED_FAMILY;
  }
  return topicClass(topic, hidden) === "fallback" ? UNMATCHED_FAMILY : OTHER_FAMILY;
}

export const familyClass = (family: string): TopicClass =>
  family === CONTEXT_FAMILY ? "context" : family === UNMATCHED_FAMILY ? "fallback" : "demand";
