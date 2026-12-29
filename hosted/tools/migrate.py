#!/usr/bin/env python3
"""Applies supabase/migrations in order, each in one transaction, and records it in servie.migrations.

    DATABASE_URL=postgresql://postgres:...@... migrate.py          apply what is new
    DATABASE_URL=... migrate.py --list                              say what is applied

The database is shared with another application, so before a migration is committed everything outside
the schema servie and the role servie_api is compared with what it was, and a migration that changed any
of it, or a row there, is undone. A migration that was applied and has changed since is refused too.
"""

from __future__ import annotations

import hashlib
import os
import sys
from pathlib import Path

import psycopg

MIGRATIONS = Path(__file__).resolve().parent.parent / "supabase/migrations"

HISTORY = """
create schema if not exists servie;
create table if not exists servie.migrations (
  name text primary key,
  checksum text not null,
  applied_at timestamptz not null default now()
);
alter table servie.migrations enable row level security;
"""

# One line for each object outside servie, with its owner, its rights and what it is.
OUTSIDE = """
with outside as (
  select n.oid, n.nspname from pg_namespace n
  where n.nspname <> 'servie' and n.nspname not like 'pg\\_toast%' and n.nspname not like 'pg\\_temp%'
)
select 'schema ' || n.nspname || ' ' || s.nspowner || ' ' || coalesce(s.nspacl::text, '')
  from outside n join pg_namespace s on s.oid = n.oid
union all select concat_ws(' ', 'relation', n.nspname, c.relname, c.relkind, c.relowner, c.relacl, c.relrowsecurity,
    c.relforcerowsecurity, c.relnatts, c.reloptions,
    case when n.nspname not in ('pg_catalog', 'information_schema') then case
      when c.relkind in ('v', 'm') then md5(pg_get_viewdef(c.oid)) when c.relkind in ('i', 'I') then pg_get_indexdef(c.oid) end end)
  from pg_class c join outside n on n.oid = c.relnamespace
union all select concat_ws(' ', 'column', a.attrelid::regclass, a.attnum, a.attname, a.atttypid, a.attnotnull, a.attacl, pg_get_expr(d.adbin, d.adrelid))
  from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum join pg_class c on c.oid = a.attrelid join outside n on n.oid = c.relnamespace
  where n.nspname not in ('pg_catalog', 'information_schema')
union all select concat_ws(' ', 'function', p.oid::regprocedure, p.proowner, p.proacl, p.prosecdef, p.provolatile, p.proconfig,
    md5(p.prosrc))
  from pg_proc p join outside n on n.oid = p.pronamespace
union all select concat_ws(' ', 'constraint', k.conrelid::regclass, k.conname, pg_get_constraintdef(k.oid))
  from pg_constraint k join outside n on n.oid = k.connamespace where n.nspname <> 'pg_catalog'
union all select concat_ws(' ', 'trigger', t.tgrelid::regclass, t.tgname, t.tgenabled, pg_get_triggerdef(t.oid))
  from pg_trigger t join pg_class c on c.oid = t.tgrelid join outside n on n.oid = c.relnamespace where not t.tgisinternal
union all select concat_ws(' ', 'policy', p.polrelid::regclass, p.polname, p.polcmd, p.polroles, p.polpermissive,
    pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid))
  from pg_policy p join pg_class c on c.oid = p.polrelid join outside n on n.oid = c.relnamespace
union all select concat_ws(' ', 'type', n.nspname, t.typname, t.typowner)
  from pg_type t join outside n on n.oid = t.typnamespace
union all select concat_ws(' ', 'role', r.rolname, r.rolsuper, r.rolinherit, r.rolcreaterole, r.rolcreatedb, r.rolcanlogin,
    r.rolreplication, r.rolbypassrls, r.rolconnlimit, r.rolconfig)
  from pg_roles r where r.rolname <> 'servie_api'
union all select concat_ws(' ', 'membership', m.roleid::regrole, m.member::regrole, m.admin_option)
  from pg_auth_members m where m.roleid::regrole::text <> 'servie_api'
union all select concat_ws(' ', 'default rights', d.defaclrole::regrole, d.defaclnamespace::regnamespace, d.defaclacl)
  from pg_default_acl d where d.defaclnamespace::regnamespace::text <> 'servie'
union all select concat_ws(' ', 'extension', e.extname, e.extversion) from pg_extension e
union all select concat_ws(' ', 'event trigger', e.evtname, e.evtenabled) from pg_event_trigger e
union all select concat_ws(' ', 'setting', s.setdatabase, s.setrole::regrole, s.setconfig) from pg_db_role_setting s
  where s.setrole::regrole::text <> 'servie_api'
union all select concat_ws(' ', 'publication', p.pubname, p.puballtables, r.prrelid::regclass)
  from pg_publication p left join pg_publication_rel r on r.prpubid = p.oid
"""

# The rows that this transaction has written in tables outside servie.
ROWS = """
select concat_ws(' ', 'rows of', relid::regclass, n_tup_ins, n_tup_upd, n_tup_del) from pg_stat_xact_user_tables
where schemaname <> 'servie' and n_tup_ins + n_tup_upd + n_tup_del > 0
"""


class Refused(Exception):
    pass


def outside(conn: psycopg.Connection) -> frozenset[str]:
    return frozenset(line for query in (OUTSIDE, ROWS) for (line,) in conn.execute(query))


def apply(conn: psycopg.Connection, name: str, sql: str) -> None:
    with conn.transaction():
        before = outside(conn)
        conn.execute(sql)
        if changed := before ^ outside(conn):
            raise Refused(f"{name} changes something outside servie: {sorted(changed)[:5]}")
        # a servie_api with more than its own schema would undo all of this
        rights = conn.execute("select rolsuper or rolbypassrls or rolcreaterole or rolcreatedb from pg_roles "
                              "where rolname = 'servie_api'").fetchone()
        if rights is None or rights[0]:
            raise Refused("servie_api is missing or has rights that it must not have")
        conn.execute("insert into servie.migrations (name, checksum) values (%s, %s)", (name, checksum(sql)))


def checksum(sql: str) -> str:
    return hashlib.sha256(sql.encode()).hexdigest()


def migrate(conn: psycopg.Connection) -> list[str]:
    conn.execute(HISTORY)
    done = dict(conn.execute("select name, checksum from servie.migrations").fetchall())
    applied = []
    for path in sorted(MIGRATIONS.glob("[0-9][0-9][0-9][0-9]_*.sql")):
        sql = path.read_text("utf-8")
        if path.name in done:
            if done[path.name] != checksum(sql):
                raise Refused(f"{path.name} was applied and has changed since. Add a new migration instead")
            continue
        apply(conn, path.name, sql)
        applied.append(path.name)
    return applied


def main() -> None:
    address = os.environ.get("DATABASE_URL")
    if not address:
        sys.exit("Set DATABASE_URL to the owner's connection, not servie_api's")
    with psycopg.connect(address, autocommit=True) as conn:
        if "--list" in sys.argv:
            for name, at in conn.execute("select name, applied_at from servie.migrations order by name"):
                print(name, at.isoformat(timespec="seconds"))
            return
        try:
            applied = migrate(conn)
        except (Refused, psycopg.Error) as problem:
            sys.exit(f"Stopped: {problem}")
        print(f"{len(applied)} migrations applied")


if __name__ == "__main__":
    main()
