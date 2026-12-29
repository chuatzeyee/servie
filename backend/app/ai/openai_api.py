"""One call to any service with an OpenAI-compatible address (AI_BASE_URL, or a plain CHAT_ENDPOINT):
a hosted one, or a local server such as Ollama or vLLM. Only `model`, `messages`, `stream` and, for
the chatbot's figures, `tools` are sent: some services refuse the rest.

Limits: LIMIT seconds for one person's request however many calls it makes, no retries, and
MAX_AT_ONCE calls at a time, so a slow service cannot use up the server's threads. Within LIMIT a
model may think for as long as it likes, also after sending its headers; once the first part of the
reply's body has arrived, SILENCE seconds without more end it. Connecting (CONNECT) and each write
of the request (WRITE) have limits of their own, and the wait for the headers is what was left of
LIMIT when the call began, so a call can end up to CONNECT + WRITE late. Not covered: a service that
takes in the request or sends its headers a little at a time, or an address that needs several
attempts to connect. Those are only stopped by MAX_AT_ONCE."""

from __future__ import annotations

import json
import threading
import time
from collections.abc import Iterator

import httpx

CONNECT = 5.0
LIMIT = 60.0
WRITE = 10.0  # for each part of the request that the service takes in
SILENCE = 30.0  # once the reply's body has begun; before that a model may think until LIMIT
MAX_AT_ONCE = 8  # so that a slow service leaves request threads and database connections for the rest
WHOLE = (None, "", "stop", "tool_calls", "function_call")  # finish_reason unless it was cut short or failed

_slots = threading.BoundedSemaphore(MAX_AT_ONCE)


class ServiceError(Exception):
    """The service did not answer. The message is ours and safe to log: the client library's own can
    quote the key, so its exceptions are never passed on or chained."""

    def __init__(self, reason: str, status: int = 0) -> None:
        super().__init__(reason)
        self.status = status  # the HTTP status it refused with, else 0


class UnreadableReply(ServiceError):
    """It answered, but with nothing, with half a reply or with something else entirely."""

    def __init__(self) -> None:
        super().__init__("unreadable reply")


def reason(exc: Exception) -> str:
    """Why an AI call failed, for the log: never the message of someone else's exception."""
    return str(exc) if isinstance(exc, ServiceError) else type(exc).__name__


def time_limit() -> float:
    """When a request that starts now must have its answer."""
    return time.monotonic() + LIMIT


def _body(res: httpx.Response, until: float) -> Iterator[bytes]:
    """The body as it arrives. httpx takes one read limit for all of it, so the connection's own read
    is given the limit that applies at each moment."""
    stream = res.extensions["network_stream"]
    read, begun = stream.read, False

    def read_in_time(size: int, timeout: float | None = None) -> bytes:
        left = max(until - time.monotonic(), 0.001)  # 0 would mean something else to a socket
        return read(size, timeout=min(SILENCE, left) if begun else left)

    stream.read = read_in_time
    for chunk in res.iter_bytes():
        begun = True
        yield chunk


def _chunks(address: str, key: str, body: dict, until: float) -> Iterator[bytes]:
    """The reply's bytes as they arrive. The time is checked at every piece too, since
    several can come from one read."""
    left = until - time.monotonic()
    if left <= 0:
        raise ServiceError("out of time")
    if not _slots.acquire(blocking=False):
        raise ServiceError("too many AI calls at once")
    failed = ""
    try:
        headers = {"Authorization": f"Bearer {key.strip()}"} if key.strip() else {}
        with httpx.stream("POST", f"{address.strip().rstrip('/')}/chat/completions", headers=headers, json=body,
                          timeout=httpx.Timeout(left, connect=min(CONNECT, left), write=min(WRITE, left))) as res:
            if res.status_code != httpx.codes.OK:
                raise ServiceError(f"HTTP {res.status_code}", res.status_code)
            for chunk in _body(res, until):
                if time.monotonic() > until:
                    raise ServiceError("out of time")
                yield chunk
    except ServiceError:
        raise
    except Exception as exc:  # noqa: BLE001 (any failure of the client is the service not answering)
        failed = type(exc).__name__
    finally:
        _slots.release()
    if failed:  # raised out here, so the client's exception is not attached as its context
        raise ServiceError(failed)


def _message(data: bytes, may_be_empty: bool) -> dict:
    try:
        reply = json.loads(data)
        choice = reply["choices"][0]
        message = choice["message"]
        text = message.get("content")
        said = isinstance(text, str) and bool(text.strip() or may_be_empty)
        whole = (not reply.get("error") and choice.get("finish_reason") in WHOLE
                 and bool(said or message.get("tool_calls")))
    except (ValueError, LookupError, TypeError, AttributeError):
        whole = False
    if not whole:
        raise UnreadableReply
    return message


def post(address: str, key: str, body: dict, until: float, may_be_empty: bool = False) -> dict:
    """The whole reply's message; raises ServiceError."""
    return _message(b"".join(_chunks(address, key, body, until)), may_be_empty)


def _lines(chunks: Iterator[bytes]) -> Iterator[bytes]:
    rest = b""
    for chunk in chunks:
        *lines, rest = (rest + chunk).split(b"\n")
        yield from lines
    yield rest


def _piece(data: bytes) -> tuple[str, str]:
    """(text, finish_reason) of one streamed event."""
    try:
        event = json.loads(data)
        choice = (event.get("choices") or [{}])[0]
        found = (choice.get("delta") or {}).get("content") or "", choice.get("finish_reason") or ""
        failed = event.get("error") or found[1] not in WHOLE
    except (ValueError, LookupError, TypeError, AttributeError):
        failed = True
    if failed:
        raise UnreadableReply
    return found


def stream(address: str, key: str, body: dict, until: float) -> Iterator[str]:
    """The reply in pieces (server-sent events), or in one from a server that ignores `stream`;
    raises ServiceError, also when it stops before the end."""
    ended = written = False
    other = []
    for line in _lines(_chunks(address, key, {**body, "stream": True}, until)):
        if not line.startswith(b"data:"):
            other.append(line)
            continue
        data = line[5:].strip()
        if data == b"[DONE]":
            ended = True
            break
        text, finish = _piece(data)
        ended = ended or bool(finish)
        if text:
            written = written or bool(text.strip())
            yield text
    if not written and not ended:
        yield _message(b"\n".join(other), may_be_empty=False)["content"]
    elif not (written and ended):
        raise UnreadableReply
