"""Two organisations, each with an administrator and rows of every module, and what one can see of the
other's."""

from __future__ import annotations

import secrets
import time

import httpx
import jwt
from cryptography.hazmat.primitives.asymmetric import ec
from sqlalchemy.orm import sessionmaker

from app.db import make_engine
from app.models import AccessProfile, Role, User, UserStatus
from attack.identifiers import rows
from harness.client import FunctionClient
from harness.stack import GATEWAY, Organisation, api_address, owner, token_of

TABLES = [name for (name,) in owner().execute(
    "select table_name from information_schema.columns where table_schema = 'servie' and column_name = 'org_id' "
    "and table_name <> 'usage_days' order by 1")]


class Side:
    """An organisation, its administrator, and the identifiers of its rows."""

    def __init__(self) -> None:
        self.organisation = Organisation()
        self.organisation.seed()
        self.mark = f"Zq{secrets.token_hex(8)}"
        self.email = f"{self.mark.lower()}@example.com"
        database = make_engine(api_address(self.organisation.id), pool_size=1)
        with sessionmaker(bind=database, expire_on_commit=False)() as db:
            head = db.query(AccessProfile).filter_by(name="Head").one()
            admin = User(email=self.email, full_name=f"Admin {self.mark}", role=Role.admin, status=UserStatus.active,
                         profile_id=head.id, password_hash="")
            db.add(admin)
            db.commit()
            self.ids = rows(db, admin, self.mark)
        database.dispose()

    def client(self) -> FunctionClient:
        return FunctionClient(self.organisation)

    def everything(self) -> str:
        """A digest of every row that the organisation has."""
        parts = " union all ".join(
            f"select '{table}' as name, md5(coalesce(string_agg(t::text, '|' order by t::text), '')) as said from servie.{table} t where org_id = %(org)s"
            for table in TABLES)
        return str(owner().execute(f"{parts} order by 1", {"org": self.organisation.id}).fetchall())


def sent_as(token: str | None) -> dict[str, str]:
    return {} if token is None else {"Authorization": f"Bearer {token}"}


def expired(email: str) -> str:
    """Signed by the project and right in everything else."""
    return httpx.post(f"{GATEWAY}/auth/v1/stand-in", json={"email": email, "lasts": -60}).json()["access_token"]


def wrongly_signed(email: str) -> str:
    good = token_of(email)
    claims = jwt.decode(good, options={"verify_signature": False})
    return jwt.encode({**claims, "exp": int(time.time()) + 3600}, ec.generate_private_key(ec.SECP256R1()), algorithm="ES256",
                      headers={"kid": jwt.get_unverified_header(good)["kid"]})
