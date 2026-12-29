"""What servie_api can reach: the rows of the organisation of its transaction, and nothing else in a
database that it shares with another application."""

from __future__ import annotations

import psycopg
import pytest

from harness.stack import Organisation, api_address, owner

DENIED = psycopg.errors.InsufficientPrivilege
TABLES = [name for (name,) in owner().execute(
    "select table_name from information_schema.columns where table_schema = 'servie' and column_name = 'org_id' "
    "and table_name not in ('memberships', 'addresses', 'usage_days', 'ai_calls', 'ticket_secrets') order by 1")]
CLOSED = ("organisations", "memberships", "addresses", "reserved_addresses", "platform", "registrants", "usage_days", "migrations",
          "ai_calls", "ai_turn", "ticket_secrets")
MAY_CALL = {"current_org", "enter", "enter_public", "my_organisations", "may_register", "address_answer",
            "register_organisation", "end_membership", "people_left", "count_call", "joined_people", "organisation_record",
            "delete_this_organisation", "reserve_ai", "settle_ai", "ai_state", "check_room",
            "service_use", "measure_organisation", "check_export",
            "ticket_uins", "known_ticket_people", "ticket_room", "import_passages", "place_passages", "resolution_hours", "count_tickets_anew",
            # of the caller's own rows, with the caller's own rights
            "search", "search_words", "word_counts", "article_parts", "without_people", "ticket_ref", "ticket_passage", "index_tickets",
            "ticket_day_start", "live_tickets", "ticket_topic_class", "ticket_gaps"}


@pytest.fixture()
def two():
    """Two organisations, each as the function would see it."""
    organisations = Organisation(), Organisation()
    for organisation in organisations:
        organisation.seed()
    with (psycopg.connect(api_address(organisations[0].id), autocommit=True) as first,
          psycopg.connect(api_address(organisations[1].id), autocommit=True) as second):
        yield organisations, first, second


@pytest.fixture()
def nowhere():
    with psycopg.connect(api_address(), autocommit=True) as connection:
        yield connection


def test_the_role_has_no_rights_beyond_its_own():
    row = owner().execute("select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolinherit, rolreplication "
                          "from pg_roles where rolname = 'servie_api'").fetchone()
    assert row == (False,) * 6
    assert owner().execute("select count(*) from pg_auth_members where member = 'servie_api'::regrole").fetchone() == (0,)


@pytest.mark.parametrize("statement", [
    "select * from app.people", "insert into app.people values (2, 'x')", "select api.session()",
    "select * from auth.users", "select * from auth.identities", "select * from auth.sessions",
    "create table servie.mine (id int)", "create schema mine", "truncate servie.users", "drop table servie.users",
    "alter table servie.users disable row level security", "set role postgres", "set session authorization postgres",
    "alter role servie_api bypassrls",
])
def test_nothing_outside_and_nothing_of_the_schema_itself(nowhere, statement):
    with pytest.raises((DENIED, psycopg.errors.InvalidSchemaName)):
        nowhere.execute(statement)


def test_the_other_application_reaches_nothing_here():
    for role in ("anon", "authenticated", "service_role", "authenticator"):
        assert owner().execute("select has_schema_privilege(%s, 'servie', 'usage')", (role,)).fetchone() == (False,), role


@pytest.mark.parametrize("table", CLOSED)
def test_the_tables_over_all_organisations_are_closed(two, table):
    with pytest.raises(DENIED):
        two[1].execute(f"select * from servie.{table}")


def test_only_the_functions_that_check_the_caller_can_be_called():
    found = {name for (name,) in owner().execute(
        "select proname from pg_proc where pronamespace = 'servie'::regnamespace and has_function_privilege('servie_api', oid, 'execute')")}
    assert found == MAY_CALL


def test_every_table_is_forced_under_row_security():
    loose = owner().execute("select relname from pg_class where relnamespace = 'servie'::regnamespace and relkind = 'r' "
                            "and relname <> 'migrations' and not (relrowsecurity and relforcerowsecurity)").fetchall()
    assert loose == []


@pytest.mark.parametrize("table", TABLES)
def test_an_organisation_sees_and_writes_its_own_rows_only(two, nowhere, table):
    (mine, theirs), first, _second = two
    assert nowhere.execute(f"select count(*) from {table}").fetchone() == (0,)
    assert first.execute(f"select count(*) from {table} where org_id <> %s", (mine.id,)).fetchone() == (0,)
    # neither read nor moved, whatever the statement says
    assert first.execute(f"update {table} set org_id = org_id where org_id = %s", (theirs.id,)).rowcount == 0
    assert first.execute(f"delete from {table} where org_id = %s", (theirs.id,)).rowcount == 0
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        first.execute(f"insert into {table} select (jsonb_populate_record(null::{table}, %s::jsonb)).*", (f'{{"org_id": "{theirs.id}"}}',))


def test_a_row_cannot_be_written_without_an_organisation(nowhere):
    with pytest.raises(psycopg.Error):
        nowhere.execute("insert into teams (name) values ('x')")


def test_a_row_cannot_be_moved_to_another_organisation(two):
    (_, theirs), first, _ = two
    with pytest.raises(DENIED):
        first.execute("update sites set org_id = %s", (theirs.id,))


def test_a_reference_cannot_point_into_another_organisation(two):
    _, first, second = two
    [person] = second.execute("insert into users (email, full_name) values ('a@example.com', 'A') returning id").fetchone()
    with pytest.raises(psycopg.errors.ForeignKeyViolation):
        first.execute("insert into teams (name, leader_id) values ('x', %s)", (person,))


def test_names_are_unique_in_an_organisation_only(two):
    _, first, second = two
    for connection in (first, second):
        connection.execute("insert into teams (name) values ('North')")
    with pytest.raises(psycopg.errors.UniqueViolation):
        first.execute("insert into teams (name) values ('North')")


def test_deleting_an_organisation_takes_all_of_it_and_keeps_its_address(two):
    (mine, theirs), first, second = two
    [person] = first.execute("insert into users (email, full_name) values ('a@example.com', 'A') returning id").fetchone()
    # references that refuse a delete, in both directions
    [task] = first.execute("insert into tasks (title, owner_id) values ('x', %s) returning id", (person,)).fetchone()
    first.execute("insert into task_comments (task_id, author_id, body) values (%s, %s, 'x')", (task, person))
    first.execute("insert into audit_logs (actor_id, action, entity_type) values (%s, 'x', 'x')", (person,))
    before = second.execute("select count(*) from ticket_rules").fetchone()
    owner().execute("select servie.delete_organisation(%s)", (mine.id,))
    for table in TABLES:
        assert owner().execute(f"select count(*) from servie.{table} where org_id = %s", (mine.id,)).fetchone() == (0,), table
    assert second.execute("select count(*) from ticket_rules").fetchone() == before
    assert owner().execute("select servie.address_refusal(%s)", (mine.address,)).fetchone() == ("taken",)
