"""The patterns of ticket rules mean what Python's re says they mean, by each of the function's engines,
and none can keep the function busy (modules/ticket_rules/pattern)."""

from __future__ import annotations

import json
import random
import re
import subprocess
import sys
import warnings

import pytest

from app import starter, tickets
from harness.stack import HOSTED

SHIPPED = [pattern for _, pattern, *_ in starter.DEFAULT_RULES]
OWN = [tickets.ENQUIRY_RE.pattern, tickets.ISSUE_RE.pattern, tickets.REQUEST_RE.pattern]
WORDS = ("printer", "VPN", "e mail", "caf\u00e9", "\u0130NSTALL", "\u0131nstall", "\u017foftware", "\u212aey", "stra\u00dfe", "\u00e9", "\u0663", "\u00a0", "\u2019",
         "\U0001f600", "\n", "\r", "\u2028", "_", "-", ".", " ", "  ", "9", "a" * 45, "\ufb01", "\u03c3", "\u03c2", "\u03a3", "\x1c", "\u00b2", "\u4e2d")


@pytest.fixture(scope="module")
def engines():
    command = ["node", str(HOSTED / "tests/patterns.ts")]
    with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8") as process:
        def ask(pattern: str, texts: list[str], clock: bool = False):
            process.stdin.write(json.dumps([pattern, texts, clock]) + "\n")
            process.stdin.flush()
            return json.loads(process.stdout.readline())

        yield ask
        process.stdin.close()


def _python(pattern: str):
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        return re.compile(pattern, re.I)


def _agree(engines, pattern: str, texts: list[str]) -> set[str]:
    """Which engines answered; each that does says what Python says."""
    compiled, answers, used = _python(pattern), engines(pattern, texts), set()
    assert isinstance(answers, list), (pattern, answers)
    for text, answer in zip(texts, answers, strict=True):
        wanted = compiled.search(text) is not None
        for engine, found in answer.items():
            if found is not None:
                used.add(engine)
                assert found == wanted, (engine, pattern, text)
    return used


def _example(any_: random.Random, pattern: str) -> str:
    """A text made from the pattern's own letters, so that it is often found or only just not."""
    literal = re.sub(r"\\b|\{\d+,\d+\}|\(\?:|[()?*]|\\[wsd]|\[|\]", " ", any_.choice(pattern.split("|"))).replace("\\", "")
    letters = [any_.choice((c, c, c.upper(), c + any_.choice(WORDS) if any_.random() < 0.1 else c)) for c in literal if any_.random() > 0.03]
    return "".join(letters)


def _texts(pattern: str, seed: int, count: int) -> list[str]:
    any_ = random.Random(f"{pattern}{seed}")
    texts = []
    for _ in range(count):
        parts = [_example(any_, pattern) if any_.random() < 0.6 else any_.choice(WORDS) for _ in range(any_.randint(1, 5))]
        texts.append(any_.choice(("", " ", " ", "x" * any_.randint(0, 45))).join(parts))
    return texts


@pytest.mark.parametrize("pattern", [*SHIPPED, *OWN])
def test_every_shipped_pattern_on_generated_texts(engines, pattern):
    texts = _texts(pattern, 0, 400)
    found = sum(_python(pattern).search(text) is not None for text in texts)
    assert 10 < found < 400, "the texts say something about this pattern"
    assert _agree(engines, pattern, texts) == {"plain", "any", "steps"}


PIECES = ["a", "b", "B", "i", "k", "s", "\u00e9", "\u00c9", "\u0130", "\u03c3", " ", ".", r"\w", r"\W", r"\d", r"\D", r"\s", r"\S", r"\b", r"\B", "^", "$", r"\A", r"\Z",
          "[ab]", "[^a]", "[a-k]", "[A-K]", r"[\w-]", r"[^\W\d_]", "[\u00e0-\u00ff]", r"[\s\d]", "(a)", "(?:ab)", "(a|b)", "(b|)", "(?=a)", "(?!b)", "(?<=a)", "(?<!b )", r"\1",
          "(?i:a)", "(?-i:a)", "(?s:.)", "(?m:^)", "(?m:$)", "(?a:\\w)", "|", "|", "*", "+", "?", "{2}", "{1,3}", "{,2}", "{0,}", "*?", "+?", "{1,2}?", r"\.", r"\x41", r"\u00e9",
          r"\n", "(?P<n>a)", "(?P=n)", "(?(1)a|b)", "{", "}", "]", "[]a]", "(", ")", "[", "\\", "(?", r"\p", "[b-a]", r"[\w-a]", "{3,1}", "(?#x)", "a", "a", "b"]


@pytest.mark.parametrize("seed", range(40))
def test_patterns_of_any_shape(engines, seed):
    any_ = random.Random(seed)
    letters = ["a", "b", "A", "B", "i", "I", "\u0131", "k", "\u212a", "s", "\u017f", "\u00e9", "\u00c9", "\u0130", "\u03c3", "\u03a3", " ", "\n", "1", "_", "-", ".", "\u2019", "\u00a0", "\u0663"]
    for _ in range(150):
        pattern = "".join(any_.choice(PIECES) for _ in range(any_.randint(1, 7)))
        texts = ["".join(any_.choice(letters) for _ in range(any_.randint(1, 9))) for _ in range(12)]
        try:
            _python(pattern)
        except re.error as error:
            ours = engines(pattern, texts)
            # 3.11 also takes a++ and (?>a)
            assert isinstance(ours, str) or (sys.version_info < (3, 11) and "multiple repeat" in str(error)), pattern
        else:
            _agree(engines, pattern, texts)


@pytest.mark.parametrize("pattern", [
    "(a", "a)", "[a", "*a", "a**", "a{3,1}", r"\p{L}", r"a\\"[:2], r"(a)\2", r"(a\1)", "[b-a]", r"[\w-a]", "(?<=a+)b", "(?P<n>a)(?P<n>b)", "(?P<1>a)", "(?P=n)",
    "(?z)a", r"\x4", r"\u12", "(?#a", "(", "a\n(b", "(?P<n", "(?(2)a|b)", "(?(1)a|b|c)", "(?i-)", "(?<a)", "^*",
])
def test_what_is_wrong_is_said_in_pythons_words(engines, pattern):
    with pytest.raises(re.error) as error:
        re.compile(pattern, re.I)
    assert engines(pattern, []) == str(error.value)


@pytest.mark.parametrize("pattern, texts", [
    ("(?>a+)b", {"aab": True, "aac": False}), ("(?>a|ab)c", {"abc": False, "ac": True}), ("a++a", {"aaa": False}), ("a*+b", {"aab": True}),
    ("(?:ab?)?+b", {"ab": True, "ac": False}),
])
def test_what_later_pythons_take_too(engines, pattern, texts):
    import regex

    for text, wanted in texts.items():
        assert (regex.search(pattern, text, regex.I) is not None) == wanted
        [answer] = engines(pattern, [text])
        assert answer == {"plain": None, "any": None, "steps": wanted}


@pytest.mark.parametrize("pattern", [  # Python itself would take hours for most of them
    "(a+)+$", "(a|a)*b", "(a|aa)+$", "(.*)(.*)(.*)(.*)x", r"(?:(?:a{1,900}){1,900}){1,900}b", r"(a*)*\1b", "(?=(a+)+$)b", "a{0,400}" * 40 + "b",
    r"(\w+\s?)+:", ".{0,900}.{0,900}b", "(?:" * 60 + "a" + ")*" * 60 + "b", "(a?){900}a{900}b", "|".join(["a{1,99}b"] * 40), "[^b]*c" * 50, r"(\w+)\s\1" * 9,
])
def test_no_pattern_keeps_the_function_busy(engines, pattern):
    texts = ["a" * 60, "a" * 32_000, "ab " * 10_000, "a b" * 10_000, *["a" * 3000] * 300]
    answer = engines(pattern, texts, True)
    assert answer["ms"] < 2_500, answer["ms"]  # on a computer that six other jobs share
    if not answer["stopped"]:
        assert answer["found"][0] == pattern.endswith("$")


def test_ordinary_patterns_are_not_stopped(engines):
    texts = _texts("printer.*jam|toner", 1, 3000)
    for pattern in ("printer.*jam", r"\bprinter\b\s+\w+", "(toner|ink) (is )?(low|empty)", "print(er|ing)?s?", r"^\s*(hi|dear)\b", ".{0,40}toner.{0,40}low"):
        answer = engines(pattern, texts, True)
        assert not answer["stopped"], pattern
        assert answer["found"] == [_python(pattern).search(text) is not None for text in texts]
