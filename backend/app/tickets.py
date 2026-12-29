"""Ticket classification engine: Enquiry/Issue + Topic + Application.

Rules live in the DB (TicketRule) so the team can tune them without code
changes; the pack's DEFAULT_RULES are seeded on startup. Topic/Application are derived from the
Description text only (users mis-tag Category/Subcategory); Category is used
solely as a fallback when the description is blank or matches no rule.
explain() is the single code path and reports which signal produced each
label; classify() is a thin wrapper over it.
"""

from __future__ import annotations

import logging
import re
import time
from dataclasses import dataclass

import regex

from app import pack
from app.ticket_people import without_marks
from app.ticket_taxonomy import FALLBACK_APP, context_topics

log = logging.getLogger(__name__)

# bump when classifier behaviour changes: seed-sync then reclassifies every
# rule-labelled row once on the next startup (AI/manual labels are preserved)
CLASSIFIER_VERSION = 2

ENQUIRY_RE = re.compile(
    r"\b(how (do|to|can)|is it possible|would like to (check|know|ask|enquire)|"
    r"can i|may i know|any way to|what is the|clarif|enquir|inquir|advise|advice|"
    r"question about|check (if|whether|with))\b",
    re.I,
)
ISSUE_RE = re.compile(
    r"\b(not working|cannot|can't|unable|error|fail(ed|s|ure)?|down|hang|hung|crash|"
    r"blocked|locked|stuck|slow|missing|corrupt|blank|frozen|no (access|response|display)|"
    r"issue|problem|fault|broken|rejected|denied|expired)\b",
    re.I,
)
REQUEST_RE = re.compile(r"\b(request|set\s?up|install|apply for|new account|create)\b", re.I)

SOFTWARE_TOPIC = "Software or Application Issue"

# "install X" fallback for the app column, heavily guarded against junk.
_INST = re.compile(
    r"\binstall(?:ing|ed)?\s+(?:the\s+|latest\s+|a\s+)*"
    r"([A-Za-z][A-Za-z0-9.+#/_-]{1,28}(?:\s+[A-Za-z0-9.+#/_-]{1,20}){0,2})",
    re.I,
)
_STOP = {
    "it", "the", "a", "with", "software", "some", "when", "onto",
    "on", "in", "to", "my", "this", "latest", "is", "was", "were", "and", "for", "win",
    "windows", "secure", "boot", "admin", "vendor", "program", "app", "application",
    "applications", "that", "pc", "laptop", "desktop", "their",
    "an", "new", "from", "using", "via", "into", "but", "never", "times", "many", "as",
    "well", "together", "few", "by", "of", "ver", "version", "correct", "anymore",
    "couple", "weeks", "same", "update", "updates", "due", "successfully",
    "because", "there", "rolled", "out", "after", "drivers", "driver", "currently",
    "thank", "you", "like", "management", "profile", "properly", "error", "run",
    "or", "compliance", "hard", "disks", "disk", "cd", "drive", "back", "data",
    "yesterday",
}
_GENERIC = {"update", "updates", "software", "driver", "drivers", "windows", "os"}


@dataclass(frozen=True)
class Rule:
    kind: str  # "topic" | "app"
    pattern: str
    label: str
    priority: int
    id: int | None = None  # TicketRule id; None for shipped rules evaluated outside the DB


TEXT_SECONDS = 0.5  # the most one written pattern may take on one text
RUN_SECONDS = 60.0  # and on all the texts of one run


class WrittenPattern:
    """A pattern somebody wrote in the app. Some, such as (a+)+$, take hours on a short text, so one
    that passes a time limit matches nothing for the rest of the run (`stopped`)."""

    def __init__(self, pattern: str) -> None:
        re.compile(pattern, re.I)  # what a rule may be is what `re` takes: `regex` knows more
        self.pattern = pattern
        self.stopped = False
        self._regex = regex.compile(pattern, regex.I | regex.V0)
        self._left = RUN_SECONDS

    def search(self, text: str) -> regex.Match | None:
        if self.stopped:
            return None
        start = time.thread_time()
        try:
            return self._regex.search(text, timeout=TEXT_SECONDS)
        except TimeoutError:
            self._left = 0
            return None
        finally:
            self._left -= time.thread_time() - start
            if self._left <= 0:
                self.stopped = True
                log.warning("a ticket rule takes too long and is left out of this run: %s", self.pattern)


Pattern = re.Pattern | WrittenPattern
Compiled = dict[str, list[tuple[Pattern, Rule]]]


def _shipped() -> set[tuple[str, str]]:
    return {(kind, pattern) for kind, pattern, *_ in pack.value("DEFAULT_RULES")}


def rule_pattern(kind: str, pattern: str, shipped: set[tuple[str, str]] | None = None) -> Pattern:
    """The pack's own patterns run as they always did; one that anybody wrote runs with a time limit."""
    known = _shipped() if shipped is None else shipped
    return re.compile(pattern, re.I) if (kind, pattern) in known else WrittenPattern(pattern)


def stopped(compiled: Compiled) -> list[Rule]:
    """The rules that took too long."""
    return [rule for entries in compiled.values() for pattern, rule in entries if getattr(pattern, "stopped", False)]


def _compile(rules: list[Rule]) -> Compiled:
    out: Compiled = {"topic": [], "app": []}
    shipped = _shipped()
    for r in sorted(rules, key=lambda r: r.priority):
        try:
            out.setdefault(r.kind, []).append((rule_pattern(r.kind, r.pattern, shipped), r))
        except (re.error, regex.error):
            continue  # a bad user-edited pattern must not break the whole run
    return out


def _install_fallback(desc: str) -> str | None:
    stop = _STOP.union(pack.value("APP_STOP_WORDS"))
    m = _INST.search(desc)
    if not m:
        return None
    words = [w for w in m.group(1).strip(" .,").split() if not re.search(r"[.,;:]", w)]
    while words and words[-1].lower() in stop:
        words.pop()
    while words and words[0].lower() in stop:
        words.pop(0)
    if not words:
        return None
    name = " ".join(words)
    if name.lower() in _GENERIC or all(w.lower() in stop for w in words):
        return None
    if len(name) < 3 or len(name) > 36 or not re.search(r"[A-Za-z]{3,}", name):
        return None
    return name if not name.islower() else name.title()


@dataclass(frozen=True)
class Classification:
    kind: str  # "Issue" | "Enquiry"
    topic: str
    application: str  # "" when no app matched (always "" on context topics)


@dataclass(frozen=True)
class Explanation:
    """Classification plus provenance: which signal produced each label."""

    kind: str
    # the sources "monitoring-alert" and "facilities-category": the category says it is one
    kind_source: str  # issue-words|enquiry-words|incident-type|request-words|default|monitoring-alert
    topic: str
    topic_source: str  # rule|app-implies-software|facilities-category|category-fallback|
    #                    kind-fallback|no-description|monitoring-alert
    topic_rule: Rule | None
    application: str
    app_source: str  # rule|install-phrase|unspecified|none
    app_rule: Rule | None


def _first_match(entries: list[tuple[Pattern, Rule]], text: str) -> Rule | None:
    return next((rule for pat, rule in entries if pat.search(text)), None)


def _explain_kind(desc: str, incident_type: str | None) -> tuple[str, str]:
    inquiry = (incident_type or "").strip().lower() == "inquiry/help"
    if not desc:
        return ("Enquiry", "incident-type") if inquiry else ("Issue", "default")
    if ISSUE_RE.search(desc):
        return "Issue", "issue-words"
    if ENQUIRY_RE.search(desc):
        return "Enquiry", "enquiry-words"
    if inquiry:
        return "Enquiry", "incident-type"
    if REQUEST_RE.search(desc):
        return "Enquiry", "request-words"
    return "Issue", "default"


def _names_facilities(text: str) -> bool:
    """Whether a category or application says that the ticket is not for IT."""
    return any(word in text.lower() for word in pack.value("CONTEXT_CATEGORY_WORDS")["facilities"])


def _explain_topic(
    desc: str, kind: str, category: str | None, subcategory: str | None, compiled: Compiled
) -> tuple[str, str, Rule | None]:
    if desc:
        rule = _first_match(compiled["topic"], desc)
        if rule:
            return rule.label, "rule", rule
        # a known app name in the text implies a software ticket
        if _first_match(compiled["app"], desc):
            return SOFTWARE_TOPIC, "app-implies-software", None
    cat = " / ".join(x for x in ((category or "").strip(), (subcategory or "").strip()) if x)
    if _names_facilities(cat):
        return pack.value("CONTEXT_TOPICS")["facilities"], "facilities-category", None
    if not desc:
        topic = f"{cat} (from category)" if cat else "Unclassified (no description)"
        return topic, "no-description", None
    # never "Other": fall back to the user-tagged category, then the kind
    if cat:
        return f"{cat} (from category)", "category-fallback", None
    return f"General {kind}", "kind-fallback", None


def _explain_application(desc: str, topic: str, compiled: Compiled) -> tuple[str, str, Rule | None]:
    # applications are tagged on every ticket except non-IT context topics
    if not desc or topic in context_topics():
        return "", "none", None
    rule = _first_match(compiled["app"], desc)
    if rule:
        return rule.label, "rule", rule
    if topic != SOFTWARE_TOPIC:
        return "", "none", None
    name = _install_fallback(desc)
    if name:
        return name, "install-phrase", None
    return FALLBACK_APP, "unspecified", None


def explain(
    description: str | None,
    incident_type: str | None,
    category: str | None,
    subcategory: str | None,
    compiled: Compiled,
) -> Explanation:
    # alert bodies mention e-mail and devices, so their category decides, not the text
    if (category or "").strip().lower() in pack.value("CONTEXT_CATEGORY_WORDS")["alerts"]:
        return Explanation(
            kind="Issue", kind_source="monitoring-alert",
            topic=pack.value("CONTEXT_TOPICS")["alerts"], topic_source="monitoring-alert", topic_rule=None,
            application="", app_source="none", app_rule=None,
        )
    desc = without_marks((description or "").strip())
    kind, kind_source = _explain_kind(desc, incident_type)
    topic, topic_source, topic_rule = _explain_topic(desc, kind, category, subcategory, compiled)
    app, app_source, app_rule = _explain_application(desc, topic, compiled)
    if _names_facilities(app):
        # a user-added app rule may tag facilities systems, which are not IT software;
        # on any other topic the tag is simply dropped
        if topic == SOFTWARE_TOPIC:
            topic, topic_source, topic_rule = pack.value("CONTEXT_TOPICS")["facilities"], "facilities-category", app_rule
        app, app_source, app_rule = "", "none", None
    return Explanation(
        kind=kind, kind_source=kind_source,
        topic=topic, topic_source=topic_source, topic_rule=topic_rule,
        application=app, app_source=app_source, app_rule=app_rule,
    )


def classify(
    description: str | None,
    incident_type: str | None,
    category: str | None,
    subcategory: str | None,
    compiled: Compiled,
) -> Classification:
    e = explain(description, incident_type, category, subcategory, compiled)
    return Classification(kind=e.kind, topic=e.topic, application=e.application)
