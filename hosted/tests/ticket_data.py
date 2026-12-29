"""Tickets made up at random, the same ones for the same number, with everything in them that the figures
have to get right: numbers uploaded twice, two systems with the same numbers, missing weeks, midnights,
labels that sort differently in different languages, times that make no sense."""

from __future__ import annotations

import random
from datetime import date, datetime, time, timedelta, timezone

from sqlalchemy import insert

from app.models import SurveyResult, TicketBatch, TicketExclusion, TicketGapAck, TicketRow

TOPICS = [
    "Printer Issue", "Email Issue", "VPN or Remote Access", "Account or Password", "Software or Application Issue",
    "Authenticator or MFA", "Laptop swap booking", "café Wi-Fi", "Ärger", "Zoom rooms", "zoom rooms", "\U0001f680 Launch", "Ａ wide",
    "General Issue", "General Enquiry", "Unclassified (no description)", "Hardware fault (from category)", "Zebra (from category)",
    "Building works (from category)", "Monitoring Alert", "Facilities or Building", "", "100% _down_", "Onboarding",
]
TEAMS = ["IT", "Apps", "Network", "", "Unassigned", "Estates", "École"]
STATES = ["Closed", "Closed Complete", "closed complete", "Closed Abandoned", "Resolved", "Open", "In Progress", "Cancelled", "", "CLOSED"]
APPLICATIONS = ["Zoom", "Unspecified", "", "Excel", "excel", "SAP"]
# Each question's answers, and its scale where the export has one. The scores are whole numbers of 1/4 of
# 100: a sum of thirds depends on the order of the rows, of which the self-hosted server asks for none.
QUESTIONS = {
    "Were you helped?": ([1, 2, 3, 4, 5], (None, None)), "How fast was it?": ([1, 2, 3], (None, None)), "Come again?": ([1, 4, 7], (None, None)),
    "Out of ten": ([0, 5, 10], (None, None)), "Overall": ([1, 2, 3, 4, 6], (1.0, 5.0)), "Politeness": ([1, 2, 3], (3.0, 3.0)),
    "Émotion": ([0, 0.5, 1], (None, None)), "Points": ([0, 25, 50, 100], (None, None)),
}
EDGES = [time(0), time(23, 59, 59), time(23, 59, 59, 999999), time(12, 0, 0, 1)]


def _moment(rng: random.Random, day: date) -> datetime:
    at = rng.choice(EDGES) if rng.random() < 0.15 else time(rng.choice([8, 9, 9, 10, 14, 23]), rng.randrange(60), rng.randrange(60))
    return datetime.combine(day, at, timezone.utc)


def _row(rng: random.Random, number: str, day: date | None) -> dict:
    opened = _moment(rng, day) if day else None
    after = timedelta(hours=rng.choice([-1, 0, 1, 24, 72, 72.0001, 120, 53.98, 300]), seconds=rng.randrange(4000) if rng.random() < 0.5 else 0,
                      microseconds=rng.choice([0, 0, 1]))
    done = opened + after if opened else None
    return {
        "number": number, "opened": opened, "resolved_at": done if rng.random() < 0.6 else None,
        "closed_at": done + timedelta(hours=5) if done and rng.random() < 0.5 else None,
        "kind": rng.choice(["Issue", "Issue", "Enquiry", ""]), "topic": rng.choice(TOPICS[:rng.choice([4, len(TOPICS)])]),
        "application": rng.choice(APPLICATIONS), "team": rng.choice(TEAMS), "department": rng.choice(["HR", "Finance", "", "Área"]),
        "priority": rng.choice(["1 - Critical", "3 - Low", "", "2 - High"]), "state": rng.choice(STATES),
        "caller": rng.choice(["", *(f"U{n}" for n in range(12))]), "label_source": rng.choice(["rule", "rule", "ai", "manual"]),
        "assignment_group": "", "description": "",
    }


def _days(rng: random.Random, first: date, count: int, gaps: bool) -> list[date]:
    days = [first + timedelta(days=n) for n in range(count)]
    if gaps:
        for _ in range(2):
            at, length = rng.randrange(count), rng.choice([6, 7, 8, 9, 20])
            days = [d for d in days if not first + timedelta(days=at) <= d < first + timedelta(days=at + length)]
    return days


def fill(db, user, seed: int, first: date, days: int, tickets: int, *, datasets=("interaction", "incident"), systems=("servicenow",),
         gaps=False, uploads=1, uploaded: datetime | None = None, surveys=0, excluded=()) -> None:
    """`uploads`: how often each batch comes, each time with part of the numbers again and other values."""
    rng = random.Random(seed)
    for dataset in datasets:
        open_days = [d for d in _days(rng, first, days, gaps) if dataset == "incident" or d.weekday() < 5 or rng.random() < 0.1]
        for turn in range(uploads):
            for system in systems:
                stamp = uploaded or datetime.combine(first + timedelta(days=days), time(1), timezone.utc)
                batch = TicketBatch(filename="x.xlsx", dataset=dataset, system=system, row_count=0, uploaded_by_id=user.id,
                                    created_at=stamp + timedelta(minutes=turn))
                db.add(batch)
                db.flush()
                # the same numbers in every system, and a few that a walk-up and an incident share
                numbers = [("" if rng.random() < 0.03 else f"T{n}" if n % 50 == 0 else f"{dataset[:3]}{n}") for n in range(tickets)
                           if turn == 0 or rng.random() < 0.4]
                rows = [_row(rng, n, rng.choice(open_days) if open_days and rng.random() > 0.01 else None) for n in numbers]
                if rows:
                    db.execute(insert(TicketRow), [{**row, "batch_id": batch.id} for row in rows])
    for n in range(surveys):
        question = rng.choice(list(QUESTIONS))
        values, scale = QUESTIONS[question]
        value = rng.choice(values)
        day = first + timedelta(days=rng.randrange(days))
        db.add(SurveyResult(instance=f"A{n}", question=question, value=value, low=scale[0], high=scale[1],
                            taken_at=_moment(rng, day) if rng.random() > 0.02 else None))
    if gaps:
        db.add(TicketGapAck(dataset="incident", date_from=first, date_to=first + timedelta(days=days // 2), reason="No export"))
    db.add_all(TicketExclusion(topic=topic, created_by_id=user.id) for topic in excluded)
    db.commit()


def know_exclusions(db) -> None:
    """The self-hosted server holds the excluded topics in its process, and reads them at its start."""
    from app.routes.ticket_exclusions import load_exclusions

    load_exclusions(db)
    db.commit()  # or the database ends the open transaction of a long test
