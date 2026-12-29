"""Portrait one-page summary PNG for mobile email clients, rendered from the
report model (`routes.ticket_reports.build_report`).

`summary_layout` turns the report into display rows (thousands separators,
delta chips, greyed context rows); `render_report` draws them in pixel
coordinates on a 1080 px wide light page, so the output is deterministic
regardless of matplotlib backend defaults.
"""
from __future__ import annotations

import io
from collections.abc import Sequence
from datetime import date
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager
from matplotlib.patches import FancyBboxPatch, Polygon

from app.org_profile import get_profile
from app.ticket_periods import is_single_week, whole_months

W, DPI, PAD = 1080, 200, 54
PAGE, INK, MUTED = "#ffffff", "#0f172a", "#64748b"
TRACK, GRID = "#f1f5f9", "#e2e8f0"
CONTEXT_BAR = "#94a3b8"
PILL_BG, PILL_TX = "#eef2f7", "#334155"
# light-surface chart colours (projector deck variants)
DATASET_COLOURS = {"interaction": "#008979", "incident": "#97750d"}
DATASET_TAGS = {"interaction": "Walk-ups", "incident": "Incidents"}
# volume deltas: a rise is a warning, a fall is good
RISE, RISE_BG = "#b45309", "#fdf1e3"
FALL, FALL_BG = "#15803d", "#e8f5ec"
MAX_TEAM_PILLS = 4
COMPARISON = "for comparison only"

_FONT = "sans-serif"
for f in sorted(Path(__file__).parent.glob("fonts/*.ttf")):
    font_manager.fontManager.addfont(str(f))
    _FONT = "Poppins"


def _px(pt: float) -> float:
    return pt * DPI / 72


def _text_w(s: str, size: float) -> float:
    return _px(size) * 0.62 * len(s)


MINUS = "-"  # plain hyphen-minus, matches the web delta chip

# ---- layout (pure, testable) ----

def _compare_word(period: dict) -> str:
    span = date.fromisoformat(period["date_from"]), date.fromisoformat(period["date_to"])
    if is_single_week(span):
        return "previous week"
    return "previous month" if whole_months(span) == 1 else "previous period"


def _delta(pct: float | None, compare: str) -> dict | None:
    if pct is None:
        return None
    if pct == 0:
        return {"text": f"No change vs {compare}", "up": None}
    sign = "+" if pct > 0 else MINUS
    shown = f"{abs(pct):,.1f}".removesuffix(".0")
    return {"text": f"{sign}{shown}% vs {compare}", "up": pct > 0}


def _team_pills(teams: list[dict]) -> list[str]:
    pills = [f"{t['label']} {t['count']:,}" for t in teams[:MAX_TEAM_PILLS]]
    if len(teams) > MAX_TEAM_PILLS:
        pills.append(f"plus {len(teams) - MAX_TEAM_PILLS} more")
    return pills


def _section(ds: dict) -> dict:
    rows = [{"label": t["label"], "count": t["count"], "pills": _team_pills(t["teams"]),
             "context": False} for t in ds["topics"]]
    rows += [{"label": c["label"], "count": c["count"], "pills": [COMPARISON], "context": True}
             for c in ds["context"]]
    more = ""
    if ds["more_tickets"]:
        unit = "topic" if ds["more_topics"] == 1 else "topics"
        more = f"plus {ds['more_tickets']:,} more across {ds['more_topics']:,} smaller {unit}"
    return {"title": f"{ds['label']} ({ds['total']:,})", "tag": DATASET_TAGS[ds["dataset"]],
            "accent": DATASET_COLOURS[ds["dataset"]], "total": ds["total"], "rows": rows,
            "more": more}


def summary_layout(report: dict, teams: Sequence[str] = ()) -> dict:
    """Display model of the PNG. KPI totals, sections and team totals all count
    every ticket (context included), so they reconcile."""
    compare = _compare_word(report["period"])
    subtitle = f"{report['period']['label']}, {report['total']:,} tickets"
    if teams:
        subtitle += ", teams: " + ", ".join(sorted(teams))
    kpis = [{"value": report["total"], "label": "Tickets", "color": INK,
             "delta": _delta(report["delta_pct"], compare)}]
    kpis += [{"value": ds["total"], "label": ds["label"], "color": DATASET_COLOURS[ds["dataset"]],
              "delta": _delta(ds["delta_pct"], compare)} for ds in report["datasets"]]
    context = sum(c["count"] for ds in report["datasets"] for c in ds["context"])
    return {
        "title": f"{get_profile().short_name} Ticket Summary",
        "subtitle": subtitle,
        "kpis": kpis,
        "sections": [_section(ds) for ds in report["datasets"] if ds["total"]],
        "teams": [f"{t['label']} {t['count']:,}" for t in report["teams"]],
        "teams_note": f"Includes the {context:,} alerts and facilities tickets shown for comparison"
        if context else "",
    }


# ---- drawing ----

class _Canvas:
    """Top-down pixel layout; collects draw ops, renders once height is known."""

    def __init__(self) -> None:
        self.ops: list[tuple] = []
        self.y = 0.0

    def text(self, x: float, y: float, s: str, size: float, color: str,
             weight: str = "regular", ha: str = "left") -> None:
        self.ops.append(("text", x, y, s, size, color, weight, ha))

    def rect(self, x: float, y: float, w: float, h: float, color: str,
             radius: float = 0.0) -> None:
        self.ops.append(("rect", x, y, w, h, color, radius))

    def triangle(self, x: float, y: float, size: float, up: bool, color: str) -> None:
        tip, base = (y, y + size) if up else (y + size, y)
        self.ops.append(("poly", [(x, base), (x + size / 2, tip), (x + size, base)], color))

    def hr(self, y: float) -> None:
        self.ops.append(("hr", y))

    def pill(self, x: float, y: float, label: str, size: float, color: str = PILL_TX,
             bg: str = PILL_BG, weight: str = "medium") -> float:
        """One rounded pill; returns its width."""
        ph, pw = _px(size) + 18, _text_w(label, size) + 30
        self.rect(x, y, pw, ph, bg, radius=ph / 2)
        self.text(x + pw / 2, y + ph / 2 + _px(size) * 0.36, label, size, color, weight, "center")
        return pw

    def pills(self, x: float, y: float, labels: list[str], size: float = 9.0) -> float:
        """Row of rounded pills; wraps; returns the y after the last row."""
        ph = _px(size) + 18
        cx, cy = x, y
        for lab in labels:
            if cx + _text_w(lab, size) + 30 > W - PAD:
                cx, cy = x, cy + ph + 10
            cx += self.pill(cx, cy, lab, size) + 10
        return cy + ph

    def delta_chip(self, x: float, y: float, delta: dict | None) -> None:
        if delta is None:
            self.text(x, y + 30, "No comparison data", 8.5, MUTED)
            return
        up = delta["up"]
        size, ph = 8.5, _px(8.5) + 18
        color, bg = (MUTED, TRACK) if up is None else ((RISE, RISE_BG) if up else (FALL, FALL_BG))
        arrow = 0 if up is None else 26
        pw = _text_w(delta["text"], size) + 30 + arrow
        self.rect(x, y, pw, ph, bg, radius=ph / 2)
        if up is not None:
            self.triangle(x + 16, y + ph / 2 - 7, 14, up, color)
        self.text(x + 15 + arrow, y + ph / 2 + _px(size) * 0.36, delta["text"], size, color,
                  "semibold")

    def render(self) -> bytes:
        h = self.y
        fig = plt.figure(figsize=(W / DPI, h / DPI), dpi=DPI)
        ax = fig.add_axes([0, 0, 1, 1])
        ax.set_xlim(0, W)
        ax.set_ylim(h, 0)
        ax.axis("off")
        fig.patch.set_facecolor(PAGE)
        for op in self.ops:
            _draw(ax, op)
        buf = io.BytesIO()
        fig.savefig(buf, facecolor=PAGE, format="png")
        plt.close(fig)
        return buf.getvalue()


_WEIGHTS = {"regular": "normal", "medium": 500, "semibold": 600, "bold": 700}


def _draw(ax: plt.Axes, op: tuple) -> None:
    if op[0] == "text":
        _, x, y, s, size, color, weight, ha = op
        ax.text(x, y, s, fontsize=size, color=color, family=_FONT,
                fontweight=_WEIGHTS[weight], ha=ha, va="baseline")
    elif op[0] == "rect":
        _, x, y, w, hh, color, radius = op
        if radius:
            ax.add_patch(FancyBboxPatch((x, y), w, hh, fc=color, ec="none",
                                        boxstyle=f"round,pad=0,rounding_size={radius}"))
        else:
            ax.add_patch(plt.Rectangle((x, y), w, hh, fc=color, lw=0))
    elif op[0] == "poly":
        ax.add_patch(Polygon(op[1], closed=True, fc=op[2], ec="none"))
    elif op[0] == "hr":
        ax.plot([PAD, W - PAD], [op[1]] * 2, color=GRID, lw=1.2)


def _draw_kpis(c: _Canvas, kpis: list[dict]) -> None:
    """Total on its own row, then the datasets side by side."""
    for row in (kpis[:1], kpis[1:]):
        for i, k in enumerate(row):
            cx = PAD + i * 500
            c.text(cx, c.y + 48, f"{k['value']:,}", 23, k["color"], "bold")
            c.text(cx, c.y + 86, k["label"], 10, MUTED)
            c.delta_chip(cx, c.y + 104, k["delta"])
        if row:
            c.y += 170
    c.hr(c.y + 10)
    c.y += 50


def _draw_section(c: _Canvas, sec: dict) -> None:
    accent = sec["accent"]
    c.text(PAD, c.y + 34, sec["title"], 14.5, INK, "semibold")
    tag, ts = sec["tag"], 9.5
    c.pill(W - PAD - _text_w(tag, ts) - 30, c.y + 2, tag, ts, color=accent, weight="semibold")
    c.rect(PAD, c.y + 52, 120, 7, accent, radius=3.5)
    c.y += 92
    vmax = max((r["count"] for r in sec["rows"]), default=1)
    for r in sec["rows"]:
        ctx = r["context"]
        c.text(PAD, c.y + 26, r["label"], 11, MUTED if ctx else INK,
               "regular" if ctx else "medium")
        c.text(W - PAD, c.y + 26, f"{r['count']:,}", 11.5, MUTED if ctx else INK, "semibold",
               "right")
        c.rect(PAD, c.y + 42, W - 2 * PAD, 24, TRACK, radius=8)
        c.rect(PAD, c.y + 42, max((W - 2 * PAD) * r["count"] / vmax, 20), 24,
               CONTEXT_BAR if ctx else accent, radius=8)
        c.y += 84
        if r["pills"]:
            c.y = c.pills(PAD, c.y - 6, r["pills"]) + 18
    if sec["more"]:
        c.text(PAD, c.y + 10, sec["more"], 9.5, MUTED)
        c.y += 52
    c.y += 26


def _draw_teams(c: _Canvas, pills: list[str], note: str) -> None:
    if not pills:
        return
    c.text(PAD, c.y + 34, "By assignment group", 14.5, INK, "semibold")
    c.rect(PAD, c.y + 52, 120, 7, INK, radius=3.5)
    c.y = c.pills(PAD, c.y + 84, pills, size=10) + 40
    if note:
        c.text(PAD, c.y, note, 9.5, MUTED)
        c.y += 30


def render_report(report: dict, teams: Sequence[str] = ()) -> bytes:
    layout = summary_layout(report, teams)
    c = _Canvas()
    c.text(PAD, 74, layout["title"], 21, INK, "bold")
    c.text(PAD, 126, layout["subtitle"], 11.5, MUTED)
    c.hr(168)
    c.y = 206
    _draw_kpis(c, layout["kpis"])
    for sec in layout["sections"]:
        _draw_section(c, sec)
    _draw_teams(c, layout["teams"], layout["teams_note"])
    c.y += 20
    return c.render()
