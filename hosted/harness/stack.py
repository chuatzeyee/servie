"""The local stack that the tests use: its addresses, organisations made for one test each, and
sign-ins from its stand-in for Google."""

from __future__ import annotations

import os
import secrets
import sys
from functools import lru_cache
from pathlib import Path

import httpx
import psycopg

HOSTED = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HOSTED))
sys.path.insert(0, str(HOSTED / "tools"))

import stack as commands  # noqa: E402

NAME = os.environ.get("SERVIE_STACK", "main")
ENV = commands.read_env(NAME)
GATEWAY = f"http://127.0.0.1:{ENV['GATEWAY_PORT']}"
FUNCTION = f"{GATEWAY}/functions/v1/servie"
FUNCTION_DIR = HOSTED / "supabase/functions/servie"

_made: list[str] = []


@lru_cache(maxsize=1)
def owner() -> psycopg.Connection:
    """The owner of the schema, whom row security does not hold: only to make what a test starts with."""
    return psycopg.connect(commands.address(ENV, "postgres"), autocommit=True)


def api_address(org: str | None = None) -> str:
    """servie_api's address with the organisation set, as the function has it: under row security."""
    options = "-csearch_path=servie" + (f" -cservie.org_id={org}" if org else "")
    return f"{commands.address(ENV, 'servie_api')}?options={options.replace(' ', '%20').replace('=', '%3D')}"


class Organisation:
    """One for each test, so that no test sees another's rows and nothing needs emptying."""

    def __init__(self) -> None:
        self.address = f"t-{secrets.token_hex(8)}"
        with owner().transaction():
            [self.id] = owner().execute(
                "insert into servie.organisations (created_by_sub, terms_version, dpa_version, officer_name, officer_email) "
                "values ('test', 'servie-1', 'servie-1', 'Test', 'test@example.com') returning id::text").fetchone()
            owner().execute("insert into servie.addresses (address, org_id) values (%s, %s)", (self.address, self.id))
        _made.append(self.id)

    def seed(self) -> None:
        """What registering an organisation gives it."""
        with owner().transaction():
            owner().execute("select set_config('servie.org_id', %s, true)", (self.id,))
            owner().execute("select servie.seed_organisation()")


@lru_cache(maxsize=None)
def token_of(email: str, name: str | None = None, verified: bool = True) -> str:
    """A sign-in with Google. One account may be in the organisations of many tests."""
    body = {"email": email, "verified": verified} | ({"name": name} if name else {})
    answer = httpx.post(f"{GATEWAY}/auth/v1/stand-in", json=body)
    answer.raise_for_status()
    return answer.json()["access_token"]


def remove_organisations() -> None:
    """Each by its own number only: other processes are removing theirs at the same moment."""
    for org in _made:
        addresses = [a for (a,) in owner().execute("select address from servie.addresses where org_id = %s", (org,))]
        owner().execute("select servie.delete_organisation(%s)", (org,))
        owner().execute("delete from servie.addresses where address = any(%s)", (addresses,))
        owner().execute("delete from servie.usage_days where org_id = %s", (org,))
    _made.clear()
