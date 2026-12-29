"""Two requests at the same moment. A test holds what both need, sends them, waits until the database
says that each of them waits, and lets go."""

from __future__ import annotations

import time
from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import contextmanager

import psycopg
import pytest

from harness import stack

SECONDS = 20
WAITING = """with recursive waiting(pid) as (
    select %(first)s::int
    union select a.pid from waiting w, pg_stat_activity a
    where a.usename = 'servie_api' and w.pid = any(pg_blocking_pids(a.pid)))
  select count(*) - 1 from waiting"""


def needs_connections() -> None:
    """One worker with one connection takes requests one after the other: nothing would race."""
    if int(stack.ENV.get("DB_CONNECTIONS", "1")) < 4:
        pytest.skip(f"needs DB_CONNECTIONS=4 in hosted/.local/{stack.NAME}.env, and stack.py up again")


class Race:
    def __init__(self, held: psycopg.Connection, pool: ThreadPoolExecutor) -> None:
        self._held, self._pool, self._sent = held, pool, []

    def send(self, request) -> Future:
        """Sends one, and returns once it waits behind those before it."""
        self._sent.append(self._pool.submit(request))
        ends = time.monotonic() + SECONDS
        while time.monotonic() < ends:
            [waiting] = stack.owner().execute(WAITING, {"first": self._held.info.backend_pid}).fetchone()
            if waiting >= len(self._sent):
                return self._sent[-1]
            if self._sent[-1].done():
                raise AssertionError(f"answered without waiting: {self._sent[-1].result().text}")
            time.sleep(0.02)
        raise AssertionError("the requests never waited for one another")


@contextmanager
def holding(statement: str, values: tuple):
    """Holds the locks that `statement` takes until the block ends."""
    needs_connections()
    with psycopg.connect(stack.commands.address(stack.ENV, "postgres")) as held, ThreadPoolExecutor(8) as pool:
        held.execute("set search_path = servie")
        held.execute(statement, values)
        try:
            yield Race(held, pool)
        finally:
            held.rollback()


def together(statement: str, values: tuple, *requests) -> list:
    """The answers of these requests, sent in this order while `statement` holds them back."""
    with holding(statement, values) as race:
        futures = [race.send(request) for request in requests]
    return [future.result(SECONDS) for future in futures]
