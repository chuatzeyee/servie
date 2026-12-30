"""Requests that are too large are refused while they arrive, before any route, sign-in check or rate
limit runs: FastAPI reads a whole body first, so without this anybody could fill the server's memory."""

from __future__ import annotations

from starlette.datastructures import Headers
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app import optional

MB = 1024 * 1024
LIMIT = 4 * MB  # above the largest picture a route takes
FILE_LIMIT = 31 * MB  # a 30 MB export and the form around it
FILE_ROUTES = frozenset({"/api/tickets/upload", "/api/tickets/import/inspect", "/api/chatbot/kb"})
OWN_LIMIT = frozenset({"/api/profile/logo"})  # these stop earlier by themselves, and say what an image may be
TOO_LARGE = "This is too large to send. Make it smaller and try again"


class BodyLimit:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app
        self.files = FILE_ROUTES | OWN_LIMIT | optional.own_limit_paths()

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        limit = FILE_LIMIT if scope["path"].rstrip("/") in self.files else LIMIT
        declared = Headers(scope=scope).get("content-length", "")
        if declared.isdigit() and int(declared) > limit:
            return await JSONResponse(status_code=413, content={"detail": TOO_LARGE})(scope, receive, send)
        seen = 0

        async def counted() -> Message:  # a body sent in pieces need not say its length
            nonlocal seen
            message = await receive()
            seen += len(message.get("body", b""))
            if seen > limit:
                raise HTTPException(413, TOO_LARGE)
            return message

        await self.app(scope, counted, send)
