"""Reading an uploaded spreadsheet without trusting it. Each file is read by a process of its own
(app.sheet_reader), which the operating system stops at a limit of memory and of processor time and this
module at a limit of time. Only plain rows come back, as JSON, and no more of them than the limits say.

Limit: the turns are counted per server process, and SVCLand runs one."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import subprocess
import sys
import threading
import time
import traceback
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from datetime import date, datetime, timedelta
from datetime import time as clock_time
from importlib.util import find_spec
from pathlib import Path
from typing import Any, TypeVar

from fastapi import HTTPException, Request, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from app.config import get_settings
from app.sheet_reader import TOO_BIG

log = logging.getLogger(__name__)
T = TypeVar("T")

MB = 1024 * 1024
READER = Path(__file__).with_name("sheet_reader.py")
KEPT_ENV = ("SYSTEMROOT", "LD_LIBRARY_PATH")  # what Python itself may need to start; nothing of the app's

TOO_SLOW = "This file takes too long to read. Export a shorter period or fewer columns."
TOO_MUCH_TEXT = "This file holds too much text. Export a shorter period or fewer columns."
BUSY = "Another import is running. Try again in a minute."


@dataclass(frozen=True)
class Limits:
    memory: int = 384 * MB  # of the reading process; a shared text table of 30 MB zipped takes 160
    seconds: int = 90  # from its start to its last row; more than its processor time, as a busy server shares that out
    processor: int = 60  # seconds
    unpacked: int = 1024 * MB  # what a workbook says its parts come to
    scanned: int = 1_100_000  # rows, blank ones too: a sheet has 1,048,576
    rows: int = 300_000
    columns: int = 500  # with a match
    cell: int = 32_767  # characters, as in Excel; with a match the rest is cut
    row: int = 4 * MB  # as sent
    sent: int = 1024 * MB  # by the reading process, over the whole file
    held: int = 256 * MB  # of cells kept in this process until they are stored


LIMITS = Limits()
TURNS = threading.BoundedSemaphore(get_settings().imports_at_once)
WAIT = 10  # seconds, for a turn


def bad(detail: str) -> HTTPException:
    return HTTPException(status.HTTP_400_BAD_REQUEST, detail)


class Room:
    """What one import may keep in memory: each row kept is counted, as Python stores it."""

    def __init__(self) -> None:
        self.left = LIMITS.held

    def __call__(self, row: tuple) -> tuple:
        self.left -= sys.getsizeof(row) + sum(map(sys.getsizeof, row))
        if self.left < 0:
            raise bad(TOO_MUCH_TEXT)
        return row


def _moment(found: dict) -> Any:
    [(kind, value)] = found.items()
    if kind == "timedelta":
        return timedelta(*value)
    return {"datetime": datetime, "date": date, "time": clock_time}[kind].fromisoformat(value)


def _lines(out: Any, limits: Limits) -> Iterator[tuple[bool, tuple]]:
    """(is it a header, the cells) for each line, until the reader says it has finished."""
    decode = json.JSONDecoder(object_hook=_moment).decode
    sent = 0
    while (line := out.readline(limits.row + 1)).endswith(b"\n"):
        sent += len(line)
        if sent > limits.sent:
            raise bad(TOO_MUCH_TEXT)
        try:
            kind, data = line[:1], decode(line[1:].decode("utf-8", "surrogatepass"))
        except (ValueError, TypeError, KeyError):  # not a line the reader sends when all is well
            raise EOFError from None
        if kind == b"Z":
            return
        if kind == b"E":
            raise bad(data)
        yield kind == b"H", tuple(data)
    raise EOFError


@contextmanager
def read(blob: bytes, kind: str, stop: threading.Event | None = None) -> Iterator[Iterator[tuple[bool, tuple]]]:
    """The rows of a file as they are read; kind is one of app.sheet_reader.READERS. The process ends with
    the block, at the time limit, or when `stop` is set, whichever is first."""
    limits, stop = LIMITS, stop or threading.Event()
    library = str(Path(find_spec("openpyxl").origin).parents[1])  # wherever this server found it
    asked = json.dumps({"kind": kind, "library": library, "limits": asdict(limits)})
    ends = time.monotonic() + limits.seconds
    process = subprocess.Popen(
        [sys.executable, "-I", str(READER), asked], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        env={k: os.environ[k] for k in KEPT_ENV if k in os.environ})

    def end() -> None:
        stop.wait(limits.seconds)
        process.kill()

    ending = threading.Thread(target=end, name="sheet reader limit", daemon=True)
    ending.start()
    try:
        try:
            process.stdin.write(blob)
            process.stdin.close()
        except OSError:  # it ended before it took the whole file; the answer below says how
            pass
        yield _lines(process.stdout, limits)
    except EOFError:
        slow, closed = time.monotonic() >= ends, stop.is_set()
        stop.set()  # one that went on after a row too long
        code = process.wait()
        slow = slow or code == -24  # SIGXCPU, the processor time
        log.warning("a file of %d bytes was not read to its end (exit %s, %s)", len(blob), code,
                    "the page was closed" if closed else "time" if slow else "memory or a crash")
        raise bad(TOO_SLOW if slow else TOO_BIG)
    finally:
        stop.set()
        ending.join()
        process.wait()
        process.stdout.close()
        try:
            process.stdin.close()
        except OSError:
            pass


def _let_go(exc: BaseException) -> None:
    """Empties the functions an import failed in, which hold its rows. The libraries that carry the failure
    to its answer keep it, and it keeps those functions, until Python's collector of cycles happens to run
    (anyio's future holds the exception, whose traceback holds the function that holds the future)."""
    failure: BaseException | None = exc
    while failure:
        traceback.clear_frames(failure.__traceback__)
        failure = failure.__context__


async def in_turn(work: Callable[[threading.Event], T], db: Session, request: Request | None = None) -> T:
    """Runs one import in a worker thread when fewer than IMPORTS_AT_ONCE are running, else refuses after a short
    wait, which takes no thread and no database connection. With a request, closing the page stops the read."""
    await run_in_threadpool(db.commit)  # nothing to save: gives back the connection that signing in took
    ends = time.monotonic() + WAIT
    while not TURNS.acquire(blocking=False):
        if time.monotonic() >= ends:
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, BUSY)
        await asyncio.sleep(0.1)
    stop = threading.Event()

    def run() -> T:
        try:
            return work(stop)
        except BaseException as exc:
            _let_go(exc)
            raise

    async def watch() -> None:
        while request and not await request.is_disconnected():
            await asyncio.sleep(0.5)
        if request:
            stop.set()

    watching = asyncio.create_task(watch())
    try:
        return await run_in_threadpool(run)
    finally:
        stop.set()
        watching.cancel()
        TURNS.release()
