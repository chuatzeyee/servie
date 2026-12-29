"""Stacks of different worktrees never have the same ports or name (tools/stack_ports.py)."""

from __future__ import annotations

import socket
from concurrent.futures import ProcessPoolExecutor

import pytest

import stack_ports


@pytest.fixture(autouse=True)
def own_register(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))


def make(folder, name):
    env = folder / f"{name}.env"
    given: list[int] = []
    stack_ports.choose(name, env, lambda *ports: (env.write_text("x"), given.extend(ports)))
    return env, given


def test_each_gets_ports_of_its_own_and_leaves_those_in_use(tmp_path):
    with socket.socket() as busy:  # bound, and answering nobody
        busy.bind(("127.0.0.1", next(p for p in range(stack_ports.FIRST, stack_ports.LAST) if stack_ports.free(p))))
        _, a = make(tmp_path, "a")
        _, b = make(tmp_path, "b")
        assert len({*a, *b, busy.getsockname()[1]}) == 5


def test_a_stack_that_is_gone_gives_its_ports_back(tmp_path):
    env, first = make(tmp_path, "a")
    env.unlink()
    assert make(tmp_path, "b")[1] == first


def test_a_name_or_ports_of_another_worktree_are_refused(tmp_path):
    other = tmp_path / "other"
    other.mkdir()
    env, ports = make(tmp_path, "a")
    with pytest.raises(stack_ports.Taken, match="Choose another name"):
        make(other, "a")
    (other / "b.env").write_text("x")
    with pytest.raises(stack_ports.Taken, match="same ports"):
        stack_ports.confirm("b", other / "b.env", ports)
    stack_ports.confirm("a", env, ports)  # its own, again


def _start(folder_and_name):
    return make(*folder_and_name)[1]


def test_stacks_that_start_at_the_same_moment(tmp_path):
    with ProcessPoolExecutor(8) as all_at_once:
        given = list(all_at_once.map(_start, [(tmp_path, f"s{n}") for n in range(16)]))
    assert len({port for ports in given for port in ports}) == 32
