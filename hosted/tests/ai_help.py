"""For the tests of the AI service: scripts for its local stand-in (local/gateway/groq.ts), and the
provider run by itself. Nothing here can reach the real one."""

from __future__ import annotations

import fcntl
import json
import subprocess
import tempfile
from contextlib import contextmanager
from pathlib import Path

import httpx
from harness.stack import ENV, GATEWAY, HOSTED, NAME, api_address, owner

NOTICE = "2026-12-28"
SETTINGS = Path(tempfile.gettempdir()) / f"servie-{NAME}-ai.lock"


@contextmanager
def service(alone: bool = False):
    """The switch and the limits are the whole stack's: whoever changes them is alone."""
    with SETTINGS.open("a") as held:
        fcntl.flock(held, fcntl.LOCK_EX if alone else fcntl.LOCK_SH)
        owner().execute("update servie.platform set ai_calls_per_minute = 1000000, ai_tokens_per_minute = 100000000, "
                        "ai_calls_per_day = 1000000, ai_tokens_per_day = 1000000000, ai_org_calls_per_day = 1000, "
                        "ai_org_tokens_per_day = 100000000 where ai_calls_per_minute <> 1000000")
        yield


def said(text, finish="stop", tokens=300, **message) -> dict:
    body = {"choices": [{"message": {"role": "assistant", "content": text, **message}, "finish_reason": finish}],
            "usage": {"total_tokens": tokens}}
    return {"text": json.dumps(body)}


def calls(*asked) -> dict:
    """The model asks for tools: (name, arguments) each."""
    return said(None, "tool_calls", tool_calls=[
        {"id": f"c{n}", "type": "function", "function": {"name": name, "arguments": args if isinstance(args, str) else json.dumps(args)}}
        for n, (name, args) in enumerate(asked)])


def streamed(*pieces, end=True, stop=False) -> dict:
    events = [{"choices": [{"delta": {"content": piece}, "finish_reason": None}]} for piece in pieces]
    if end:
        events += [{"choices": [{"delta": {}, "finish_reason": "stop"}]}, {"choices": [], "usage": {"total_tokens": 250}}]
    sent = [f"data: {json.dumps(event)}\n\n" for event in events] + (["data: [DONE]\n\n"] if end else [])
    return {"pieces": sent, "stop": stop, "headers": {"content-type": "text/event-stream"}}


class Groq:
    """One test's own replies; what was asked is kept."""

    def __init__(self, organisation) -> None:
        self.id = organisation.address
        self.url = f"{GATEWAY}/stand-in/groq/{self.id}"

    def replies(self, *replies: dict) -> None:
        httpx.put(self.url, json={"replies": replies}).raise_for_status()

    @property
    def calls(self) -> list[dict]:
        return httpx.get(self.url).raise_for_status().json()

    @property
    def sent(self) -> str:
        """Everything that left, as one text."""
        return json.dumps([call["body"] for call in self.calls], ensure_ascii=False)

    def headers(self, signed_in: dict, limit_ms: int | None = None) -> dict:
        return {**signed_in, "X-Servie-Test-Ai": self.id + (f" {limit_ms}" if limit_ms else "")}


def probe(*jobs: dict) -> list:
    """The provider's own methods, in Deno (ai_probe.ts)."""
    done = subprocess.run(
        ["docker", "run", "--rm", "-i", "--network", "host", "-e", "DENO_DIR=/deno/cli", "-e", "NO_COLOR=1", "-v", "servie-deno:/deno",
         "-v", f"{HOSTED}:/hosted:ro", "-e", f"SUPABASE_URL={GATEWAY}", "-e", "SERVIE_TEST=1", "-e", "GROQ_API_KEY=stand-in-key",
         "-e", f"SERVIE_SIGNING_KEY={ENV['SIGNING_KEY']}", "-e", f"SERVIE_DB_URL={api_address().split('?')[0]}",
         "denoland/deno:2.1.4", "run", "--no-lock", "--no-check", "--config", "/hosted/supabase/functions/servie/deno.json",
         "--allow-net=127.0.0.1", "--allow-env", "--allow-read=/hosted,/deno", "/hosted/tests/ai_probe.ts"],
        input=json.dumps(jobs), capture_output=True, text=True, timeout=120, check=False)
    assert done.returncode == 0, done.stderr
    return json.loads(done.stdout.splitlines()[-1])
