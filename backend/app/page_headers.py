"""The security headers of every answer.

A page may load only what this server serves, and runs only the scripts in its own file: those
written into the HTML are named by their hash, so one that got in with somebody's text does not
run. Styles written into the page are allowed, because Angular adds its components' that way.
"""

from __future__ import annotations

import base64
import hashlib
import re
from pathlib import Path

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

INLINE_SCRIPT = re.compile(r"<script(?![^>]*\ssrc=)[^>]*>(.*?)</script>", re.S | re.I)

# for answers that are not pages: data, files and pictures
NOT_A_PAGE = "default-src 'none'; frame-ancestors 'none'"
ALWAYS = {"X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin"}


def page_policy(html: str) -> str:
    """The Content-Security-Policy of the page `html`. It may be framed by this site only."""
    hashes = {
        base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
        for script in INLINE_SCRIPT.findall(html)
    }
    return "; ".join((
        "default-src 'self'",
        " ".join(("script-src 'self'", *(f"'sha256-{h}'" for h in sorted(hashes)))),
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "media-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'",
    ))


def page_policies(static_dir: Path) -> dict[Path, str]:
    """Each page of the built app with its policy, read once at the start."""
    # read_text turns line ends into \n, as a browser does before it takes the hash
    return {page: page_policy(page.read_text(encoding="utf-8")) for page in static_dir.rglob("*.html")}


class SecurityHeaders:
    """Adds what an answer does not set itself. `unlimited` are pages that load scripts from
    elsewhere: the API's documentation, which production does not have."""

    def __init__(self, app: ASGIApp, unlimited: frozenset[str] = frozenset()) -> None:
        self.app = app
        self.unlimited = unlimited

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                for name, value in ALWAYS.items():
                    headers.setdefault(name, value)
                if scope["path"] not in self.unlimited:
                    headers.setdefault("Content-Security-Policy", NOT_A_PAGE)
            await send(message)

        await self.app(scope, receive, with_headers)
