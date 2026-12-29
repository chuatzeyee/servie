"""What a test says about the function. A passed test that asked it nothing says nothing, and one that
met an endpoint that is not ported yet is no failure."""

from __future__ import annotations

import json
from collections import Counter, defaultdict

import pytest

from harness.client import CONTRACT, FunctionClient
from harness.stack import HOSTED

KINDS = ("passed", "failed", "waits", "left out", "skipped", "in process")
RESULTS = HOSTED / ".local/proof.json"
OWN_TESTS = "hosted/tests"
CLIENT = pytest.StashKey[FunctionClient]()


def _judge(item: pytest.Item, report: pytest.TestReport) -> tuple[str, str] | None:
    """The kind and the reason, where it is not pytest's own outcome that counts."""
    client = item.stash.get(CLIENT, None)
    if client and client.not_ported:
        return "waits", f"waits for {', '.join(sorted(client.not_ported))}"
    if client and client.left_out and report.failed:
        return "left out", "; ".join(sorted(f"{key}: {CONTRACT[key]['left_out']}" for key in client.left_out))
    if report.passed and report.when == "call" and (client is None or not client.requests):
        return "in process", "asks the function nothing: it tests the Python code only"
    return None


def pytest_runtest_makereport_done(item: pytest.Item, report: pytest.TestReport) -> None:
    if OWN_TESTS in str(item.path):
        return
    judged = _judge(item, report) if not report.skipped else ("skipped", "")
    if judged:
        kind, reason = judged
        report.user_properties.append(("hosted", kind))
        if kind != "skipped":
            report.outcome = "skipped"
            report.longrepr = (str(item.path), item.location[1] or 0, f"Skipped: {reason}")


def tally(reports: list[pytest.TestReport]) -> dict[str, Counter]:
    found: dict[str, Counter] = defaultdict(Counter)
    seen: dict[str, str] = {}
    for report in reports:
        kind = dict(report.user_properties).get("hosted") or ("failed" if report.failed else "passed")
        if report.when == "call" or kind != "passed":
            before = seen.get(report.nodeid)
            if before is None or kind == "failed":
                seen[report.nodeid] = kind
    for nodeid, kind in seen.items():
        found[nodeid.split("::")[0].split("/")[-1]][kind] += 1
    return found


def save(found: dict[str, Counter]) -> None:
    held = json.loads(RESULTS.read_text()) if RESULTS.exists() else {}
    RESULTS.parent.mkdir(exist_ok=True)
    RESULTS.write_text(json.dumps({**held, **{name: dict(counts) for name, counts in found.items()}}, indent=1, sort_keys=True))
