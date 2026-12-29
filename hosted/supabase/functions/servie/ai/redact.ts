// Takes people out of a text before it is sent to the AI service, and puts them back into the answer.
// Each address, number and name becomes a mark such as [person-1], the same one every time, so the
// model can still tell people apart. The marks hold no white space: a streamed answer is cut there.
//
// Names are those of the organisation's people, in notes whoever speaks at the start of a line
// ("Ann: ..."), and what stands after a greeting, a title or a label. Limit: patterns, not language understanding. The name
// of somebody else in the middle of a sentence stays; the notice that an administrator accepts says so.

const EMAIL = /(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
// PERSONAL_DATA of backend/app/starter.py
const PHONES = [
  /(?<![\w.])\+\d[\d ()-]{7,17}\d/g,
  /(?<![\w-])\(?0?\d{2,4}\)?[ -]\d{3,4}[ -]\d{3,4}(?![\w-])/g,
  /(?<![\w-])(?<!\d\.)(?:(?!20)[2-9]\d{3}[ -]?\d{4}|\d{5}[ -]\d{5,6}|\d{3}-\d{4}|\d{9,11})(?![\w-])/g,
];
// the patterns of backend/app/ticket_people.py
const CAPS = String.raw`\p{Lu}[\p{L}\p{N}_'\u2019-]*(?:[ \t]+\p{Lu}[\p{L}\p{N}_'\u2019-]*){0,4}`;
const NO_PERSON = "(?!(?:Team|All|Sir|Sirs|Madam|IT|Help|Helpdesk|Support|There|Colleagues?|Admin|I|We|Please|Pls|Kindly|Can|Could|My|The|This)\\b)";
const AFTER = [
  new RegExp(String.raw`(\b(?:[Nn]ame|[Cc]aller|[Rr]equest[oe]r|[Cc]ontact(?: person)?|[Oo]wner|[Rr]eported by|[Oo]n behalf of)[ \t]*(?:[:=][ \t]*|(?<=of )|(?<=by )))(${CAPS})`, "gu"),
  new RegExp(String.raw`(\b(?:[Dd]ear|DEAR|[Hh]i|HI|[Hh]ello|Mr|Ms|Mrs|Mdm|Miss|Dr|Prof|[Mm]y name is)\b[.,]?[ \t]+)(${NO_PERSON}${CAPS})`, "gu"),
  new RegExp(String.raw`(\b(?:[Rr]egards|[Rr]gds|[Tt]hanks|[Tt]hank you|[Cc]heers|[Ss]incerely)\b[ \t]*[,.!]*\s+)(${NO_PERSON}${CAPS})(?=[ \t]*[,.]?[ \t]*(?:\n|$))`, "gu"),
];
const SPEAKER = /^([ \t]*)([\p{L} .'\u2019-]{2,40})(?=:\s)/gmu;
/** What stands before a colon in notes and is nobody. */
const HEADINGS = new Set(("action actions agenda attendees blocked blockers context decision decisions done error follow-up "
  + "issue issues minutes next next steps note notes problem question resolution risk risks source summary to do todo topic topics "
  + "update updates warning").split(" ").concat("next steps", "to do", "action items", "follow up"));
/** Names that are also everyday words: on their own only when written with a capital, and not first in a sentence. */
const ORDINARY = new Set(("an ann art ban bill can chat dash dean don end faith fan gay grace grant han hang hope it jack joy key "
  + "lan law lay long low mac man mark max may men pin ping ram ray rose sim sin so son sun sue tag tan "
  + "the to wan will win wing yes young you "
  + "account admin administrator desk engineer help manager office service support system team test user").split(" "));
const MARK = /\[(person|email|phone)-(\d+)\]/gi;
const WORD = /[\p{L}\p{M}]+(?:['\u2019-](?!s(?![\p{L}\p{M}]))[\p{L}\p{M}]+)*/gu;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordsOf = (name: string) => name.match(WORD) ?? [];

export class Redactor {
  private readonly marks = new Map<string, string>();
  private readonly held = new Map<string, string>();
  private names: RegExp | null;
  private readonly parts = new Set<string>();

  /** `speakers`: the texts are notes of what was said, so "Ann: ..." at the start of a line is a person. */
  constructor(names: readonly string[], private readonly speakers = false) {
    const whole = names.map((name) => wordsOf(name)).filter((words) => words.length > 1);
    for (const name of names) this.learn(name);
    // longest first; any short gap between the words
    const all = whole.map((words) => words.map(escaped).join("[ \\t.,-]{1,3}")).sort((a, b) => b.length - a.length);
    this.names = all.length ? new RegExp(`(?<![\\p{L}\\p{M}])(?:${all.join("|")})(?![\\p{L}\\p{M}])`, "giu") : null;
  }

  private learn(name: string): void {
    for (const word of wordsOf(name)) if (word.length > 2) this.parts.add(word.toLowerCase());
  }

  private mark(kind: string, value: string): string {
    const key = `${kind} ${value.toLowerCase()}`;
    let mark = this.marks.get(key);
    if (!mark) {
      mark = `[${kind}-${this.marks.size + 1}]`;
      this.marks.set(key, mark);
      this.held.set(mark, value);
    }
    return mark;
  }

  /** The names in these texts that no list has: read all of them before the first is hidden. */
  read(text: string): void {
    if (this.speakers) for (const [, , name] of text.matchAll(SPEAKER)) if (!HEADINGS.has(name.trim().toLowerCase())) this.learn(name);
    // not what follows a label: "Owner: Payroll System" would take the word system out everywhere
    for (const pattern of AFTER.slice(1)) for (const [, , name] of text.matchAll(pattern)) this.learn(name);
  }

  hide(text: string): string {
    // a mark that somebody wrote would be given another person's name in the answer
    let out = text.replace(MARK, "($1 $2)").replace(EMAIL, (found) => this.mark("email", found));
    for (const pattern of PHONES) out = out.replace(pattern, (found) => this.mark("phone", found));
    if (this.names) out = out.replace(this.names, (found) => this.mark("person", found));
    if (this.speakers) out = out.replace(SPEAKER, (whole, before, name) => HEADINGS.has(name.trim().toLowerCase()) ? whole : before + this.mark("person", name.trim()));
    for (const pattern of AFTER) out = out.replace(pattern, (_whole, before, name) => before + this.mark("person", name));
    return this.lone(out);
  }

  /** A first or last name on its own. */
  private lone(text: string): string {
    if (!this.parts.size) return text;
    return text.replace(WORD, (word, at: number) => {
      const plain = word.toLowerCase();
      if (!this.parts.has(plain) || (text[at - 1] === "[" && /^-\d+\]/.test(text.slice(at + word.length)))) return word;
      if (!ORDINARY.has(plain)) return this.mark("person", word);
      const before = text.slice(0, at).trimEnd();
      const starts = !before || /[.!?:\n]$/.test(before) || text.slice(before.length, at).includes("\n");
      return /^\p{Lu}/u.test(word) && !starts ? this.mark("person", word) : word;
    });
  }

  /** The people back in their places. */
  restore(text: string): string {
    return text.replace(MARK, (mark) => this.held.get(mark.toLowerCase()) ?? mark);
  }
}

/** Pieces cut at white space, so that a mark or an address is never split between two. */
export async function* whole(pieces: AsyncIterable<string>, change: (text: string) => string): AsyncGenerator<string> {
  let rest = "";
  for await (const piece of pieces) {
    rest += piece;
    const end = rest.search(/\s\S*$/) + 1;
    if (!end) continue;
    yield change(rest.slice(0, end));
    rest = rest.slice(end);
  }
  if (rest) yield change(rest);
}
