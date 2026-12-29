"""Which stack has which ports, for every worktree of this machine: one register in the home cache.

A stack is known by its name, since its containers are, and by the file that holds its settings. It gives
its ports back when that file is gone, however it went.
"""

from __future__ import annotations

import fcntl
import json
import os
import socket
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

FIRST, LAST = 55400, 55999
Stacks = dict[str, dict]


class Taken(Exception):
    """The name or the ports belong to a stack of another worktree."""


def register() -> Path:
    return Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "servie" / "stacks.json"


@contextmanager
def _open(path: Path) -> Iterator[Stacks]:
    """The stacks that still have their file. What is changed in it is kept; only one process at a time."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a+") as file:
        fcntl.flock(file, fcntl.LOCK_EX)
        file.seek(0)
        text = file.read()
        stacks = {name: stack for name, stack in json.loads(text or "{}").items() if Path(stack["env"]).exists()}
        yield stacks
        file.seek(0)
        file.truncate()
        file.write(json.dumps(stacks, indent=1))


def free(port: int) -> bool:
    """Whether nothing on this machine has it. Binding also finds what is bound and does not answer yet."""
    with socket.socket() as probe:
        try:
            probe.bind(("127.0.0.1", port))
        except OSError:
            return False
    return True


def choose(name: str, env: Path, write) -> None:
    """Gives a new stack two ports: `write(gateway, database)` makes its file before anybody else may choose."""
    with _open(register()) as stacks:
        _mine(stacks, name, env)
        held = {port for stack in stacks.values() for port in stack["ports"]}
        ports = [port for port in range(FIRST, LAST + 1) if port not in held and free(port)][:2]
        if len(ports) < 2:
            raise Taken(f"No free ports between {FIRST} and {LAST}")
        write(*ports)
        stacks[name] = {"env": str(env), "ports": ports}


def confirm(name: str, env: Path, ports: list[int]) -> None:
    """Enters a stack that has its ports already, such as one made before there was a register."""
    with _open(register()) as stacks:
        _mine(stacks, name, env)
        for other, stack in stacks.items():
            if other != name and set(ports) & set(stack["ports"]):
                raise Taken(f"The stack {other} has the same ports ({stack['env']}). "
                            f"Take this one down and up again to get others: stack.py down {name}")
        stacks[name] = {"env": str(env), "ports": ports}


def _mine(stacks: Stacks, name: str, env: Path) -> None:
    if name in stacks and stacks[name]["env"] != str(env):
        raise Taken(f"Another worktree has a stack {name} ({stacks[name]['env']}). Choose another name")
