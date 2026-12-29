"""The function and the self-hosted server on the same rows give the same answer, byte for byte of its
JSON. How a module shows what the public tests check only inside the Python code (hosted/README.md)."""

from __future__ import annotations

import json

import pytest

from app.models import (
    AppSetting,
    Notification,
    NotificationKind,
    OrgRole,
    OrgRoleMember,
    Role,
    Team,
    UserOverride,
)
from tests.conftest import make_user


@pytest.fixture()
def people(client, db_session):
    """A small organisation in which everybody has a seat, and some have access of their own."""
    ann = make_user(db_session, "ann@example.com", role=Role.admin, name="Ann Tan")
    bo = make_user(db_session, "bo@example.com", role=Role.engineer, name="Bo Lim")
    cy = make_user(db_session, "cy@example.com", role=Role.assistant, name="Cy")
    north, south = Team(name="North", leader_id=ann.id), Team(name="South", leader_id=bo.id)
    db_session.add_all([north, south])
    db_session.flush()
    lead, desk = OrgRole(team_id=north.id, name="Lead", lead_id=bo.id), OrgRole(team_id=south.id, name="Desk")
    db_session.add_all([lead, desk])
    db_session.flush()
    db_session.add_all([
        OrgRoleMember(role_id=desk.id, user_id=cy.id), OrgRoleMember(role_id=lead.id, user_id=cy.id),
        UserOverride(user_id=bo.id, module="tasks", level=None, scope="teams"), UserOverride(user_id=bo.id, module="admin", level="view"),
        AppSetting(key="modules_off", value=json.dumps(["leave", "tickets"])),
        AppSetting(key="weekly_recipient", value='"Sam"'), AppSetting(key="short_name", value='"R&D Tech"'),
        *(Notification(user_id=bo.id, kind=NotificationKind.comment, text=f"n{n}", actor_id=ann.id) for n in range(3)),
    ])
    db_session.commit()
    return ann, bo, cy


@pytest.mark.parametrize("path", [
    "/api/users/me", "/api/notifications", "/api/notifications?unread_only=true", "/api/settings", "/api/health",
    "/api/profile/logo", "/api/nothing",
])
def test_reading(people, same_answer, path):
    from app import org_profile

    org_profile._stale = True  # the names a new process would read at its start
    for person in people:
        same_answer(person, path)


def test_a_change(people, same_answer):
    ann, bo, _ = people
    for body in ({"org_name": " Northwind "}, {"modules_off": ["admin"]}, {"fy_start_month": 13}, {"banner": None}, {"default_profile_id": 0}):
        same_answer(ann, "/api/settings", "PATCH", json=body)
        same_answer(bo, "/api/settings", "PATCH", json=body)
