"""The weekly service-load email, built from the report's classified ticket rows.

The pack holds the wording (WEEKLY_EMAIL), with the profile's own names in it. Noise and ranking
follow the shared taxonomy, so the email names the same topics as the report, the PNG and the Brief
for the same period.
"""
from __future__ import annotations

import re
from collections import Counter
from collections.abc import Callable
from datetime import date

from app import pack
from app.org_profile import OrgProfile
from app.ticket_taxonomy import topic_class

ACCESS = re.compile(r"token|account|authenticator|mfa|password", re.I)
GENERIC = {
    "Software or Application Issue", "Hardware Issue", "Email Issue",
    "Account or Password", "Network Connectivity", "Printer Issue",
}
COUNT_WORDS = {1: "One", 2: "Two", 3: "Three"}


def ranked(counts: Counter[str]) -> list[tuple[str, int]]:
    """Count desc, then label: the one ranking every report surface uses."""
    return sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))


def is_context(topic: str) -> bool:
    """Alerts and facilities: the taxonomy's one 'context' class, the same
    set the Insight counts. Category fallbacks stay 'fallback' whatever their family."""
    return topic_class(topic) == "context"


def is_demand(topic: str) -> bool:
    return topic_class(topic) == "demand"


def fmt_range(lo: date, hi: date) -> str:
    if (lo.year, lo.month) == (hi.year, hi.month):
        return f"{lo:%d} to {hi:%d %b %Y}"
    if lo.year == hi.year:
        return f"{lo:%d %b} to {hi:%d %b %Y}"
    return f"{lo:%d %b %Y} to {hi:%d %b %Y}"


def email_subject(date_from: date, date_to: date, profile: OrgProfile) -> str:
    return f"{profile.weekly_label}, {fmt_range(date_from, date_to)}"


def _pct(part: int, whole: int) -> int:
    return round(100 * part / whole) if whole else 0


def _resolver(rows: list) -> str:
    # the email names teams, never individual engineers
    teams = Counter(r.team for r in rows if r.team)
    return " & ".join(t for t, _ in ranked(teams)[:2])


def _words(profile: OrgProfile) -> Callable[..., str]:
    """`say(key, n=3)`: the pack's text with the profile's names and the numbers in it."""
    names = {**profile.dataset_labels, "team": profile.short_name}
    return lambda key, **numbers: pack.value("WEEKLY_EMAIL")[key].format(**names, **numbers)


def _volumes_line(walkins: list, incidents: list, say: Callable[..., str]) -> str:
    vol = []
    if walkins:
        vol.append(say("walkups", n=len(walkins)))
    if incidents:
        vol.append(say("incidents", n=len(incidents)))
    line = f"Volumes: {' + '.join(vol)}."
    days = Counter(f"{r.opened:%A}" for r in [*walkins, *incidents] if r.opened)
    if days:
        day, n = days.most_common(1)[0]
        line += f" {_pct(n, sum(days.values()))}% of the requests were received on {day} alone."
    return line


def _walkin_lines(walkins: list, say: Callable[..., str]) -> list[str]:
    access = sum(1 for r in walkins if ACCESS.search(r.topic or ""))
    lines = [say("access", pct=_pct(access, len(walkins)))]
    top = ranked(Counter(r.topic for r in walkins if r.topic and is_demand(r.topic)))
    if top:
        topic, n = top[0]
        dates = {r.opened.date() for r in walkins if r.opened}
        per_day = round(n / max(len(dates), 1))
        lines.append(f"{topic} alone was {n} visits ({_pct(n, len(walkins))}%, {per_day}/day).")
    return lines


def _clusters(own: list) -> list[tuple[str, list]]:
    """Top 3 specific demand topics: generic buckets and fallbacks are not 'problems'."""
    by_topic: dict[str, list] = {}
    for r in own:
        if r.topic and is_demand(r.topic) and r.topic not in GENERIC:
            by_topic.setdefault(r.topic, []).append(r)
    return sorted(by_topic.items(), key=lambda kv: (-len(kv[1]), kv[0]))[:3]


def _incident_lines(incidents: list, say: Callable[..., str], team: str) -> list[str]:
    own = [r for r in incidents if not is_context(r.topic or "")]
    lines = []
    if len(own) < len(incidents):
        lines.append(say("own", total=len(incidents), n=len(own)))
    ours = sum(1 for r in own if r.team == team)
    resolved = say("resolved", total=len(own), n=ours, pct=_pct(ours, len(own)))
    lines += [resolved] if resolved else []

    clusters = _clusters(own)
    if clusters:
        plural = "clusters" if len(clusters) > 1 else "cluster"
        lines.append(f"{COUNT_WORDS[len(clusters)]} problem {plural} identified:")
        for i, (topic, rows) in enumerate(clusters):
            end = "." if i == len(clusters) - 1 else ("; and" if i == len(clusters) - 2 else ";")
            unit = "ticket" if len(rows) == 1 else "tickets"
            lines.append(f"{topic} ({len(rows)} {unit}, resolved by {_resolver(rows)}){end}")
    return lines


def build_weekly_email(walkins: list, incidents: list, profile: OrgProfile) -> str:
    say = _words(profile)
    lines = [
        f"{profile.weekly_recipient or 'Hello'},",
        "",
        say("opening"),
        "",
        _volumes_line(walkins, incidents, say),
        "",
        "Request breakdown:",
    ]
    if walkins:
        lines += _walkin_lines(walkins, say)
    if incidents:
        lines += _incident_lines(incidents, say, profile.short_name)
    closing = say("closing")
    lines += [*([closing] if closing else []), "", "Thanks"]
    return "\n".join(lines)
