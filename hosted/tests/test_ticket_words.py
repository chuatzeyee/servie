"""The parts of the ticket figures that need no database, against the Python they come from: numbers as text,
periods and their comparisons, and the text that an AI service would write from."""

from __future__ import annotations

import random
from datetime import date, datetime, timedelta, timezone

import pytest

from app.models import Role
from in_deno import in_deno
from test_ticket_insight import spans
from tests.conftest import make_user
from ticket_data import fill

NUMBERS = """
import { byText, commas, fixed, float, pctText, round1, roundEven } from "/servie/shared/python.ts";
export default ({ numbers, texts }) => ({
  numbers: numbers.map((x) => [round1(x), pctText(x), fixed(x, 1), fixed(x, 0), roundEven(x), float(x), commas(Math.floor(x))]),
  texts: texts.sort(byText),
});
"""


def test_numbers_are_rounded_and_written_as_in_python():
    from app.ticket_periods import pct_text, round1

    rng = random.Random(1)
    numbers = [0.0, 0.05, 0.25, 2.25, 12.25, 0.5, 1.5, 2.5, 99.95, 999.95, 1234.5, 1e6, 2 / 3, 1e-9, 123456789.05]
    numbers += [rng.randrange(20000) / rng.choice([8, 24, 40, 7, 3, 100, 1000]) for _ in range(6000)]
    texts = ["b", "a", "B", "é", "e", "", "ab", "\U0001f680", "Ａ", "\ue000", "a b"]
    mine = in_deno(NUMBERS, {"numbers": numbers, "texts": texts})
    assert mine["texts"] == sorted(texts)
    for x, got in zip(numbers, mine["numbers"], strict=True):
        written = str(x) if x >= 1e-4 else None  # an exponent, which no figure has
        want = [round1(x), pct_text(x), f"{x:.1f}", f"{x:.0f}", round(x), written, f"{int(x):,}"]
        assert got[:5] + got[6:] == want[:5] + want[6:], x
        assert written is None or got[5] == written


PERIODS = """
import { buckets, comparison, deltaPct, granularity, periodLabel, shortSpan } from "/servie/shared/ticket_periods.ts";
export default (spans) => spans.map(([from, to, fy]) => ({
  label: periodLabel(from, to), short: shortSpan([from, to]), grain: granularity([from, to]),
  prev: comparison([from, to], "prev", fy), yoy: comparison([from, to], "yoy", fy),
  buckets: buckets([from, to], granularity([from, to])).map((b) => [b.key, b.label, b.start, b.end]),
}));
"""


def _spans() -> list[tuple[date, date, int]]:
    """Any days, and many that begin or end with a month, a year, a week or a February."""
    rng, found = random.Random(2), []
    for _ in range(3000):
        first = date(rng.randrange(2019, 2030), rng.randrange(1, 13), rng.choice([1, 1, rng.randrange(1, 29)]))
        if rng.random() < 0.2:
            first -= timedelta(days=first.weekday())
        last = first + timedelta(days=rng.choice([0, 1, 5, 6, 7, 27, 28, 29, 30, 31, 89, 91, 92, 183, 184, 364, 365, 366, rng.randrange(900)]))
        if rng.random() < 0.5:
            last = max(first, last.replace(day=1) - timedelta(days=1))
        found.append((first, last, rng.choice([first.month, 1, 4, 10])))
    return found


def test_periods_have_the_same_names_comparisons_and_points(set_profile):
    from app import clock, ticket_periods as theirs

    given = _spans()
    mine = in_deno(PERIODS, [(a.isoformat(), b.isoformat(), fy) for a, b, fy in given])
    text = lambda span: [day.isoformat() for day in span]  # noqa: E731
    with pytest.MonkeyPatch.context() as patch:
        for (a, b, fy), got in zip(given, mine, strict=True):
            patch.setattr(clock, "fy_start_month", lambda month=fy: month)
            grain = theirs.granularity((a, b))
            assert got == {
                "label": theirs.period_label(a, b), "short": theirs.short_span((a, b)), "grain": grain,
                "prev": text(theirs.comparison((a, b), "prev")), "yoy": text(theirs.comparison((a, b), "yoy")),
                "buckets": [[c.key, c.label, c.start.isoformat(), c.end.isoformat()] for c in theirs.buckets((a, b), grain)],
            }, (a, b, fy)


DIGEST = """
import { digest } from "/servie/modules/ticket_insight/digest.ts";
export default (all) => all.map(({ data, source, cut }) => digest(data, source, cut));
"""


def test_the_digest_for_an_ai_service(client, db_session, set_profile, freeze):
    from app.routes.ticket_insight import build_digest
    from app.ticket_insights import build_insight_with_cut
    from app.ticket_store import TicketFilters

    set_profile(timezone="Asia/Manila", fy_start_month=4)
    freeze(datetime(2026, 10, 7, 4, tzinfo=timezone.utc))
    ann = make_user(db_session, "ann@example.com", role=Role.admin)
    fill(db_session, ann, 11, date(2026, 1, 1), 279, 1800)
    given, want = [], []
    for a, b in spans(date(2026, 10, 6)):
        for compare, noise in (("prev", "hide"), ("yoy", "show")):
            days = [date.fromisoformat(day) if day else None for day in (a, b)]
            data, cut = build_insight_with_cut(db_session, "", *days, compare, noise, TicketFilters())
            if data["totals"]["total"]:
                given.append({"data": data, "source": "Walk-ups and Incidents", "cut": cut.isoformat() if cut else None})
                want.append(build_digest(data, "", cut))
    assert len(want) > 20
    assert in_deno(DIGEST, given) == want
