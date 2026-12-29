"""Service quality for the Trends page: what management asks after volume.

- walk-ups helped: of the walk-ups that ended, the share closed complete (not abandoned);
- incidents resolved within 3 days: of the incidents with a resolve or close time;
- CSAT: survey answers (app.ticket_surveys) on a 0-100 scale, by the day they were given.

Each has the period's figure, the comparison's and one value per bucket of the series. A
figure on fewer than MIN_SAMPLE tickets or answers is None: a % of three reads as a trend.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from datetime import date, datetime, time
from typing import NamedTuple, Protocol

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import SurveyResult
from app.ticket_periods import Bucket, Span, bucket_index, round1

MIN_SAMPLE = 5
FAST_HOURS = 72
TOP_QUESTIONS = 5


class _Row(Protocol):
    dataset: str
    day: date
    state: str
    hours: float | None


class Answer(NamedTuple):
    day: date
    question: str
    score: float  # 0-100 on the question's scale


def _pct(n: float, d: int) -> float | None:
    return round1(n * 100 / d) if d >= MIN_SAMPLE else None


def _helped(rows: Sequence[_Row]) -> tuple[int, int]:
    """(closed complete, ended) walk-ups; open ones have not ended yet."""
    ended = [r for r in rows if r.dataset == "interaction" and r.state.lower().startswith("closed")]
    return sum(r.state.lower() == "closed complete" for r in ended), len(ended)


def _fast(rows: Sequence[_Row]) -> tuple[int, int]:
    """(resolved within FAST_HOURS, resolved with a time) incidents; hours is None otherwise."""
    timed = [r.hours for r in rows if r.dataset == "incident" and r.hours is not None]
    return sum(h <= FAST_HOURS for h in timed), len(timed)


def _untimed(rows: Sequence[_Row]) -> int:
    """Finished incidents without a resolve or close time: the backfill has not reached them."""
    return sum(r.dataset == "incident" and r.hours is None
               and r.state.lower().startswith(("closed", "resolved")) for r in rows)


def _scale(values: Sequence[float]) -> tuple[float, float]:
    """A question's scale guessed from its answers when the export lacks Min and Max.
    Limit: common scales only (0-1, 1-5 or 0-5, 7, 10); export metric.min/max to be exact."""
    top, low = max(values), (0.0 if min(values) < 1 else 1.0)
    if top <= 1:
        return 0.0, 1.0
    return low, next((h for h in (5.0, 7.0, 10.0) if top <= h), top)


def survey_answers(db: Session, span: Span) -> list[Answer]:
    """Answers given in the span, scored 0-100 on their question's scale."""
    lo, hi = datetime.combine(span[0], time.min), datetime.combine(span[1], time.max)
    stmt = select(SurveyResult).where(SurveyResult.taken_at.between(lo, hi))
    rows = [r for r in db.scalars(stmt) if r.taken_at is not None]
    by_question: dict[str, list[float]] = defaultdict(list)
    for r in rows:
        by_question[r.question].append(r.value)
    guessed = {q: _scale(v) for q, v in by_question.items()}
    out: list[Answer] = []
    for r in rows:
        low, high = (r.low, r.high) if r.low is not None and r.high is not None and r.high > r.low \
            else guessed[r.question]
        score = max(0.0, min(100.0, (r.value - low) * 100 / (high - low)))
        out.append(Answer(r.taken_at.replace(tzinfo=None).date(), r.question, score))
    return out


def _csat(answers: Sequence[Answer]) -> float | None:
    return _pct(sum(a.score for a in answers) / 100, len(answers)) if answers else None


def _within(answers: Sequence[Answer], span: Span | None) -> list[Answer]:
    return [a for a in answers if span and span[0] <= a.day <= span[1]]


def _bucketed(items: Sequence, cells: Sequence[Bucket], grain: str) -> list[list]:
    groups: list[list] = [[] for _ in cells]
    for item in items:
        i = bucket_index(item.day, cells[0].start, grain) if cells else -1
        if 0 <= i < len(groups):
            groups[i].append(item)
    return groups


def service_quality(
    cur: Sequence[_Row], prev: Sequence[_Row] | None, span: Span, prev_span: Span | None,
    cells: Sequence[Bucket], grain: str, answers: Sequence[Answer],
) -> dict:
    """The `service` block of the Insight (models.ts ServiceQuality)."""
    now_answers, before_answers = _within(answers, span), _within(answers, prev_span)
    questions: dict[str, list[Answer]] = defaultdict(list)
    for a in now_answers:
        questions[a.question].append(a)
    top = sorted(questions.items(), key=lambda q: (-len(q[1]), q[0]))[:TOP_QUESTIONS]

    def pair(fn, rows) -> tuple[float | None, int]:
        n, d = fn(rows)
        return _pct(n, d), d

    helped, helped_n = pair(_helped, cur)
    fast, fast_n = pair(_fast, cur)
    return {
        "walkups_helped": {"pct": helped, "prev_pct": pair(_helped, prev)[0] if prev is not None else None,
                           "count": helped_n},
        "resolved_3d": {"pct": fast, "prev_pct": pair(_fast, prev)[0] if prev is not None else None,
                        "count": fast_n, "untimed": _untimed(cur)},
        "csat": {"pct": _csat(now_answers), "prev_pct": _csat(before_answers) if prev_span else None,
                 "responses": len(now_answers), "prev_responses": len(before_answers),
                 "questions": [{"label": q, "responses": len(a), "pct": _csat(a)} for q, a in top]},
        "series": [
            {"key": cell.key, "walkups_helped_pct": pair(_helped, rows)[0],
             "resolved_3d_pct": pair(_fast, rows)[0], "csat_pct": _csat(given),
             "csat_responses": len(given)}
            for cell, rows, given in zip(cells, _bucketed(cur, cells, grain),
                                         _bucketed(now_answers, cells, grain))
        ],
    }
