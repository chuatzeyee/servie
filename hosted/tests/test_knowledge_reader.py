"""The browser's reader of a knowledge export (hosted/knowledge-reader) against backend/app/kb.py."""

from __future__ import annotations

import json
import random
import subprocess
import time
from datetime import date

import pytest

from app import kb
from harness.stack import HOSTED
from tests.test_chatbot import EXPORT, record

TODAY = date(2026, 12, 28)


def read(xml: str) -> list[dict]:
    done = subprocess.run(["node", str(HOSTED / "knowledge-reader/read.mjs"), TODAY.isoformat()], input=xml.encode(), capture_output=True, check=True)
    return json.loads(done.stdout)


def same(xml: str) -> int:
    parts, culled = read(xml), kb.cull(xml, TODAY)
    ours = [a for part in parts for a in part["articles"]]
    theirs = [{"number": a.number, "title": a.title, "body": a.body, "has_images": a.has_images,
               "updated_at": a.updated_at and a.updated_at.strftime("%Y-%m-%dT%H:%M:%SZ"), "valid_to": a.valid_to and a.valid_to.isoformat()} for a in culled.articles]
    for mine, other in zip(ours, theirs):
        assert mine == other
    assert len(ours) == len(theirs) and parts[0]["dropped"] == culled.dropped
    return len(ours)


def test_the_same_articles_and_the_same_reasons():
    assert same(EXPORT) == 4
    assert same("") == 0 and same("<xml></xml>") == 0
    odd = [record("K" * 60, "A &amp; B &lt;x&gt; " + "\U0001f600" * 400, "&lt;p&gt;An escaped body, long enough&lt;/p&gt;"),
           record("KB1", "Dates", "Long enough to be an article", valid_to="2026-02-31"), record("KB2", "Today", "Long enough to be an article", valid_to="2026-12-28"),
           record("KB3", "Pictures", "&lt;p&gt;Long enough to be an article&lt;/p&gt;&lt;IMG src=x&gt;"), record("KB4", "Lines", "one\r\ntwo\u2028three\x85four &#13; five &#8226; six")]
    assert same("".join(odd)) == 5


PIECES = ["<p>", "</p>", "<br>", "<br/>", "<BR />", "<li>", "</li>", "<ul>", "<table><tr><td>", "</td></tr></table>", "<div class='a > b'>", '<a href="x>y">', "</a>",
          "<!-- note <p> -->", "<span\nstyle=x>", "</span>", "<b>", "</b>", "<h2 >", "text", " more  text ", "\n", "\t", "\u00a0", "&nbsp;", "&amp;", "&lt;", "&copy", "&notit;",
          "&#8226; x", "&#x41;", "&#150;", "&bogus;", "a < b", "1<2", "R&D", "AT&T;", "\u2022 point", "<img src=a.png>", "caf\u00e9", "\u4f60\u597d", "<style>p { a: b }</style>", "<o:p></o:p>"]


def test_any_body_becomes_the_same_text():
    rng = random.Random(7)
    # closed by a tag: Python's reader drops the last words of a body that ends in an unfinished "&...", and
    # the browser's keeps them
    bodies = ["".join(rng.choice(PIECES) for _ in range(rng.randint(3, 40))) + "</p>" for _ in range(3000)]
    assert same("".join(record(f"KB{n}", "t", f"Long enough to be an article. {body}") for n, body in enumerate(bodies))) == 3000


@pytest.mark.parametrize("piece", ["<kb_knowledge>", "<kb_knowledge><text>", "<text>", "<![CDATA[", "<p ", "<script>", "<!--", "&", "&lt;", "<a x='", "=\"", " "])
def test_a_file_of_openings_is_read_at_once(piece):
    many = piece * (2 * 1024 * 1024 // len(piece))
    began = time.monotonic()
    read(f"<kb_knowledge>{many}</kb_knowledge>" + record("KB1", "t", many))
    assert time.monotonic() - began < 5


def test_a_large_export_is_cut_into_parts_that_the_function_takes():
    xml = "".join(record(f"KB{n:07d}", f"Article {n}", "<p>" + "Open settings and choose the option. " * 40 + "<img src='x'></p>" * 30) for n in range(4000))
    began = time.monotonic()
    parts = read(xml)
    print(f"\n{len(xml) / 1e6:.0f} MB with 4,000 articles: read in {time.monotonic() - began:.1f} s, {len(parts)} parts")
    assert len(parts) > 1 and max(len(json.dumps(p).encode()) for p in parts) < 2_000_000 and sum(len(p["articles"]) for p in parts) == 4000
    assert {p["of"] for p in parts} == {len(parts)} and [p["part"] for p in parts] == list(range(1, len(parts) + 1))
