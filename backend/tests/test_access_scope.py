"""Scope filtering for tasks, workload, leave and Home.

Fixture org: Desktop (TL T; role R1 lead A, members B, C), Field
(role R2 lead A, member D). `visible_user_ids` is exercised directly for the pure
scope math, then through the API for the route-level behaviour (invisible
single records, scoped lists/counts, and the huddle carve-out that
stays unfiltered).
"""

from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app import clock
from app.access import task_visible_clause, visible_user_ids
from app.app_settings import set_setting
from app.models import (
    AccessProfile,
    DayPart,
    LeaveEntry,
    LeaveType,
    OrgRole,
    OrgRoleMember,
    ProfileGrant,
    Role,
    Task,
    TaskCollaborator,
    TaskDependency,
    TaskStatus,
    TaskTag,
    Team,
    User,
    UserOverride,
)
from tests.conftest import login, make_user

pytestmark = pytest.mark.usefixtures("_warehouses")


def _setup_org(db) -> SimpleNamespace:
    t = make_user(db, "t@example.com", role=Role.manager, name="T")
    a = make_user(db, "a@example.com", role=Role.engineer, name="A")
    b = make_user(db, "b@example.com", role=Role.engineer, name="B")
    c = make_user(db, "c@example.com", role=Role.engineer, name="C")
    d = make_user(db, "d@example.com", role=Role.engineer, name="D")

    desktop = Team(name="Desktop", leader_id=t.id)
    field = Team(name="Field")
    db.add_all([desktop, field])
    db.flush()

    r1 = OrgRole(team_id=desktop.id, name="R1", lead_id=a.id)
    r2 = OrgRole(team_id=field.id, name="R2", lead_id=a.id)
    db.add_all([r1, r2])
    db.flush()
    db.add_all(
        [
            OrgRoleMember(role_id=r1.id, user_id=b.id),
            OrgRoleMember(role_id=r1.id, user_id=c.id),
            OrgRoleMember(role_id=r2.id, user_id=d.id),
        ]
    )
    db.commit()
    return SimpleNamespace(T=t, A=a, B=b, C=c, D=d, r1_id=r1.id, r2_id=r2.id)


def _set_scope(db, user: User, module: str, scope: str) -> None:
    row = db.get(UserOverride, (user.id, module))
    if row is None:
        db.add(UserOverride(user_id=user.id, module=module, level=None, scope=scope))
    else:
        row.scope = scope
    db.commit()


# ---------- visible_user_ids: pure scope math ----------


def test_scope_own(db_session):
    org = _setup_org(db_session)
    _set_scope(db_session, org.B, "tasks", "own")
    assert visible_user_ids(db_session, org.B, "tasks") == {org.B.id}


def test_scope_roles_member_sees_fellow_members(db_session):
    org = _setup_org(db_session)
    _set_scope(db_session, org.B, "tasks", "roles")
    assert visible_user_ids(db_session, org.B, "tasks") == {org.A.id, org.B.id, org.C.id}


def test_scope_roles_ic_across_teams(db_session):
    org = _setup_org(db_session)
    _set_scope(db_session, org.A, "tasks", "roles")
    assert visible_user_ids(db_session, org.A, "tasks") == {
        org.A.id,
        org.B.id,
        org.C.id,
        org.D.id,
    }


def test_scope_teams_leader(db_session):
    org = _setup_org(db_session)
    _set_scope(db_session, org.T, "tasks", "teams")
    assert visible_user_ids(db_session, org.T, "tasks") == {
        org.T.id,
        org.A.id,
        org.B.id,
        org.C.id,
    }


def test_scope_no_positions(db_session):
    org = _setup_org(db_session)
    lone = make_user(db_session, "lone@example.com", role=Role.engineer, name="Lone")
    _set_scope(db_session, lone, "tasks", "roles")
    assert visible_user_ids(db_session, lone, "tasks") == {lone.id}
    _set_scope(db_session, lone, "tasks", "teams")
    assert visible_user_ids(db_session, lone, "tasks") == {lone.id}


# ---------- tasks: visibility and edit gating ----------


def test_invisible_task_404(client, db_session):
    org = _setup_org(db_session)
    _set_scope(db_session, org.B, "tasks", "roles")
    task = Task(title="D's task", owner_id=org.D.id)
    db_session.add(task)
    db_session.commit()

    token = login(client, "b@example.com")
    resp = client.get(
        f"/api/tasks/{task.id}", headers={"Authorization": f"Bearer {token}"}
    )
    assert resp.status_code == 404, resp.text


def test_manage_cannot_edit_outside_scope(client, db_session):
    org = _setup_org(db_session)
    # Team Leader profile: tasks manage, scope narrowed to "teams" -> Desktop only.
    _set_scope(db_session, org.T, "tasks", "teams")
    task = Task(title="D's task", owner_id=org.D.id)
    db_session.add(task)
    db_session.commit()

    token = login(client, "t@example.com")
    resp = client.patch(
        f"/api/tasks/{task.id}",
        json={"title": "hacked"},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert resp.status_code in (403, 404), resp.text


def test_list_tasks_filtered_by_scope(client, db_session):
    org = _setup_org(db_session)
    _set_scope(db_session, org.B, "tasks", "roles")
    visible = Task(title="A's task", owner_id=org.A.id)
    hidden = Task(title="D's task", owner_id=org.D.id)
    db_session.add_all([visible, hidden])
    db_session.commit()

    token = login(client, "b@example.com")
    resp = client.get("/api/tasks", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200, resp.text
    titles = {t["title"] for t in resp.json()["data"]}
    assert "A's task" in titles
    assert "D's task" not in titles


# ---------- Home: dashboard follows the tasks scope ----------


def test_dashboard_counts_follow_tasks_scope(client, db_session):
    org = _setup_org(db_session)
    _set_scope(db_session, org.B, "tasks", "roles")
    visible_task = Task(title="B's blocked task", owner_id=org.B.id, status=TaskStatus.blocked)
    hidden_task = Task(title="D's blocked task", owner_id=org.D.id, status=TaskStatus.blocked)
    db_session.add_all([visible_task, hidden_task])
    db_session.commit()

    token = login(client, "b@example.com")
    resp = client.get("/api/dashboard", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    blocked_titles = {t["title"] for t in data["blocked"]}
    assert "B's blocked task" in blocked_titles
    assert "D's blocked task" not in blocked_titles
    assert data["status_counts"].get("blocked") == 1


# ---------- Huddles stay unfiltered (shared team screen) ----------


def test_huddles_unfiltered(client, db_session):
    org = _setup_org(db_session)
    _set_scope(db_session, org.B, "tasks", "roles")
    flagged = Task(title="D's flagged task", owner_id=org.D.id, raise_at_huddle=True)
    db_session.add(flagged)
    db_session.commit()

    t_token = login(client, "t@example.com")
    resp = client.post(
        "/api/huddles",
        json={"title": "Weekly", "scheduled_for": clock.today().isoformat()},
        headers={"Authorization": f"Bearer {t_token}"},
    )
    assert resp.status_code == 201, resp.text
    huddle_id = resp.json()["data"]["id"]

    resp = client.post(
        f"/api/huddles/{huddle_id}/agenda/auto",
        headers={"Authorization": f"Bearer {t_token}"},
    )
    assert resp.status_code == 200, resp.text

    b_token = login(client, "b@example.com")
    resp = client.get(
        f"/api/huddles/{huddle_id}", headers={"Authorization": f"Bearer {b_token}"}
    )
    assert resp.status_code == 200, resp.text
    titles = {i["title"] for i in resp.json()["data"]["items"]}
    assert "D's flagged task" in titles


def test_a_huddle_shows_nothing_of_a_task_to_somebody_without_tasks(client, db_session):
    org = _setup_org(db_session)
    task = Task(title="Secret plan", description="All of it", owner_id=org.D.id)
    db_session.add(task)
    db_session.add(UserOverride(user_id=org.B.id, module="tasks", level="hidden"))
    db_session.commit()
    t, b = ({"Authorization": f"Bearer {login(client, f'{who}@example.com')}"} for who in "tb")
    huddle = client.post("/api/huddles", json={"title": "Weekly"}, headers=t).json()["data"]["id"]
    items = f"/api/huddles/{huddle}/items"
    assert client.post(items, json={"task_id": task.id, "notes": "Secret note"}, headers=t).status_code == 201
    client.post(items, json={"title": "Any other business"}, headers=t)

    def seen(headers) -> str:
        return client.get("/api/huddles", headers=headers).text + client.get(f"/api/huddles/{huddle}", headers=headers).text

    def switch(*off: str) -> None:
        set_setting(db_session, "modules_off", list(off))
        db_session.commit()

    for off in ((), ("tasks",)):  # switching Tasks off for everybody does not bring the title back
        switch(*off)
        assert "Secret" not in seen(b) and "All of it" not in seen(b) and "Any other business" in seen(b), off
        assert "Secret plan" in seen(t), off

    switch()  # nor can somebody who runs huddles read a title by adding the task
    db_session.add(UserOverride(user_id=org.B.id, module="huddles", level="manage"))
    db_session.commit()
    assert client.post(items, json={"task_id": task.id}, headers=b).status_code == 404


def test_a_mention_reaches_only_those_who_may_see_the_task(client, db_session):
    org = _setup_org(db_session)
    _set_scope(db_session, org.B, "tasks", "own")
    db_session.add(UserOverride(user_id=org.C.id, module="tasks", level="hidden"))
    for user, name in ((org.A, "Ann"), (org.B, "Bob"), (org.C, "Cat")):
        user.full_name = name
    task = Task(title="D's task", owner_id=org.D.id)
    db_session.add(task)
    db_session.commit()
    headers = {who: {"Authorization": f"Bearer {login(client, f'{who}@example.com')}"} for who in "abcd"}
    resp = client.post(f"/api/tasks/{task.id}/comments", json={"body": "@ann @bob @cat look"}, headers=headers["d"])
    assert resp.status_code == 201, resp.text
    told = {who: client.get("/api/notifications", headers=headers[who]).json()["data"]["items"] for who in "abc"}
    assert [who for who, items in told.items() if any(i["kind"] == "mention" for i in items)] == ["a"]


# ---------- Workload: rows follow the workload scope ----------


def test_workload_rows_follow_workload_scope(client, db_session):
    org = _setup_org(db_session)
    _set_scope(db_session, org.B, "workload", "roles")

    token = login(client, "b@example.com")
    resp = client.get("/api/workload", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200, resp.text
    names = {row["user"]["full_name"] for row in resp.json()["data"]}
    assert names == {"A", "B", "C"}


# ---------- Leave: list and board follow the leave scope ----------


def test_leave_list_and_board_follow_leave_scope(client, db_session):
    org = _setup_org(db_session)
    _set_scope(db_session, org.B, "leave", "roles")
    visible_entry = LeaveEntry(
        user_id=org.A.id,
        leave_type=LeaveType.annual,
        start_date=clock.today(),
        end_date=clock.today(),
        day_part=DayPart.full,
    )
    hidden_entry = LeaveEntry(
        user_id=org.D.id,
        leave_type=LeaveType.annual,
        start_date=clock.today(),
        end_date=clock.today(),
        day_part=DayPart.full,
    )
    db_session.add_all([visible_entry, hidden_entry])
    db_session.commit()

    token = login(client, "b@example.com")
    headers = {"Authorization": f"Bearer {token}"}

    resp = client.get("/api/leave", headers=headers)
    assert resp.status_code == 200, resp.text
    owner_ids = {e["user"]["id"] for e in resp.json()["data"]}
    assert org.A.id in owner_ids
    assert org.D.id not in owner_ids

    resp = client.get("/api/leave/board", headers=headers)
    assert resp.status_code == 200, resp.text
    board_ids = {e["user"]["id"] for e in resp.json()["data"]["entries"]}
    assert org.A.id in board_ids
    assert org.D.id not in board_ids


def test_leave_manage_cannot_act_outside_scope(client, db_session):
    org = _setup_org(db_session)
    head = make_user(db_session, "head2@example.com", role=Role.admin, name="Head2")
    db_session.add(OrgRoleMember(role_id=org.r1_id, user_id=head.id))
    db_session.commit()
    _set_scope(db_session, head, "leave", "teams")  # Head: leave manage, scoped to teams

    entry = LeaveEntry(
        user_id=org.D.id,
        leave_type=LeaveType.annual,
        start_date=clock.today(),
        end_date=clock.today(),
        day_part=DayPart.full,
    )
    db_session.add(entry)
    db_session.commit()

    token = login(client, "head2@example.com")
    resp = client.delete(
        f"/api/leave/{entry.id}", headers={"Authorization": f"Bearer {token}"}
    )
    assert resp.status_code == 403, resp.text


# --- CRITICAL: dependency lookups must not leak linked, invisible tasks ---


def test_dependencies_hide_invisible_linked_tasks(client, db_session):
    org = _setup_org(db_session)
    _set_scope(db_session, org.B, "tasks", "roles")  # B sees A, B, C -- not D
    a_task = Task(title="A's task", owner_id=org.A.id)
    d_task = Task(title="D's task", owner_id=org.D.id)
    db_session.add_all([a_task, d_task])
    db_session.commit()
    db_session.add(TaskDependency(task_id=a_task.id, depends_on_id=d_task.id))
    db_session.commit()

    token = login(client, "b@example.com")
    resp = client.get(
        f"/api/tasks/{a_task.id}/dependencies", headers={"Authorization": f"Bearer {token}"}
    )
    assert resp.status_code == 200, resp.text
    blocked_by_titles = {d["depends_on"]["title"] for d in resp.json()["data"]["blocked_by"]}
    assert "D's task" not in blocked_by_titles


def test_dependents_hide_invisible_linked_tasks(client, db_session):
    org = _setup_org(db_session)
    _set_scope(db_session, org.B, "tasks", "roles")  # B sees A, B, C -- not D
    a_task = Task(title="A's task", owner_id=org.A.id)
    d_task = Task(title="D's task", owner_id=org.D.id)
    db_session.add_all([a_task, d_task])
    db_session.commit()
    # d_task is blocked by a_task -> a_task "blocks" d_task.
    db_session.add(TaskDependency(task_id=d_task.id, depends_on_id=a_task.id))
    db_session.commit()

    token = login(client, "b@example.com")
    resp = client.get(
        f"/api/tasks/{a_task.id}/dependencies", headers={"Authorization": f"Bearer {token}"}
    )
    assert resp.status_code == 200, resp.text
    blocks_titles = {d["task"]["title"] for d in resp.json()["data"]["blocks"]}
    assert "D's task" not in blocks_titles


# --- IMPORTANT: add_dependency must not probe for hidden tasks ---


def test_add_dependency_on_invisible_task_404(client, db_session):
    org = _setup_org(db_session)
    _set_scope(db_session, org.B, "tasks", "roles")  # B sees A, B, C -- not D
    visible = Task(title="B's task", owner_id=org.B.id)
    hidden = Task(title="D's task", owner_id=org.D.id)
    db_session.add_all([visible, hidden])
    db_session.commit()

    token = login(client, "b@example.com")
    resp = client.post(
        f"/api/tasks/{visible.id}/dependencies",
        json={"depends_on_id": hidden.id},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert resp.status_code == 404, resp.text
    assert resp.json()["detail"] == "Dependency task not found"


def test_add_dependency_on_missing_task_same_404_as_invisible(client, db_session):
    org = _setup_org(db_session)
    _set_scope(db_session, org.B, "tasks", "roles")
    visible = Task(title="B's task", owner_id=org.B.id)
    db_session.add(visible)
    db_session.commit()

    token = login(client, "b@example.com")
    resp = client.post(
        f"/api/tasks/{visible.id}/dependencies",
        json={"depends_on_id": visible.id + 999_000},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert resp.status_code == 404, resp.text
    assert resp.json()["detail"] == "Dependency task not found"


# --- IMPORTANT: every {task_id} route 404s identically for an invisible task ---


@pytest.mark.parametrize(
    "method, suffix, body",
    [
        ("GET", "", None),
        ("PATCH", "", {"title": "hacked"}),
        ("PATCH", "/status", {"status": "in_progress"}),
        ("DELETE", "", None),
        ("POST", "/comments", {"body": "hi"}),
        ("PUT", "/checklist", []),
        ("PUT", "/milestones", []),
        ("GET", "/dependencies", None),
        ("GET", "/activity", None),
    ],
)
def test_invisible_task_404_on_every_task_id_route(client, db_session, method, suffix, body):
    org = _setup_org(db_session)
    _set_scope(db_session, org.B, "tasks", "roles")  # B sees A, B, C -- not D
    task = Task(title="D's task", owner_id=org.D.id)
    db_session.add(task)
    db_session.commit()

    token = login(client, "b@example.com")
    resp = client.request(
        method,
        f"/api/tasks/{task.id}{suffix}",
        json=body,
        headers={"Authorization": f"Bearer {token}"},
    )
    assert resp.status_code == 404, resp.text


def test_invisible_task_404_on_add_dependency(client, db_session):
    org = _setup_org(db_session)
    _set_scope(db_session, org.B, "tasks", "roles")
    hidden = Task(title="D's task", owner_id=org.D.id)
    visible = Task(title="B's task", owner_id=org.B.id)
    db_session.add_all([hidden, visible])
    db_session.commit()

    token = login(client, "b@example.com")
    resp = client.post(
        f"/api/tasks/{hidden.id}/dependencies",
        json={"depends_on_id": visible.id},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert resp.status_code == 404, resp.text


def test_invisible_task_404_on_remove_dependency(client, db_session):
    org = _setup_org(db_session)
    _set_scope(db_session, org.B, "tasks", "roles")
    hidden = Task(title="D's task", owner_id=org.D.id)
    other = Task(title="D's other task", owner_id=org.D.id)
    db_session.add_all([hidden, other])
    db_session.commit()
    dep = TaskDependency(task_id=hidden.id, depends_on_id=other.id)
    db_session.add(dep)
    db_session.commit()

    token = login(client, "b@example.com")
    resp = client.delete(
        f"/api/tasks/{hidden.id}/dependencies/{dep.id}",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert resp.status_code == 404, resp.text


def test_collaborator_sees_task_with_owner_outside_scope(client, db_session):
    org = _setup_org(db_session)
    _set_scope(db_session, org.B, "tasks", "roles")  # B's scope: A, B, C -- not D
    task = Task(title="D's task, B collaborating", owner_id=org.D.id)
    db_session.add(task)
    db_session.flush()
    db_session.add(TaskCollaborator(task_id=task.id, user_id=org.B.id))
    db_session.commit()

    token = login(client, "b@example.com")
    resp = client.get(
        f"/api/tasks/{task.id}", headers={"Authorization": f"Bearer {token}"}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["data"]["title"] == "D's task, B collaborating"


# --- list_tags only returns tags on visible tasks ---


def test_list_tags_filtered_by_scope(client, db_session):
    org = _setup_org(db_session)
    _set_scope(db_session, org.B, "tasks", "roles")  # B sees A, B, C -- not D
    visible = Task(title="A's task", owner_id=org.A.id)
    hidden = Task(title="D's task", owner_id=org.D.id)
    db_session.add_all([visible, hidden])
    db_session.commit()
    db_session.add_all(
        [
            TaskTag(task_id=visible.id, tag="visible-only"),
            TaskTag(task_id=hidden.id, tag="hidden-only"),
        ]
    )
    db_session.commit()

    token = login(client, "b@example.com")
    resp = client.get("/api/tasks/tags", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200, resp.text
    tags = set(resp.json()["data"])
    assert "visible-only" in tags
    assert "hidden-only" not in tags


# --- a write that takes a task out of the caller's scope still returns it ---


def test_update_that_removes_self_as_collaborator_still_returns_task(client, db_session):
    org = _setup_org(db_session)
    _set_scope(db_session, org.B, "tasks", "own")  # B only sees own tasks + collaborations
    task = Task(title="A's task, B collaborating", owner_id=org.A.id)
    db_session.add(task)
    db_session.flush()
    db_session.add(TaskCollaborator(task_id=task.id, user_id=org.B.id))
    db_session.commit()

    token = login(client, "b@example.com")
    headers = {"Authorization": f"Bearer {token}"}
    # Sanity: B can see it before the edit.
    resp = client.get(f"/api/tasks/{task.id}", headers=headers)
    assert resp.status_code == 200, resp.text

    resp = client.patch(
        f"/api/tasks/{task.id}", json={"collaborator_ids": []}, headers=headers
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["data"]["title"] == "A's task, B collaborating"

    # B is now outside their own scope for this task: a fresh GET 404s.
    resp = client.get(f"/api/tasks/{task.id}", headers=headers)
    assert resp.status_code == 404, resp.text


# --- visible_user_ids fails closed, not open ---


def test_visible_user_ids_fails_closed_for_unknown_module(db_session):
    user = make_user(db_session, "unknown-module@example.com", role=Role.engineer, name="U")
    assert visible_user_ids(db_session, user, "not_a_real_module") == {user.id}


def test_visible_user_ids_fails_closed_when_scoped_module_has_no_scope_recorded(db_session):
    user = make_user(db_session, "broken-profile@example.com", role=Role.engineer, name="U")
    profile = AccessProfile(name="Broken Profile")
    db_session.add(profile)
    db_session.flush()
    db_session.add(ProfileGrant(profile_id=profile.id, module="tasks", level="edit", scope=None))
    user.profile_id = profile.id
    db_session.commit()

    assert visible_user_ids(db_session, user, "tasks") == {user.id}


def test_task_visible_clause_is_none_for_everyone():
    assert task_visible_clause(None) is None


# --- vacant seats contribute nothing; teams scope reachable via lead seat ---


def test_vacant_ic_seat_contributes_nothing(db_session):
    org = _setup_org(db_session)
    desktop = db_session.scalar(select(Team).where(Team.name == "Desktop"))
    vacant_role = OrgRole(team_id=desktop.id, name="Vacant", lead_id=None)
    db_session.add(vacant_role)
    db_session.flush()
    extra = make_user(db_session, "extra@example.com", role=Role.engineer, name="Extra")
    db_session.add(OrgRoleMember(role_id=vacant_role.id, user_id=extra.id))
    db_session.commit()
    _set_scope(db_session, extra, "tasks", "roles")

    assert visible_user_ids(db_session, extra, "tasks") == {extra.id}


def test_vacant_team_leader_contributes_nothing(db_session):
    team = Team(name="Leaderless", leader_id=None)
    db_session.add(team)
    db_session.flush()
    lead = make_user(db_session, "lead-no-leader@example.com", role=Role.engineer, name="Lead")
    role = OrgRole(team_id=team.id, name="Role", lead_id=lead.id)
    db_session.add(role)
    db_session.commit()
    _set_scope(db_session, lead, "tasks", "teams")

    assert visible_user_ids(db_session, lead, "tasks") == {lead.id}


def test_teams_scope_reached_via_ic_not_leader(db_session):
    leader = make_user(db_session, "leader-only@example.com", role=Role.manager, name="Leader")
    lead_user = make_user(db_session, "lead-only@example.com", role=Role.engineer, name="Lead")
    member_user = make_user(db_session, "member-only@example.com", role=Role.engineer, name="Member")

    team = Team(name="Ops", leader_id=leader.id)
    db_session.add(team)
    db_session.flush()
    role = OrgRole(team_id=team.id, name="Lead Role", lead_id=lead_user.id)
    db_session.add(role)
    db_session.flush()
    db_session.add(OrgRoleMember(role_id=role.id, user_id=member_user.id))
    db_session.commit()

    _set_scope(db_session, lead_user, "tasks", "teams")
    assert visible_user_ids(db_session, lead_user, "tasks") == {
        leader.id,
        lead_user.id,
        member_user.id,
    }


# ---------- Home: sections the viewer can't see come back empty ----------


def _hide(db, user: User, module: str) -> None:
    db.add(UserOverride(user_id=user.id, module=module, level="hidden", scope=None))
    db.commit()


def test_dashboard_empty_task_sections_when_tasks_hidden(client, db_session):
    from app.models import Asset, StorageLoan, Warehouse

    viewer = make_user(db_session, "no-tasks@example.com", role=Role.engineer)
    other = make_user(db_session, "other-owner@example.com", role=Role.engineer)
    db_session.add_all(
        [
            Task(title="Viewer's blocked task", owner_id=viewer.id, status=TaskStatus.blocked),
            Task(title="Other's blocked task", owner_id=other.id, status=TaskStatus.blocked),
        ]
    )
    warehouse = db_session.scalar(select(Warehouse).limit(1))
    asset = Asset(inventory_number="INV-DASH-1", network="lab", warehouse_id=warehouse.id)
    db_session.add(asset)
    db_session.flush()
    db_session.add(StorageLoan(asset_id=asset.id, borrower="Someone", issued_by_id=viewer.id))
    db_session.commit()
    _hide(db_session, viewer, "tasks")

    token = login(client, "no-tasks@example.com")
    resp = client.get("/api/dashboard", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    for section in ("my_tasks", "overdue", "blocked", "needs_support", "upcoming_approvals"):
        assert data[section] == [], section
    assert data["status_counts"] == {}
    # inventory is still visible to this viewer
    assert data["asset_count"] == 1
    assert data["open_storage_loans"] == 1


def test_dashboard_zero_inventory_counts_when_inventory_hidden(client, db_session):
    from app.models import Asset, StorageLoan, Warehouse

    viewer = make_user(db_session, "no-inventory@example.com", role=Role.engineer)
    db_session.add(Task(title="Still visible", owner_id=viewer.id, status=TaskStatus.blocked))
    warehouse = db_session.scalar(select(Warehouse).limit(1))
    asset = Asset(inventory_number="INV-DASH-2", network="lab", warehouse_id=warehouse.id)
    db_session.add(asset)
    db_session.flush()
    db_session.add(StorageLoan(asset_id=asset.id, borrower="Someone", issued_by_id=viewer.id))
    db_session.commit()
    _hide(db_session, viewer, "inventory")

    token = login(client, "no-inventory@example.com")
    resp = client.get("/api/dashboard", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    assert data["asset_count"] == 0
    assert data["open_storage_loans"] == 0
    assert [t["title"] for t in data["blocked"]] == ["Still visible"]
