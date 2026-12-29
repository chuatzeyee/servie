"""Ticket taxonomy: label classes (demand/fallback/context), topic families
and team names, from the pack's lists. One backend-owned definition shared by
every Ticket Analyser surface (insight, explore, reports, deck)."""

from __future__ import annotations

import re

from app import pack

FALLBACK_APP = "Unspecified"
FROM_CATEGORY = "(from category)"
OTHER_FAMILY = "Other topics"
UNMATCHED_FAMILY = "Unclassified"
CONTEXT_FAMILY = "Facilities & Alerts"


# Topics a manager excluded as not IT demand (app.routes.ticket_exclusions keeps this in step
# with the ticket_exclusions table). Limit: one set per server process.
EXCLUDED_TOPICS: set[str] = set()


def context_topics() -> frozenset[str]:
    """The topics that are not IT demand: monitoring alerts and facilities."""
    return frozenset(pack.value("CONTEXT_TOPICS").values())


def hidden_topics() -> frozenset[str]:
    """Every topic 'Hide alerts' leaves out: monitoring alerts, facilities and the excluded."""
    return context_topics() | EXCLUDED_TOPICS


def topic_class(topic: str) -> str:
    """'context' = not IT demand (alerts, facilities, excluded topics); 'fallback' = no rule
    matched; else 'demand'."""
    if topic in hidden_topics():
        return "context"
    if topic.startswith(("General ", "Unclassified")) or topic.endswith(FROM_CATEGORY):
        return "fallback"
    return "demand"


def app_class(application: str) -> str:
    return "fallback" if application == FALLBACK_APP else "demand"


def _category_family(topic: str) -> str:
    category = topic[: -len(FROM_CATEGORY)].strip().lower()
    for prefix, fam in pack.value("CATEGORY_FAMILIES"):
        if category.startswith(prefix):
            return fam
    return UNMATCHED_FAMILY


def family(topic: str) -> str:
    """Family of a topic label, derived from the label alone."""
    for name, topics in pack.value("TOPIC_FAMILIES").items():
        if topic in topics:
            return name
    if topic.endswith(FROM_CATEGORY):
        return _category_family(topic)
    if topic_class(topic) == "fallback":
        return UNMATCHED_FAMILY
    return OTHER_FAMILY


def family_class(name: str) -> str:
    if name == CONTEXT_FAMILY:
        return "context"
    if name == UNMATCHED_FAMILY:
        return "fallback"
    return "demand"


def norm_group(group: str | None) -> str:
    """The team of an assignment group, by the pack's GROUP_RULES; else the group as written."""
    group = (group or "").strip()
    for pattern, team in pack.value("GROUP_RULES"):
        found = re.search(pattern, group)
        if found:
            return found.expand(team)
    return group
