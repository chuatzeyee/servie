"""The chatbot's knowledge: ServiceNow knowledge articles (imported from the list's XML export)
and resolved tickets' resolution notes, searched by keyword (BM25) for the sources of an answer.

The XML export a browser saves is not always well formed (titles such as "Accounts & Access"
come out unescaped, article bodies as raw or escaped HTML), so records and fields are read
with patterns rather than an XML parser.
"""

from __future__ import annotations

import html
import math
import re
from collections import Counter
from collections.abc import Callable, Iterator
from dataclasses import dataclass, replace
from datetime import date, datetime, timezone
from html.parser import HTMLParser

from app import pack

UNNAMED = "Knowledge base"  # an article's, when the pack lists none
MIN_BODY = 20  # characters of text; shorter bodies live in screenshots or attachments
CHUNK = 1500  # characters of article text per searchable passage
CONTEXT_CHARS = 6000  # most of one source the model reads for an answer
MAX_FILE = 30 * 1024 * 1024

_BULLET = re.compile("^[\u2022\u00b7\u25aa\u25e6\u25cf\uf0b7]\\s*")
_BLOCKS = {"p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "table", "ul", "ol", "pre"}


@dataclass(frozen=True)
class Article:
    number: str
    title: str
    knowledge_base: str
    body: str
    has_images: bool
    updated_at: datetime | None
    valid_to: date | None
    staff_only: bool = False  # only for those who may see ticket details


@dataclass(frozen=True)
class Culled:
    articles: list[Article]
    dropped: dict[str, int]  # reason -> articles left out


def _between(text: str, tag: str) -> Iterator[str]:
    """What each <tag> holds. No regular expression: one takes hours on a file of opening tags alone."""
    opening, closing, end = f"<{tag}>", f"</{tag}>", 0
    while (start := text.find(opening, end)) >= 0 and (stop := text.find(closing, start + len(opening))) >= 0:
        yield text[start + len(opening) : stop]
        end = stop + len(closing)


def _field(record: str, name: str) -> str:
    value = next(_between(record, name), "").strip()
    if len(value) >= 12 and value.startswith("<![CDATA[") and value.endswith("]]>"):  # article bodies
        return value[9:-3].strip()
    return value


class _Text(HTMLParser):
    """HTML to plain text: block elements end lines, list items start with '- '."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list) -> None:
        if tag in _BLOCKS:
            self.parts.append("\n")
        if tag == "li":
            self.parts.append("- ")

    def handle_endtag(self, tag: str) -> None:
        if tag in _BLOCKS:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        self.parts.append(data)


def html_to_text(body: str) -> str:
    if "&lt;" in body and "<" not in body:  # an escaped body: unescape once to get the HTML
        body = html.unescape(body)
    parser = _Text()
    parser.feed(body)
    lines = (re.sub(r"[ \t\u00a0]+", " ", ln).strip() for ln in "".join(parser.parts).splitlines())
    lines = (_BULLET.sub("- ", ln) for ln in lines)  # typed bullet glyphs become plain list dashes
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def _when(value: str) -> datetime | None:
    try:
        return datetime.strptime(value, "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _day(value: str) -> date | None:
    try:
        return date.fromisoformat(value[:10])
    except ValueError:
        return None


def cull(xml: str, today: date, open_to_all: bool = False) -> Culled:
    """The articles of an export worth answering from: published, the latest version, still
    valid, with real text, in one of the pack's KNOWLEDGE_BASES (an export names them only by id)
    or, where it lists none, in any. Those are `staff_only` unless the file is said to be open."""
    known = pack.value("KNOWLEDGE_BASES")
    kept: list[Article] = []
    dropped: Counter[str] = Counter()
    for record in _between(xml, "kb_knowledge"):
        valid_to = _day(_field(record, "valid_to"))
        if _field(record, "workflow_state") != "published" or _field(record, "active") == "false":
            dropped["not published"] += 1
        elif _field(record, "latest") == "false":
            dropped["older version"] += 1
        elif valid_to is not None and valid_to < today:
            dropped["expired"] += 1
        elif (kb := known.get(_field(record, "kb_knowledge_base")) if known else UNNAMED) is None:
            dropped["other knowledge base"] += 1
        else:
            raw = _field(record, "text")
            body = html_to_text(raw)
            if len(body) < MIN_BODY:
                dropped["no text"] += 1
                continue
            kept.append(Article(
                number=_field(record, "number")[:40],
                title=html.unescape(_field(record, "short_description"))[:300],
                knowledge_base=kb,
                body=body,
                has_images="<img" in raw.lower() or "&lt;img" in raw.lower(),
                updated_at=_when(_field(record, "sys_updated_on")),
                valid_to=valid_to,
                staff_only=not known and not open_to_all,
            ))
    return Culled(kept, dict(dropped))


# ---------- personal data in ticket text ----------

_EMAIL = re.compile(r"(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+")


def scrub(text: str, names: list[str], replacement: str = "") -> str:
    """Ticket text without e-mail addresses, the pack's PERSONAL_DATA (phone and identity
    numbers) or the names of the people on the ticket. `replacement` stands for every kind of
    data, instead of a word for each. Limit: names are only those on the ticket's own row; a third
    person named in the notes stays, so review a sample before opening the bot to all staff."""
    text = _EMAIL.sub(replacement or "[email]", text)
    for pattern, word in pack.value("PERSONAL_DATA"):
        text = re.sub(pattern, replacement or word, text)
    for name in sorted({n.strip() for n in names if len(n.strip()) > 2}, key=len, reverse=True):
        text = re.sub(re.escape(name), "[name]", text, flags=re.I)
        for part in name.split():  # a first or last name on its own
            if len(part) > 2:
                text = re.sub(rf"\b{re.escape(part)}\b", "[name]", text, flags=re.I)
    return text


# ---------- search ----------

@dataclass(frozen=True)
class Passage:
    kind: str  # 'kb' | 'ticket'
    ref: str  # KB0000001 | INC0012345
    title: str
    text: str
    has_images: bool = False
    internal: bool = False  # for support staff, and labelled so for the model
    staff_only: bool = False  # and not even found for anyone who may not see ticket details


_STOP = frozenset(
    "a an and are as at be by can do does for from how i if in is it my of on or the to what when "
    "where which who why will with you your me we our this that there their not no".split()
)


def tokens(text: str) -> list[str]:
    out = []
    for w in re.findall(r"[a-z0-9]+", text.lower()):
        if w in _STOP or len(w) < 2:
            continue
        out.append(w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w)
    return out


def chunks(article: Article) -> list[Passage]:
    """An article as passages of about CHUNK characters, cut between paragraphs."""
    out, part = [], ""
    for para in article.body.split("\n"):
        if part and len(part) + len(para) > CHUNK:
            out.append(part)
            part = ""
        part = f"{part}\n{para}" if part else para
    if part:
        out.append(part)
    internal = article.staff_only or article.knowledge_base == pack.value("STAFF_KNOWLEDGE_BASE")
    return [Passage("kb", article.number, article.title, p, article.has_images, internal, article.staff_only)
            for p in out]


class Index:
    """BM25 over passages; the title counts three times, as titles say what an article is for.
    Keyword search: fine for a few thousand passages, and blind to synonyms."""

    K1, B = 1.5, 0.75

    def __init__(self, passages: list[Passage]) -> None:
        self.passages = passages
        self._pos = {id(p): i for i, p in enumerate(passages)}  # an article's passages sit together, in order
        self.docs = [Counter(tokens(f"{p.title} " * 3 + p.text)) for p in passages]
        self.lengths = [sum(d.values()) for d in self.docs]
        self.avg = (sum(self.lengths) / len(self.lengths)) if self.lengths else 0.0
        df: Counter[str] = Counter()
        for d in self.docs:
            df.update(d.keys())
        n = len(self.docs)
        self.idf = {t: math.log(1 + (n - c + 0.5) / (c + 0.5)) for t, c in df.items()}

    def search(self, query: str, k: int = 6, hidden: Callable[[Passage], bool] = lambda _: False) -> list[Passage]:
        """The best `k` passages, none of them `hidden`."""
        terms = set(tokens(query))
        # a passage must share two words with a longer question, so "eat lunch in the
        # office" does not match an Office install guide on one word
        need = 1 if len(terms) <= 2 else 2
        scored = []
        for i, d in enumerate(self.docs):
            hits = terms & d.keys()
            if len(hits) < need or hidden(self.passages[i]):
                continue
            score = 0.0
            for t in hits:
                tf = d[t]
                score += self.idf[t] * tf * (self.K1 + 1) / (
                    tf + self.K1 * (1 - self.B + self.B * self.lengths[i] / (self.avg or 1))
                )
            if score > 0:
                scored.append((score, i))
        scored.sort(reverse=True)
        return [self.passages[i] for _, i in scored[:k]]

    def context(self, found: list[Passage], per_source: int = CONTEXT_CHARS) -> list[Passage]:
        """What the model reads: each found passage with the one before and after it from the same
        source, joined per source in reading order (best source first) and capped, so a procedure
        split across passages arrives whole."""
        order: list[str] = []
        picked: dict[str, set[int]] = {}
        for p in found:
            if p.ref not in picked:
                order.append(p.ref)
                picked[p.ref] = set()
            i = self._pos[id(p)]
            for j in (i - 1, i, i + 1):
                if 0 <= j < len(self.passages) and self.passages[j].ref == p.ref:
                    picked[p.ref].add(j)
        out = []
        for ref in order:
            first = self.passages[min(picked[ref])]
            text = "\n".join(self.passages[j].text for j in sorted(picked[ref]))[:per_source]
            out.append(replace(first, text=text))
        return out
