"""Access, the organisation's teams, people and the history, against the self-hosted server on the same rows."""

from __future__ import annotations

import datetime
import json

import pytest

from app.models import (
    AccessProfile,
    AppSetting,
    Asset,
    AuditLog,
    Huddle,
    JobTitle,
    LeaveEntry,
    LeaveType,
    OrgRole,
    OrgRoleMember,
    Role,
    StorageLoan,
    Task,
    Team,
    User,
    UserOverride,
    UserStatus,
    Warehouse,
)
from harness.stack import token_of
from races import together
from tests.conftest import make_user


@pytest.fixture()
def everybody(client, db_session):
    """Five people in every state, two teams, and a history of all kinds with some odd lines in it."""
    db = db_session
    ann = make_user(db, "ann@example.com", role=Role.admin, name="Ann Tan")
    bo = make_user(db, "bo@example.com", role=Role.engineer, name="Bo Lim")
    cy = make_user(db, "cy@example.com", role=Role.assistant, name="bo lim")
    make_user(db, "di@example.com", status=UserStatus.disabled, name="Di")
    make_user(db, "ed@example.com", status=UserStatus.pending, name="\u00c9d")
    north, south = Team(name="North", leader_id=ann.id), Team(name="South")
    room = Warehouse(name="Room", building="Main office")
    db.add_all([north, south, room])
    db.flush()
    lead, desk = OrgRole(team_id=north.id, name="Lead", lead_id=bo.id), OrgRole(team_id=north.id, name="Desk")
    asset = Asset(inventory_number="A-1", network="lab", warehouse_id=room.id)
    task, huddle = Task(title="T" * 90 + "\U0001f600", owner_id=bo.id), Huddle(title="Monday", created_by_id=ann.id)
    db.add_all([lead, desk, asset, task, huddle])
    db.flush()
    day = datetime.date(2026, 10, 1)
    leave = LeaveEntry(user_id=bo.id, leave_type=LeaveType.annual, start_date=day, end_date=day)
    loan = StorageLoan(asset_id=asset.id, borrower="x", issued_by_id=ann.id)
    db.add_all([leave, loan, OrgRoleMember(role_id=desk.id, user_id=cy.id), OrgRoleMember(role_id=desk.id, user_id=bo.id),
                UserOverride(user_id=bo.id, module="tasks", scope="own"), UserOverride(user_id=cy.id, module="tickets", level="hidden"),
                AppSetting(key="modules_off", value='["leave"]')])
    db.flush()
    lines = [
        ("create_task", "task", task.id, '{"a": 1}'), ("x", "asset", asset.id, ""), ("x", "loan", loan.id, "[1, 2]"), ("x", "huddle", huddle.id, "not json"),
        ("x", "leave", leave.id, "null"), ("x", "warehouse", room.id, "3"), ("x", "task", 0, "{}"), ("x", "task", None, "{}"), ("x", "nothing", 1, "{}"),
        ("org", "team", north.id, "{}"), ("org_create_team", "team", north.id, "{}"), ("organise", "team", 1, "{}"), ("view_as_start", "user", bo.id, "{}"),
        ("viewXas_start", "user", bo.id, "{}"), ("approve_user", "user", bo.id, '{"before": {"n": null}}'), ("user_set_profile", "user", cy.id, "[]"),
        ("setting_update", "setting", None, "{}"), ("profile", "profile", 1, "oops"),
    ]
    for at, (action, kind, entity, detail) in enumerate(lines):
        db.add(AuditLog(actor_id=[ann.id, bo.id, None][at % 3], action=action, entity_type=kind, entity_id=entity, detail=detail))
        db.flush()
    db.commit()
    return ann, bo, cy


def numbers(db, client) -> dict:
    first = lambda model, **by: db.query(model).filter_by(**by).first().id  # noqa: E731
    return {
        "ann": first(User, email="ann@example.com"), "bo": first(User, email="bo@example.com"), "cy": first(User, email="cy@example.com"),
        "di": first(User, email="di@example.com"), "ed": first(User, email="ed@example.com"), "north": first(Team, name="North"),
        "south": first(Team, name="South"), "desk": first(OrgRole, name="Desk"), "head": first(AccessProfile, name="Head"),
        "engineer": first(AccessProfile, name="Engineer"), "title": first(JobTitle, name="Engineer"),
        "line": db.query(AuditLog).order_by(AuditLog.id).all()[9].id, "none": 2**31 - 1,
    }


@pytest.mark.parametrize("path", [
    "/api/access/modules", "/api/access/profiles", "/api/access/users/{bo}", "/api/access/users/{cy}", "/api/access/users/{none}",
    "/api/access/users/x", "/api/access/history", "/api/access/history?limit=2", "/api/access/history?limit=-5", "/api/access/history?limit=9999",
    *(f"/api/access/history?kind={kind}" for kind in ("org", "profile", "override", "user", "setting", "view_as", "nothing", "")),
    "/api/access/history?user_id={bo}", "/api/access/history?user_id={bo}&kind=user&before_id={line}",
    "/api/activity", "/api/activity?limit=3", "/api/activity?limit=0", "/api/activity?before_id={line}&limit=500", "/api/activity?limit=x",
    "/api/org", "/api/users", "/api/users?status_filter=", "/api/users?status_filter=active", "/api/users?status_filter=pending",
    "/api/users?status_filter=nobody",
])
def test_reading(everybody, db_session, client, same_answer, path):
    for person in everybody:
        same_answer(person, path.format(**numbers(db_session, client)))


REFUSED = [
    ("POST", "/api/access/profiles", {"name": "Engineer"}), ("POST", "/api/access/profiles", {"name": "New", "copy_from": "{none}"}),
    ("POST", "/api/access/profiles", {"name": ""}), ("PATCH", "/api/access/profiles/{engineer}", {"name": "Head"}),
    ("PATCH", "/api/access/profiles/{none}", {"name": "x"}), ("DELETE", "/api/access/profiles/{engineer}", None), ("DELETE", "/api/access/profiles/{none}", None),
    *(("PATCH", "/api/access/profiles/{engineer}", {"grants": grants}) for grants in (
        {"nothing": {"level": "view"}}, {"it's": {"level": "view"}}, {"a\"b'c\\": {"level": "view"}}, {"tasks": {"level": "Manage"}},
        {"tasks": {"level": "view", "scope": "all"}}, {"tickets": {"level": "view", "scope": "own"}}, {"tasks": {}}, {"tasks": None})),
    *(("PUT", "/api/access/users/{bo}/overrides", {"overrides": overrides}) for overrides in (
        {"nothing": {"level": "view"}}, {"tasks": {}}, {"tasks": {"level": None, "scope": None}}, {"tickets": {"scope": "own"}}, {"tasks": {"level": ""}},
        {"tasks": {"scope": "none"}})),
    ("PUT", "/api/access/users/{none}/overrides", {"overrides": {}}), ("PUT", "/api/access/users/{bo}/profile", {"profile_id": "{none}"}),
    ("PUT", "/api/access/users/{none}/profile", {"profile_id": "{none}"}), ("PUT", "/api/access/users/{ann}/profile", {"profile_id": "{engineer}"}),
    ("PUT", "/api/access/users/{ann}/overrides", {"overrides": {"admin": {"level": "hidden"}}}),
    ("POST", "/api/access/view-as/{ann}", None), ("POST", "/api/access/view-as/{di}", None), ("POST", "/api/access/view-as/{none}", None),
    ("POST", "/api/access/view-as/end", {"target_id": "{none}"}),
    ("POST", "/api/org/titles", {"name": "Engineer"}), ("PATCH", "/api/org/titles/{title}", {"name": None}), ("PATCH", "/api/org/titles/{title}", {"name": "Head"}),
    ("PATCH", "/api/org/titles/{none}", {"sort": 1}), ("DELETE", "/api/org/titles/{none}", None), ("PUT", "/api/org/titles/order", {"ids": ["{title}"]}),
    ("PUT", "/api/org/titles/order", {"ids": []}), ("POST", "/api/org/teams", {"name": "North"}), ("PATCH", "/api/org/teams/{north}", {"leader_id": "{none}"}),
    ("PATCH", "/api/org/teams/{north}", {"name": None}), ("PATCH", "/api/org/teams/{none}", {}), ("DELETE", "/api/org/teams/{north}", None),
    ("DELETE", "/api/org/teams/{none}", None), ("POST", "/api/org/roles", {"team_id": "{none}", "name": "x"}),
    ("POST", "/api/org/roles", {"team_id": "{north}", "name": "x", "lead_id": "{none}"}), ("POST", "/api/org/roles", {"team_id": "{north}", "name": "Desk"}),
    ("PATCH", "/api/org/roles/{desk}", {"team_id": None}), ("PATCH", "/api/org/roles/{desk}", {"team_id": "{none}"}),
    ("PATCH", "/api/org/roles/{desk}", {"lead_id": "{none}"}), ("PATCH", "/api/org/roles/{none}", {}), ("DELETE", "/api/org/roles/{none}", None),
    ("PUT", "/api/org/roles/{desk}/members", {"user_ids": ["{none}", "{bo}", 7]}), ("PUT", "/api/org/roles/{desk}/members", {"user_ids": ["{di}"]}),
    ("PUT", "/api/org/roles/{none}/members", {"user_ids": []}),
    ("PATCH", "/api/users/{bo}", {"job_title_id": "{none}"}), ("PATCH", "/api/users/{bo}", {"full_name": None}), ("PATCH", "/api/users/{none}", {}),
    ("DELETE", "/api/users/{ann}", None), ("DELETE", "/api/users/{bo}", None), ("DELETE", "/api/users/{none}", None),
    ("POST", "/api/users/{ann}/disable", None), ("POST", "/api/users/{none}/disable", None), ("POST", "/api/users/{none}/approve", {}),
]


def filled(value, ids):
    """The same body with the numbers in place of their names."""
    if isinstance(value, dict):
        return {key: filled(item, ids) for key, item in value.items()}
    if isinstance(value, list):
        return [filled(item, ids) for item in value]
    return ids[value[1:-1]] if isinstance(value, str) and value.startswith("{") else value


@pytest.mark.parametrize(("method", "path", "body"), REFUSED)
def test_refusals_say_the_same_and_change_nothing(everybody, db_session, client, same_answer, method, path, body):
    ids = numbers(db_session, client)
    before = db_session.query(AuditLog).count()
    for person in everybody[:2]:
        answer = same_answer(person, path.format(**ids), method, **({"json": filled(body, ids)} if body is not None else {}))
        assert answer.status_code >= 400
    assert db_session.query(AuditLog).count() == before


@pytest.mark.parametrize(("method", "path", "body"), [
    ("PATCH", "/api/access/profiles/{engineer}", {"name": " Engineers ", "grants": {"tasks": {"level": "manage", "scope": "teams"}, "tickets": {"level": "hidden"}}}),
    ("PATCH", "/api/access/profiles/{engineer}", {"grants": {"leave": {"level": "view"}}}), ("PATCH", "/api/access/profiles/{engineer}", {}),
    ("PUT", "/api/access/users/{bo}/overrides", {"overrides": {"tickets": {"level": "hidden"}, "tasks": {"scope": "roles"}, "leave": {"level": "manage", "scope": "own"}}}),
    ("PUT", "/api/access/users/{cy}/overrides", {"overrides": {}}), ("PUT", "/api/access/users/{bo}/profile", {"profile_id": "{head}"}),
    ("POST", "/api/access/view-as/end", {"target_id": "{bo}"}),
    ("PATCH", "/api/org/titles/{title}", {"name": "Boss", "sort": -3}), ("PATCH", "/api/org/titles/{title}", {}),
    ("PATCH", "/api/org/teams/{north}", {"name": "Up", "leader_id": None}), ("PATCH", "/api/org/roles/{desk}", {"team_id": "{south}", "lead_id": "{cy}"}),
    ("PUT", "/api/org/roles/{desk}/members", {"user_ids": ["{cy}", "{ann}", "{cy}"]}), ("PUT", "/api/org/roles/{desk}/members", {"user_ids": []}),
    ("PATCH", "/api/users/{bo}", {"title": "Lead", "job_title_id": "{title}"}), ("PATCH", "/api/users/{bo}", {}),
    ("POST", "/api/users/{ed}/approve", {}), ("POST", "/api/users/{ed}/approve", {"profile_id": "{none}"}), ("POST", "/api/users/{di}/approve", {"profile_id": "{head}"}),
    ("POST", "/api/users/{bo}/disable", None),
])
def test_changes_that_can_be_made_twice(everybody, db_session, client, same_answer, method, path, body):
    """Both make the change, each on what the other left; the second time round the history says the same."""
    ids, ann = numbers(db_session, client), everybody[0]
    for _ in range(2):
        answer = same_answer(ann, path.format(**ids), method, **({"json": filled(body, ids)} if body is not None else {}))
        assert answer.status_code == 200, answer.text
    ours, theirs = db_session.query(AuditLog).order_by(AuditLog.id.desc()).limit(2).all()[::-1]
    told = lambda line: (line.actor_id, line.action, line.entity_type, line.entity_id, json.loads(line.detail))  # noqa: E731
    assert told(ours) == told(theirs)


def test_the_order_of_titles(everybody, db_session, client, same_answer):
    ids = [t.id for t in db_session.query(JobTitle).order_by(JobTitle.sort)]
    for order in (ids[::-1], [*ids, ids[0]], ids):
        same_answer(everybody[0], "/api/org/titles/order", "PUT", json={"ids": order})


def test_members_saved_twice_at_the_same_moment(everybody, db_session, client):
    ids = numbers(db_session, client)
    headers = {"Authorization": f"Bearer {token_of('ann@example.com')}"}
    save = lambda: client.put(f"/api/org/roles/{ids['desk']}/members", json={"user_ids": [ids["ann"], ids["cy"]]}, headers=headers)  # noqa: E731
    answers = together("select 1 from org_roles where id = %s for update", (ids["desk"],), save, save, save)
    assert [answer.status_code for answer in answers] == [200] * 3
