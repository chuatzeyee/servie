"""What the tests get for `client`: the function over HTTP, with the test client's own interface."""

from __future__ import annotations

import datetime as real
import json
import re

import httpx
import pytest

from harness import reader
from harness.stack import FUNCTION, HOSTED, Organisation
from harness.uploads import READERS
from starlette.testclient import TestClient as TheirClient

CONTRACT = json.loads((HOSTED / "supabase/functions/servie/contract/endpoints.json").read_text("utf-8"))
_PATTERNS = [(key.split(" ")[0], re.compile(re.sub(r"\{\w+\}", "[^/]+", re.sub(r"\{\w+:path\}", ".+", key.split(" ")[1]))), key)
             for key in CONTRACT]
OUR_NAME, THEIR_NAME = b"Servie", b"SVCLand"


def endpoint_of(method: str, path: str) -> str | None:
    return next((key for m, pattern, key in _PATTERNS if m == method and pattern.fullmatch(path)), None)


class NoApp:
    """`client.app`, which there is none of: a test may only make another client of it."""

    def __init__(self, client: FunctionClient) -> None:
        self._client = client

    def __getattr__(self, name: str):
        pytest.skip(f"reaches into the application in the process (client.app.{name})")

    def __call__(self, *_args):
        pytest.skip("calls the application in the process")


def test_client(app, *args, **options):
    """In place of fastapi's TestClient: another client of the function, or of an app of the test's own."""
    return app._client if isinstance(app, NoApp) else TheirClient(app, *args, **options)


class FunctionClient(httpx.Client):
    def __init__(self, organisation: Organisation) -> None:
        super().__init__(base_url=FUNCTION, follow_redirects=True, timeout=60)
        self.organisation = organisation
        self.requests = 0
        self.not_ported: set[str] = set()
        self.left_out: set[str] = set()
        self.app = NoApp(self)

    def request(self, method: str, url, **sent) -> httpx.Response:
        def send(**changed):
            return super(FunctionClient, self).request(method, url, **changed)

        read = READERS.get(url) if sent.get("files") else None
        return read(send, sent) if read else send(**sent)

    def send(self, request: httpx.Request, **options) -> httpx.Response:
        from app import clock

        request.headers.setdefault("X-Servie-Org", self.organisation.address)
        if clock.datetime is not real.datetime:  # the test has stopped the clock (its `freeze`)
            request.headers["X-Servie-Test-Now"] = clock.datetime.now(real.timezone.utc).isoformat()
        response = super().send(request, **options)
        for _ in range(3):
            if response.status_code != 546:
                break
            # The worker's processor time was up, perhaps for a neighbour's request, and nothing was kept.
            response = super().send(request, **options)
        if response.status_code in (413, 415) and request.url.path.endswith(reader.TAKE_A_FILE) and "boundary=" in request.headers.get("content-type", ""):
            response = reader.send(request)  # as the page does: it reads the file and sends the rows
        self.requests += 1
        self._note(request, response)
        if request.method != "GET":
            _forget_profile()
        return self._as_theirs(request, response)

    def _note(self, request: httpx.Request, response: httpx.Response) -> None:
        key = endpoint_of(request.method, request.url.path.removeprefix("/functions/v1/servie"))
        if key and "left_out" in CONTRACT[key]:
            self.left_out.add(key)
        elif response.status_code == 501:
            self.not_ported.add(key or str(request.url.path))

    def _as_theirs(self, request: httpx.Request, response: httpx.Response) -> httpx.Response:
        """The self-hosted tests know the product by its other name."""
        if "json" not in response.headers.get("content-type", ""):
            return response
        headers = [(k, v) for k, v in response.headers.multi_items() if k not in ("content-length", "content-encoding", "transfer-encoding")]
        return httpx.Response(response.status_code, headers=headers, request=request,
                              content=response.read().replace(OUR_NAME, THEIR_NAME))


def _forget_profile() -> None:
    """A test may ask app.org_profile what the last save changed: let it read the database again."""
    from app import org_profile

    org_profile._stale, org_profile._retry_at = True, 0.0
