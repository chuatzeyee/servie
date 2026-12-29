// What kind of ticket, about what, and with which application (backend/app/tickets.py): from the
// description by the organisation's rules, and only without one that fits from the category.
import values from "../../contract/tickets.json" with { type: "json" };
import type { Db } from "../../shared/db.ts";
import { sql } from "../../shared/sql.ts";
import { strip, words } from "../ticket_import/cells.ts";
import { everywhere } from "./pattern/native.ts";
import { PatternError } from "./pattern/parse.ts";
import { Pattern, Purse, readText, type Text } from "./pattern/pattern.ts";

export interface Rule {
  id: number | null;
  kind: string;
  pattern: string;
  label: string;
  priority: number;
}
export interface Compiled {
  topic: [Pattern, Rule][];
  app: [Pattern, Rule][];
}
type Source = [value: string, source: string, rule: Rule | null];

export interface Explanation {
  kind: { value: string; source: string };
  topic: { value: string; source: string; rule: Rule | null };
  application: { value: string; source: string; rule: Rule | null };
}
/** What of a ticket decides its labels. */
export interface Said {
  description: string;
  incident_type: string;
  category: string;
  subcategory: string;
}

export const SOFTWARE_TOPIC = values.software_topic;
export const FALLBACK_APP = "Unspecified";
export const CONTEXT_TOPICS = Object.values(values.context_topics);
const SHIPPED = new Set(values.default_rules.map(([kind, pattern]) => `${kind} ${pattern}`));
export const isShipped = (kind: string, pattern: string): boolean => SHIPPED.has(`${kind} ${pattern}`);

const own = new Purse();
const [ISSUE, ENQUIRY, REQUEST] = [values.issue, values.enquiry, values.request].map((pattern) => new Pattern(pattern, true, own));
const INSTALL = everywhere(values.install, "i");
const STOP = new Set([...values.install_stop, ...values.app_stop_words]);
const GENERIC = new Set(values.install_generic);

/** The patterns that came with Servie, read once for each worker: they are the same for everyone. */
const shipped = new Map<string, Pattern>();

function patternOf(kind: string, pattern: string, purse: Purse): Pattern {
  if (!isShipped(kind, pattern)) return new Pattern(pattern, false, purse);
  if (!shipped.has(pattern)) shipped.set(pattern, new Pattern(pattern, true, own));
  return shipped.get(pattern)!;
}

/** Rules in the order in which they are tried. */
export function compileRules(rules: readonly Rule[], purse = new Purse()): Compiled {
  const sorted = [...rules].sort((a, b) => a.priority - b.priority);
  const of = (kind: string) => sorted.filter((rule) => rule.kind === kind).flatMap((rule): [Pattern, Rule][] => {
    try {
      return [[patternOf(kind, rule.pattern, purse), rule]];
    } catch (problem) {
      if (problem instanceof PatternError) return [];  // one bad rule must not stop the others
      throw problem;
    }
  });
  return { topic: of("topic"), app: of("app") };
}

export const enabledRules = (db: Db): Promise<Rule[]> =>
  db.all<Rule>(sql`select id, kind, pattern, label, priority from ticket_rules where enabled order by id`);
export const compiledRules = async (db: Db): Promise<Compiled> => compileRules(await enabledRules(db));

/** The rules that took too long. */
export const stoppedRules = (compiled: Compiled): Rule[] =>
  [...compiled.topic, ...compiled.app].filter(([pattern]) => pattern.stopped).map(([, rule]) => rule);

const first = (rules: readonly [Pattern, Rule][], text: Text): Rule | null => rules.find(([pattern]) => pattern.isIn(text))?.[1] ?? null;

/** The text for a rule to read: the words put in place of a person are no part of the problem, so none
 * of their letters may match. The length stays, for rules that count characters. */
export const withoutMarks = (text: string): string => text.replace(/\[(name|removed)\]/g, (_, word: string) => `[${"*".repeat(word.length)}]`);

function kindOf(text: Text, incidentType: string): [string, string] {
  const inquiry = strip(incidentType).toLowerCase() === "inquiry/help";
  if (!text.text) return inquiry ? ["Enquiry", "incident-type"] : ["Issue", "default"];
  if (ISSUE.isIn(text)) return ["Issue", "issue-words"];
  if (ENQUIRY.isIn(text)) return ["Enquiry", "enquiry-words"];
  if (inquiry) return ["Enquiry", "incident-type"];
  return REQUEST.isIn(text) ? ["Enquiry", "request-words"] : ["Issue", "default"];
}

/** Whether a category or application says that the ticket is not for IT. */
const namesFacilities = (text: string): boolean => values.context_category_words.facilities.some((word) => text.toLowerCase().includes(word));

function topicOf(text: Text, kind: string, said: Said, compiled: Compiled): Source {
  if (text.text) {
    const rule = first(compiled.topic, text);
    if (rule) return [rule.label, "rule", rule];
    // a known application's name in the text implies a software ticket
    if (first(compiled.app, text)) return [SOFTWARE_TOPIC, "app-implies-software", null];
  }
  const category = [strip(said.category), strip(said.subcategory)].filter(Boolean).join(" / ");
  if (namesFacilities(category)) return [values.context_topics.facilities, "facilities-category", null];
  if (!text.text) return [category ? `${category} (from category)` : "Unclassified (no description)", "no-description", null];
  return category ? [`${category} (from category)`, "category-fallback", null] : [`General ${kind}`, "kind-fallback", null];
}

const titled = (name: string): string => name.replace(/\p{L}+/gu, (word) => word[0].toUpperCase() + word.slice(1).toLowerCase());

/** The name in "install X", guarded against everything that is no name. */
function installed(text: string): string | null {
  const said = INSTALL(text).exec(text)?.[1];
  if (!said) return null;
  const found = words(said.replace(/^[ .,]+|[ .,]+$/g, "")).filter((word) => !/[.,;:]/.test(word));
  while (found.length && STOP.has(found.at(-1)!.toLowerCase())) found.pop();
  while (found.length && STOP.has(found[0].toLowerCase())) found.shift();
  const name = found.join(" ");
  if (!name || GENERIC.has(name.toLowerCase()) || found.every((word) => STOP.has(word.toLowerCase()))) return null;
  if (name.length < 3 || name.length > 36 || !/[A-Za-z]{3,}/.test(name)) return null;
  return name === name.toLowerCase() ? titled(name) : name;
}

/** The application of a ticket on this topic; none on the topics that are not IT demand. */
export function applicationOf(text: Text, topic: string, compiled: Compiled): Source {
  if (!text.text || CONTEXT_TOPICS.includes(topic)) return ["", "none", null];
  const rule = first(compiled.app, text);
  if (rule) return [rule.label, "rule", rule];
  if (topic !== SOFTWARE_TOPIC) return ["", "none", null];
  const name = installed(text.text);
  return name ? [name, "install-phrase", null] : [FALLBACK_APP, "unspecified", null];
}

export const ruleText = (description: string): Text => readText(withoutMarks(strip(description)));

export function explain(said: Said, compiled: Compiled, text = ruleText(said.description)): Explanation {
  // the texts of alerts mention e-mail and devices, so their category decides
  if (values.context_category_words.alerts.includes(strip(said.category).toLowerCase())) {
    const source = "monitoring-alert";
    return {
      kind: { value: "Issue", source },
      topic: { value: values.context_topics.alerts, source, rule: null },
      application: { value: "", source: "none", rule: null },
    };
  }
  const [kind, kindSource] = kindOf(text, said.incident_type);
  let topic = topicOf(text, kind, said, compiled);
  let app = applicationOf(text, topic[0], compiled);
  if (namesFacilities(app[0])) {
    // a rule that somebody added may name a system of the building, which is no software of IT
    if (topic[0] === SOFTWARE_TOPIC) topic = [values.context_topics.facilities, "facilities-category", app[2]];
    app = ["", "none", null];
  }
  return {
    kind: { value: kind, source: kindSource },
    topic: { value: topic[0], source: topic[1], rule: topic[2] },
    application: { value: app[0], source: app[1], rule: app[2] },
  };
}
