// People in ticket data are numbers, never names (backend/app/ticket_people.py). A name becomes a UIN in
// the database, with a secret that only it knows (migration 0030); the free text is cleaned here.
import values from "../../contract/tickets.json" with { type: "json" };
import type { Db } from "../../shared/db.ts";
import { sql } from "../../shared/sql.ts";
import { strip } from "../ticket_import/cells.ts";
import { casefold } from "../ticket_rules/pattern/letters.ts";
import { everywhere } from "../ticket_rules/pattern/native.ts";

export const NAME = "[name]";
export const REMOVED = "[removed]";
const UIN = /^UIN-\p{Nd}{10}$/u;
const WORD = everywhere(values.people.word, "i");
const BRACKETS = /\([^)]*\)/g;
/** Name parts that are also everyday or IT words. */
const ORDINARY = new Set(values.people.ordinary);
const MOST_WORDS = values.people.most_words;
const PERSONAL = [values.people.email, ...values.people.personal_data].map((pattern) => everywhere(pattern));
const ACCOUNT = everywhere(values.people.account);
const AROUND_NAMES = values.people.around_names.map((pattern) => everywhere(pattern));

const wordsIn = (text: string) => text.match(WORD(text));

/** One spelling for each person: no case, spacing, punctuation or bracketed suffix. */
export function normalised(name: string): string {
  const plain = (wordsIn(casefold(name.replace(BRACKETS, " "))) ?? []).join(" ");
  return plain || casefold(strip(name));
}

export const isName = (value: string): boolean => strip(value) !== "" && !UIN.test(strip(value));

export interface Person {
  uin: string;
  words: number;
  first_word: number;
}

/** The UIN of each of these names, by the name as it is written; a blank and a UIN stay themselves. Nobody can
 * look for the name behind a UIN that came without one, so it has no words. */
export async function uinsOf(db: Db, names: readonly string[]): Promise<{ of: (name: string) => string; people: Person[] }> {
  const plain = new Map([...new Set(names)].filter(isName).map((name) => [name, normalised(name)]));
  const wanted = [...new Set(plain.values())];
  const people = wanted.length ? await db.all<Person>(sql`select uin, words, first_word from servie.ticket_uins(${wanted})`) : [];
  const uins = new Map(wanted.map((name, i) => [name, people[i].uin]));
  const given = [...new Set(names.map(strip))].filter((name) => UIN.test(name));
  people.push(...given.map((uin) => ({ uin, words: 0, first_word: 0 })));
  return { of: (name) => isName(name) ? uins.get(plain.get(name)!)! : strip(name), people };
}

interface Word {
  text: string;
  plain: string;
  from: number;
  to: number;
  /** Whether it stands close behind the word before it. */
  joined: boolean;
}

function wordsOf(text: string): Word[] {
  let last = -10;
  return Array.from(text.matchAll(WORD(text)), (match) => {
    const from = match.index, gap = text.slice(last, from), word = match[0];
    const joined = last >= 0 && gap.length <= 6 && [...gap].length <= 3 && !gap.includes("\n");
    last = from + word.length;
    return { text: word, plain: casefold(word), from, to: last, joined };
  });
}

const personal = (text: string): string => PERSONAL.reduce((all, pattern) => all.replace(pattern(all), REMOVED), text);

/** Takes people out of ticket texts. `names` are the names at hand, those of the whole file. */
export class TextCleaner {
  private readonly people: Set<string>;
  /** The first words of their names: only there can one begin. */
  private readonly firsts = new Set<string>();
  private readonly words: Set<string>;
  private readonly read = new Map<string, { text: string; words: Word[] }>();

  constructor(names: Iterable<string>) {
    this.people = new Set();
    for (const name of names) if (isName(name)) this.add(normalised(name));
    this.words = new Set([...this.people].flatMap((person) => person.split(" ")).filter((word) => [...word].length > 1));
  }

  private add(person: string): void {
    this.people.add(person);
    this.firsts.add(person.split(" ", 1)[0]);
  }

  /** Looks up which names in these texts are those of people seen before; `clean` takes only these texts. */
  async prepare(db: Db, texts: Iterable<string>): Promise<void> {
    const runs = new Set<string>();
    for (const raw of new Set(texts)) {
      if (!strip(raw)) continue;
      const text = personal(raw), words = wordsOf(text);
      this.read.set(raw, { text, words });
      for (let i = 0; i < words.length;) {
        let end = i + 1;
        while (end < words.length && words[end].joined) end += 1;
        if (end - i > 1) runs.add(words.slice(i, end).map((word) => word.plain).join(" "));
        i = end;
      }
    }
    if (!runs.size) return;
    const known = await db.value<string[]>(sql`select servie.known_ticket_people(${[...runs]})`);
    for (const person of known ?? []) this.add(person);
  }

  clean(raw: string, own: readonly string[] = []): string {
    const read = this.read.get(raw);
    if (!read) return raw;
    let text = this.withoutFullNames(read.text, read.words);
    text = text.replace(ACCOUNT(text), `$1${REMOVED}`);
    for (const pattern of AROUND_NAMES) text = text.replace(pattern(text), `$1${NAME}`);
    return withoutParts(text, own);
  }

  /** Every full name of a known person, and any run of two or more capitalised name words (a name
   * shortened or in another order). */
  private withoutFullNames(text: string, words: readonly Word[]): string {
    let out = "", at = 0;
    for (let i = 0; i < words.length;) {
      const count = this.fullAt(words, i) || this.runAt(words, i);
      if (count) {
        out += text.slice(at, words[i].from) + NAME;
        at = words[i + count - 1].to;
      }
      i += count || 1;
    }
    return out + text.slice(at);
  }

  private fullAt(words: readonly Word[], i: number): number {
    if (!this.firsts.has(words[i].plain)) return 0;
    let reach = 1;
    while (reach < MOST_WORDS && words[i + reach]?.joined) reach += 1;
    for (let count = reach; count > 1; count -= 1) {
      if (this.people.has(words.slice(i, i + count).map((word) => word.plain).join(" "))) return count;
    }
    return 0;
  }

  private runAt(words: readonly Word[], i: number): number {
    let count = 0;
    for (; i + count < words.length; count += 1) {
      const word = words[i + count];
      if (!this.words.has(word.plain) || !/^\p{Uppercase}/u.test(word.text) || (count > 0 && !word.joined)) break;
    }
    return count > 1 && words.slice(i, i + count).some((word) => !ORDINARY.has(word.plain)) ? count : 0;
  }
}

/** A first or last name on its own, of the people on this ticket. */
function withoutParts(text: string, own: readonly string[]): string {
  const parts = new Set(own.filter(isName).flatMap((name) => normalised(name).split(" ")).filter((word) => [...word].length > 2));
  const folded = parts.size ? casefold(text) : "";
  if (![...parts].some((part) => folded.includes(part))) return text;
  return text.replace(WORD(text), (word, from: number) => {
    const plain = casefold(word);
    if (!parts.has(plain)) return word;
    if (!ORDINARY.has(plain)) return NAME;
    let before = from;
    while (before && " \t".includes(text[before - 1])) before -= 1;
    const starts = before === 0 || ".!?:\n".includes(text[before - 1]);
    return /^\p{Uppercase}/u.test(word) && !starts ? NAME : word;
  });
}
