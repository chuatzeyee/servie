#!/usr/bin/env python3
"""A local stack of the hosted edition, in Docker. Several can run side by side, each with a name.

    stack.py up     [name]    start it (or start it again), and apply what is new
    stack.py reset  [name]    drop the schema servie and every account, and apply everything again
    stack.py down   [name]    stop it and remove its containers
    stack.py list             the stacks that exist
    stack.py logs   [name]    what the edge runtime says
    stack.py env    [name]    its addresses and credentials, as NAME=value

The name is `main` unless given, or SERVIE_STACK. Ports and passwords are made at the first start and
kept in hosted/.local/<name>.env, which git ignores. Stacks of other worktrees are known by a list in
~/.cache/servie, so that two never have the same name or ports.
"""

from __future__ import annotations

import os
import re
import secrets
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
LOCAL = HERE / ".local"
sys.path.insert(0, str(HERE / "tools"))

import psycopg  # noqa: E402

import migrate  # noqa: E402
import stack_ports  # noqa: E402


def env_file(name: str) -> Path:
    return LOCAL / f"{name}.env"


def read_env(name: str) -> dict[str, str]:
    path = env_file(name)
    if not path.exists():
        sys.exit(f"There is no stack {name}. Start it: hosted/stack.py up {name}")
    return dict(line.split("=", 1) for line in path.read_text().splitlines() if "=" in line)


def make_env(name: str) -> dict[str, str]:
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,20}", name):
        sys.exit("A stack's name is 1 to 21 lower-case letters, digits and hyphens")
    path = env_file(name)

    def write(gateway: int, db: int) -> None:
        LOCAL.mkdir(exist_ok=True)
        values = {"STACK": name, "GATEWAY_PORT": gateway, "DB_PORT": db,
                  **{key: secrets.token_hex(24) for key in ("OWNER_PASSWORD", "API_PASSWORD", "SIGNING_KEY")}}
        path.touch(mode=0o600)
        path.write_text("".join(f"{k}={v}\n" for k, v in values.items()))

    try:
        if path.exists():
            env = read_env(name)
            stack_ports.confirm(name, path, [int(env["GATEWAY_PORT"]), int(env["DB_PORT"])])
        else:
            stack_ports.choose(name, path, write)
    except stack_ports.Taken as problem:
        sys.exit(str(problem))
    return read_env(name)


def compose(name: str, *args: str) -> None:
    subprocess.run(["docker", "compose", "--env-file", str(env_file(name)), "-f", str(HERE / "local/compose.yml"),
                    "--progress", "quiet", *args], check=True)


def address(env: dict[str, str], role: str) -> str:
    password = env["API_PASSWORD" if role == "servie_api" else "OWNER_PASSWORD"]
    return f"postgresql://{role}:{password}@127.0.0.1:{env['DB_PORT']}/postgres"


def prepare(env: dict[str, str], reset: bool = False) -> None:
    """The parts of Supabase that are missing, then the migrations as the hosted owner would run them."""
    with psycopg.connect(address(env, "supabase_admin"), autocommit=True) as admin:
        if reset:
            admin.execute("select pg_terminate_backend(pid) from pg_stat_activity where usename = 'servie_api'")
            admin.execute("drop schema if exists servie cascade")
            admin.execute("truncate auth.users cascade")
        admin.execute((HERE / "local/auth.sql").read_text())
    with psycopg.connect(address(env, "postgres"), autocommit=True) as owner:
        print(f"{len(migrate.migrate(owner))} migrations applied")
        owner.execute("update servie.platform set organisations = 1000000")  # each test makes some
        owner.execute(f"alter role servie_api password '{env['API_PASSWORD']}'")  # hexadecimal, made above


def wait_for(url: str, seconds: int = 90) -> None:
    problem = ""
    for _ in range(seconds * 4):
        try:
            with urllib.request.urlopen(url, timeout=30) as answer:
                if answer.status == 200:
                    return
        except (urllib.error.URLError, OSError) as error:
            problem = str(error)
        time.sleep(0.25)
    sys.exit(f"{url} does not answer: {problem}")


def up(name: str) -> None:
    started = time.monotonic()
    env = make_env(name)
    subprocess.run(["docker", "volume", "create", "servie-deno"], check=True, stdout=subprocess.DEVNULL)
    compose(name, "up", "-d", "--wait", "db")
    prepare(env)
    compose(name, "up", "-d", "--force-recreate", "edge")  # it reads the gateway once
    base = f"http://127.0.0.1:{env['GATEWAY_PORT']}"
    wait_for(f"{base}/functions/v1/servie/api/health")
    print(f"Stack {name} is up in {time.monotonic() - started:.1f} s: {base}/functions/v1/servie, sign-in at "
          f"{base}/auth/v1, database on port {env['DB_PORT']}")


def down(name: str) -> None:
    read_env(name)
    compose(name, "down")
    env_file(name).unlink()


def show(name: str) -> None:
    env = read_env(name)
    base = f"http://127.0.0.1:{env['GATEWAY_PORT']}"
    print(f"SUPABASE_URL={base}\nSERVIE_URL={base}/functions/v1/servie\n"
          f"SERVIE_DB_URL={address(env, 'servie_api')}\nOWNER_DB_URL={address(env, 'postgres')}")


def main() -> None:
    command, *rest = sys.argv[1:] or ["help"]
    name = rest[0] if rest else os.environ.get("SERVIE_STACK", "main")
    if command == "up":
        up(name)
    elif command == "reset":
        prepare(read_env(name), reset=True)
    elif command == "down":
        down(name)
    elif command == "list":
        print("\n".join(sorted(p.stem for p in LOCAL.glob("*.env"))) or "none")
    elif command == "logs":
        subprocess.run(["docker", "logs", "--tail", "100", f"servie-{name}-edge"], check=False)
    elif command == "env":
        show(name)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
