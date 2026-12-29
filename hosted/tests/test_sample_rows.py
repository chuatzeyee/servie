"""The sample data: the lists in modules/setup against the Python's and the database's, and what a
removal leaves, on rows that the self-hosted server has added."""

from __future__ import annotations

import json
import re

import pytest
from sqlalchemy import func, select

from app import pack, sample_data
from app.db import Base
from app.models import (
    AppMeta,
    Asset,
    AuditLog,
    Huddle,
    HuddleItem,
    Network,
    OrgRole,
    SampleRow,
    Site,
    StorageLoan,
    Task,
    TaskComment,
    TaskDependency,
    Team,
    TicketRow,
    User,
    Warehouse,
)
from app.tickets import Rule, _compile, classify
from harness.stack import FUNCTION_DIR, owner, token_of
from races import together
from tests.conftest import make_user

URL = "/api/setup/sample"
SETUP = FUNCTION_DIR / "modules/setup"
HEADERS = lambda: {"Authorization": f"Bearer {token_of('ann@example.com')}"}  # noqa: E731


@pytest.fixture()
def ann(client, db_session):
    return make_user(db_session, "ann@example.com", role="admin", name="Ann")


def counts(db) -> dict[str, int]:
    db.expire_all()
    return {t.name: db.scalar(select(func.count()).select_from(t)) for t in Base.metadata.sorted_tables if t.name != "audit_logs"}


def the(db, model, **values):
    db.expire_all()
    return db.query(model).filter_by(**values).first()


def remove(client) -> dict[str, str]:
    answer = client.delete(URL, headers=HEADERS())
    assert answer.status_code == 200, answer.text
    return {row["name"]: row["why"] for row in answer.json()["data"]["stays"]}


# ---------- the lists ----------


def pointers() -> set[tuple[str, str]]:
    """from.column and the table it points at, as modules/setup/kinds.ts lists them."""
    text = (SETUP / "kinds.ts").read_text("utf-8").split("POINTERS")[1]
    return {(name, to) for to, names in re.findall(r'\.\.\.pointers\("(\w+)", ((?:"[^"]+"(?: \+\s*)?)+)', text) for name in re.findall(r"\w+\.\w+", names)}


def test_every_column_that_can_point_at_a_sample_row_is_known():
    assert pointers() == {(str(column), target.table.name) for column, target in sample_data._references()}


def test_no_table_of_the_hosted_edition_s_own_points_at_one_unseen():
    """A new table that refers to people, tasks and so on has to be looked at: modules/setup/kinds.ts, or here."""
    held = owner().execute(
        "select c.conrelid::regclass::text, a.attname::text, c.confrelid::regclass::text from pg_constraint c "
        "join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey) and a.attname <> 'org_id' "
        "where c.contype = 'f' and c.connamespace = 'servie'::regnamespace").fetchall()
    plain = lambda name: name.removeprefix("servie.")  # noqa: E731
    found = {(f"{plain(table)}.{column}", plain(to)) for table, column, to in held if plain(to) in sample_data.MODELS}
    # nobody signs in as a sample person, so none can have begun an import
    no_use = {*sample_data.NO_USE, "memberships", "ticket_imports"}
    assert {one for one in found if one[0].split(".")[0] not in no_use} <= pointers()


def test_the_labels_are_what_the_starter_rules_give(client, ann, db_session):
    client.post(URL, headers=HEADERS())
    rules = _compile([Rule(*rule[:4]) for rule in pack.value("DEFAULT_RULES")])
    rows = db_session.query(TicketRow).all()
    assert len(rows) > 500 and len({row.description for row in rows}) == 12
    for row in rows:
        made = classify(row.description, "", row.category, "", rules)
        assert (row.kind, row.topic, row.application, row.team) == (made.kind, made.topic, made.application, row.assignment_group)
        assert re.fullmatch(r"UIN-\d{10}", row.caller) and re.fullmatch(r"UIN-\d{10}", row.assigned_to)


def test_the_same_rows_as_the_self_hosted_server_s(client, ann, db_session):
    """Table by table, without the tickets, which are drawn by chance."""
    kinds = [t for name, t in Base.metadata.tables.items() if name in {*sample_data.MODELS, "task_tags", "task_checklist_items", "task_milestones", "asset_movements"}
             and name not in ("survey_results", "ticket_batches")]

    def rows() -> dict[str, list]:
        plain = {t.name: [c for c in t.columns if not c.foreign_keys and not c.primary_key and c.type.python_type.__name__ != "datetime"
                          and c.name not in ("password_hash", "token_version", "model_used")] for t in kinds}
        return {name: sorted(str(tuple(row)) for row in db_session.execute(select(*columns)))
                for name, columns in plain.items() if columns}

    client.post(URL, headers=HEADERS())
    ours = rows()
    remove(client)
    sample_data.add(db_session, ann)
    assert ours == rows()


# ---------- what stays, against the Python ----------


def site(db, ann):
    db.add(Warehouse(name="Tool room", building="Sample office"))


def loan(db, ann):
    db.add(StorageLoan(asset_id=the(db, Asset, inventory_number="SAMPLE-001").id, borrower="Dana", issued_by_id=ann.id))


def comment(db, ann):
    task = the(db, Task, title="Improve Wi-Fi in the meeting rooms").id
    db.add_all([TaskComment(task_id=task, author_id=ann.id, body="Mine"), TaskComment(task_id=task, author_id=ann.id, body="Again")])


def handed_over(db, ann):
    the(db, Task, title="Label the cables in the store room").owner_id = ann.id
    huddle = Huddle(title="Ours", created_by_id=ann.id)
    db.add(huddle)
    db.flush()
    db.add(HuddleItem(huddle_id=huddle.id, title="x", task_id=the(db, Task, title="Update the guide for new joiners").id))


def both_ends(db, ann):
    mine = Task(title="Mine", owner_id=ann.id)
    db.add(mine)
    db.flush()
    db.add(TaskDependency(task_id=the(db, Task, title="Replace the oldest laptops").id, depends_on_id=mine.id))


def seats(db, ann):
    sam, kim = the(db, User, full_name="Sam Sample").id, the(db, User, full_name="Kim Sample").id
    team = Team(name="Ours", leader_id=sam)
    db.add(team)
    db.flush()
    db.add_all([OrgRole(team_id=team.id, name="Desk", lead_id=sam), *(AuditLog(actor_id=kim, action="x", entity_type="x") for _ in range(3))])


def asset_there(db, ann):
    db.add(Asset(inventory_number="MINE", network="lab", warehouse_id=the(db, Warehouse, name="Sample store room").id))


def nothing(db, ann):
    pass


@pytest.mark.parametrize("use", [nothing, site, loan, comment, handed_over, both_ends, seats, asset_there])
def test_what_stays_and_why(client, ann, db_session, same_answer, use):
    sample_data.add(db_session, ann)
    use(db_session, ann)
    db_session.commit()
    before = same_answer(ann, URL).json()["data"]
    assert (before["stays"] == []) == (use is nothing)
    mine = {t: n for t, n in counts(db_session).items()}
    stays = remove(client)
    assert stays == {row["name"]: row["why"] for row in before["stays"]}
    left = counts(db_session)
    assert left["ticket_rows"] == left["leave_entries"] == left["chat_questions"] == 0
    assert left["warehouses"] == mine["warehouses"] - (0 if use in (loan, asset_there) else 1)
    # and what the Python would make of the rest
    again = same_answer(ann, URL).json()["data"]
    assert (again["added"], again["removed"]) == ((False, False) if use is nothing else (True, True))
    assert client.post(URL, headers=HEADERS()).status_code == (201 if use is nothing else 409)


# ---------- adding ----------


def test_once_whole_or_not_at_all(client, ann, db_session):
    empty = counts(db_session)
    db_session.add(Site(key="sample-office", name="Mine"))
    db_session.commit()
    refused = client.post(URL, headers=HEADERS())  # after the people and the tasks were added
    assert (refused.status_code, "Rename it first" in refused.text) == (409, True)
    assert counts(db_session) == {**empty, "sites": empty["sites"] + 1}
    db_session.query(Site).filter_by(key="sample-office").delete()
    db_session.commit()

    assert client.post(URL, headers=HEADERS()).status_code == 201
    whole = counts(db_session)
    assert client.post(URL, headers=HEADERS()).status_code == 409
    assert counts(db_session) == whole
    assert remove(client) == {}
    assert counts(db_session) == empty
    assert client.delete(URL, headers=HEADERS()).status_code == 404


def test_two_who_add_it_at_the_same_moment(client, ann, db_session):
    add = lambda: client.post(URL, headers=HEADERS())  # noqa: E731
    held = "insert into sites (org_id, key, name) values (%s, 'sample-office', 'held')"  # undone: both then go on
    answers = together(held, (client.organisation.id,), add, add)
    assert sorted(answer.status_code for answer in answers) == [201, 409]
    assert db_session.query(User).count() == 5


def test_a_network_or_site_added_again_is_the_organisation_s_own(client, ann, db_session):
    db_session.query(Network).delete()
    db_session.commit()
    client.post(URL, headers=HEADERS())
    db_session.query(Network).delete()
    db_session.commit()
    db_session.add(Network(key="sample", name="Sample network", colour="red"))
    db_session.commit()
    assert the(db_session, SampleRow, table="networks") is None
    remove(client)
    assert the(db_session, Network).colour == "red"


def test_people_beyond_the_most_that_an_organisation_has(client, ann, db_session):
    db_session.add_all(User(email=f"{n}@example.com", full_name="x", password_hash="") for n in range(196))
    db_session.commit()
    assert client.post(URL, headers=HEADERS()).status_code == 409
    assert the(db_session, AppMeta, key="sample_data") is None


def test_a_sample_person_who_was_given_admin_goes_too(client, ann, db_session):
    client.post(URL, headers=HEADERS())
    robin = the(db_session, User, full_name="Robin Sample")
    client.put(f"/api/access/users/{robin.id}/overrides", json={"overrides": {"admin": {"level": "manage"}}}, headers=HEADERS())
    assert remove(client) == {}
    assert json.loads(db_session.query(AuditLog).order_by(AuditLog.id.desc()).first().detail) == {}
