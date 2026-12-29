"""What the ticket modules of the function share with the Python (contract/tickets.json): the starter
rules and lists, the systems and their column names, and how Python treats a letter's case where
JavaScript does it otherwise. Written by emit_contract.py."""

from __future__ import annotations

import sys
from typing import Any

try:
    from re import _casefix, _compiler
except ImportError:  # Python 3.10
    import sre_compile as _compiler

    _casefix = None

from app import kb, pack, ticket_people, tickets
from app.routes.tickets import HEADER_ALIASES, TEXT_LIMITS
from app.ticket_presets import _COMMON, FIELDS, PRESETS

PACK = ("DEFAULT_RULES", "CONTEXT_TOPICS", "CONTEXT_CATEGORY_WORDS", "GROUP_RULES",
        "APP_STOP_WORDS")


def _letters() -> list[str]:
    return [chr(c) for c in range(sys.maxunicode + 1) if not 0xD800 <= c < 0xE000]


def _alike() -> list[str]:
    """The letters that `re` takes for one another besides their capitals, as groups."""
    if _casefix is None:
        return sorted("".join(map(chr, sorted(group))) for group in _compiler._equivalences)
    groups = {frozenset((c, *others)) for c, others in _casefix._EXTRA_CASES.items()}
    return sorted("".join(map(chr, sorted(g))) for g in groups)


def letters() -> dict[str, Any]:
    lower = {c: chr(_compiler._sre.unicode_tolower(ord(c))) for c in _letters()}
    # a capital that is not the one its small letter turns into
    odd = {c: small for c, small in lower.items() if small != c and small.upper() != c}
    folded = {c: c.casefold() for c in _letters() if c.casefold() != c.lower()}
    return {"alike": _alike(), "odd_capitals": odd, "casefold": folded}


def _people() -> dict[str, Any]:
    """The patterns of app.ticket_people, which modules/tickets/people.ts runs as they are."""
    return {
        "word": ticket_people._WORD.pattern,
        "email": kb._EMAIL.pattern,
        "personal_data": [pattern for pattern, _ in pack.value("PERSONAL_DATA")],
        "account": ticket_people._accounts().pattern,
        "around_names": [ticket_people._LABELLED.pattern, *(p.pattern for p in ticket_people._addressed())],
        "ordinary": sorted(ticket_people._ORDINARY),
        "most_words": ticket_people.MAX_WORDS,
    }


def ticket_values() -> dict[str, Any]:
    return {
        **{name.lower(): pack.value(name) for name in PACK},
        "software_topic": tickets.SOFTWARE_TOPIC,
        "enquiry": tickets.ENQUIRY_RE.pattern,
        "issue": tickets.ISSUE_RE.pattern,
        "request": tickets.REQUEST_RE.pattern,
        "install": tickets._INST.pattern,
        "install_stop": sorted(tickets._STOP),
        "install_generic": sorted(tickets._GENERIC),
        "header_aliases": HEADER_ALIASES,
        "text_limits": TEXT_LIMITS,
        "fields": FIELDS,
        "systems": {key: {"name": p.name, "logo": p.logo, "aliases": p.aliases} for key, p in PRESETS.items()},
        "common_names": _COMMON,
        "people": _people(),
        "letters": letters(),
    }

