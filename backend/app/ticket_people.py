"""People in ticket data are numbers, never names.

Exports name the caller and the person assigned. SVCLand only needs to know that two
tickets share a person, so each name becomes a UIN before anything is stored: the same person
always gets the same UIN, and nothing on the server turns a UIN back into a name. The UIN is a
keyed hash (SECRET_KEY), so the database alone cannot be used to test a guessed name. A new
SECRET_KEY gives everybody new UINs.

The free text (description, resolution notes) is cleaned at the same time. Limit: patterns and
the names seen in ticket data, not language understanding: a lone first name of somebody who is
not on the ticket, with no greeting, title or sign-off beside it, stays.
"""

from __future__ import annotations

import hmac
import re
from collections.abc import Iterable

from app import pack
from app.config import get_settings
from app.kb import scrub

NAME = "[name]"
REMOVED = "[removed]"
_REPLACED = re.compile(r"\[(name|removed)\]")
UIN = re.compile(r"UIN-\d{10}")
MAX_WORDS = 8  # the longest name looked for in text
_WORD = re.compile(r"[^\W\d_]+(?:['\u2019-](?!s\b)[^\W\d_]+)*", re.I)  # not the 's of "Ann's"
_BRACKETS = re.compile(r"\([^)]*\)")

# name parts that are also everyday or IT words: on their own, only one
# capitalised in the middle of a sentence is taken for a name
_ORDINARY = frozenset(
    "an ann art ban bill can chat dash dean don end faith fan gay grace grant han hang hope it jack joy key "
    "lan law lay long low mac man mark max may men pin ping ram ray rose sim sin so son sun sue tag tan "
    "the to wan will win wing yes young you".split()
)
_CAPS = r"[A-Z][\w'\u2019-]*(?:[ \t]+[A-Z][\w'\u2019-]*){0,4}"
_NOT_PEOPLE = ("Team", "All", "Sir", "Sirs", "Madam", "IT", "Help", "Helpdesk", "Support", "There", "Colleague",
               "Colleagues", "Admin", "I", "We", "Please", "Pls", "Kindly", "Can", "Could", "My", "The", "This")
_LABELLED = re.compile(
    rf"(\b(?i:(?:full |user |staff |caller )?name|caller|requestor|requester|contact(?: person)?|poc|owner|"
    rf"reported by|on behalf of)[ \t]*(?:[:=][ \t]*|(?<=of )|(?<=by ))){_CAPS}"
)


def _addressed() -> tuple[re.Pattern, re.Pattern]:
    """A greeting or title with a name after it, and a name that signs off."""
    others = "|".join(map(re.escape, (*_NOT_PEOPLE, *pack.value("NOT_PEOPLE"))))
    name = rf"(?!(?:{others})\b){_CAPS}"
    return (
        re.compile(rf"\b((?:[Dd]ear|DEAR|[Hh]i|HI|[Hh]ello|Mr|Ms|Mrs|Mdm|Miss|Dr|Prof)\b[.,]?[ \t]+){name}"),
        re.compile(rf"(\b(?i:regards|rgds|thanks|thank you|cheers|sincerely)\b[ \t]*[,.!]*\s+){name}"
                   r"(?=[ \t]*[,.]?[ \t]*(?:\n|$))"),
    )


def _accounts() -> re.Pattern:
    r"""An account in a path (C:\Users\name) or after its domain (DOMAIN\name)."""
    return re.compile(rf"(?i)\b((?:users[\\/]|(?:{'|'.join(pack.value('ACCOUNT_DOMAINS'))})\\))[\w.-]+")


def without_marks(text: str) -> str:
    """The text for a rule to read: the words put in place of a person are no part of the problem, so
    none of their letters may match. The length stays, for rules that count characters."""
    return _REPLACED.sub(lambda m: f"[{'*' * len(m[1])}]", text) if "[" in text else text


def normalised(name: str) -> str:
    """One spelling per person: no case, spacing, punctuation or bracketed suffix."""
    plain = " ".join(_WORD.findall(_BRACKETS.sub(" ", name).casefold()))
    return plain or name.strip().casefold()


def _uin(plain: str) -> str:
    key = get_settings().secret_key.encode()
    digest = hmac.digest(key, b"ticket-person:" + plain.encode(), "sha256")  # by name: in C, not Python
    return f"UIN-{int.from_bytes(digest[:8], 'big') % 10**10:010d}"


def person_id(name: str | None) -> str:
    """The person's UIN; a blank stays blank and a UIN stays itself (a downloaded file sent back)."""
    name = (name or "").strip()
    return name if not name or UIN.fullmatch(name) else _uin(normalised(name))


def is_name(value: str | None) -> bool:
    return bool((value or "").strip()) and not UIN.fullmatch(value.strip())


class TextCleaner:
    """Takes people out of ticket text. `names` are the names at hand (the same file's), and
    `known` the UINs of everybody seen before, which find a full name without a list of names."""

    def __init__(self, names: Iterable[str], known: Iterable[str] = ()) -> None:
        self._people = {normalised(n) for n in names if is_name(n)}
        self._words = {w for p in self._people for w in p.split() if len(w) > 1}
        self._known = frozenset(known)
        self._patterns = (_LABELLED, *_addressed())
        self._account = _accounts()

    def clean(self, text: str, own: Iterable[str] = ()) -> str:
        if not text.strip():
            return text
        # e-mail addresses (whole, before a name inside one is touched), phone and identity numbers
        text = scrub(text, [], REMOVED)
        text = self._account.sub(rf"\1{REMOVED}", self._full_names(text))
        for pattern in self._patterns:
            text = pattern.sub(rf"\1{NAME}", text)
        return self._own_parts(text, own)

    def _full_names(self, text: str) -> str:
        """Every full name of a known person, and any run of two or more capitalised name words
        (a name shortened or in another order)."""
        words = list(_WORD.finditer(text))
        plain = [w.group().casefold() for w in words]
        out, at, i = [], 0, 0
        while i < len(words):
            n = self._full_at(text, words, plain, i) or self._run_at(text, words, plain, i)
            if n:
                out += [text[at:words[i].start()], NAME]
                at = words[i + n - 1].end()
                i += n
            else:
                i += 1
        return "".join(out) + text[at:]

    def _is_person(self, plain: str) -> bool:
        return plain in self._people or (bool(self._known) and _uin(plain) in self._known)

    @staticmethod
    def _joined(text: str, a: re.Match, b: re.Match) -> bool:
        gap = text[a.end():b.start()]
        return len(gap) <= 3 and "\n" not in gap

    def _full_at(self, text: str, words: list[re.Match], plain: list[str], i: int) -> int:
        reach = 1
        while reach < MAX_WORDS and i + reach < len(words) and self._joined(text, words[i + reach - 1], words[i + reach]):
            reach += 1
        return next((n for n in range(reach, 1, -1) if self._is_person(" ".join(plain[i:i + n]))), 0)

    def _run_at(self, text: str, words: list[re.Match], plain: list[str], i: int) -> int:
        n = 0
        while (i + n < len(words) and plain[i + n] in self._words and words[i + n].group()[0].isupper()
               and (n == 0 or self._joined(text, words[i + n - 1], words[i + n]))):
            n += 1
        return n if n > 1 and any(w not in _ORDINARY for w in plain[i:i + n]) else 0

    @staticmethod
    def _own_parts(text: str, own: Iterable[str]) -> str:
        """A first or last name on its own, of the people on this ticket."""
        parts = {w for n in own if is_name(n) for w in normalised(n).split() if len(w) > 2}

        def swap(m: re.Match) -> str:
            word = m.group()
            plain = word.casefold()
            if plain not in parts:
                return word
            before = m.start()
            while before and text[before - 1] in " \t":
                before -= 1
            starts = before == 0 or text[before - 1] in ".!?:\n"
            return NAME if plain not in _ORDINARY or (word[0].isupper() and not starts) else word

        return _WORD.sub(swap, text) if parts else text
