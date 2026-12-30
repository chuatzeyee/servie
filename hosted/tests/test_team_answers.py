"""Tasks, huddles, leave, workload and the first page: the function and the self-hosted server give the
same answers on the same rows, for people who see all, some and none of it."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

import pytest

from app import clock
from app.models import (
    ActionItem,
    AuditLog,
    DayPart,
    Huddle,
    HuddleItem,
    HuddleMinutes,
    LeaveEntry,
    LeaveType,
    OrgRole,
    OrgRoleMember,
    Priority,
    Recurrence,
    Role,
    Task,
    TaskChecklistItem,
    TaskCollaborator,
    TaskComment,
    TaskDependency,
    TaskMilestone,
    TaskStatus,
    TaskTag,
    Team,
    UserOverride,
    UserStatus,
)
from tests.conftest import make_user


@pytest.fixture()
def people(client, db_session):
    """Everybody sees another part: all, a team, a role, their own, nothing."""
    names = (("ann", Role.admin), ("bo", Role.manager), ("cy", Role.engineer), ("di", Role.engineer), ("ed", Role.assistant))
    ann, bo, cy, di, ed = (make_user(db_session, f"{name}@example.com", role=role, name=f"{name.title()} Tan") for name, role in names)
    make_user(db_session, "gone@example.com", name="Abel", status=UserStatus.disabled)
    team = Team(name="North", leader_id=bo.id)
    db_session.add(team)
    db_session.flush()
    role = OrgRole(team_id=team.id, name="Desk", lead_id=cy.id)
    db_session.add(role)
    db_session.flush()
    db_session.add(OrgRoleMember(role_id=role.id, user_id=di.id))
    for person, scope in ((bo, "teams"), (cy, "roles"), (di, "own")):
        db_session.add_all(UserOverride(user_id=person.id, module=module, scope=scope) for module in ("tasks", "workload", "leave"))
    db_session.add_all(UserOverride(user_id=ed.id, module=module, level="hidden") for module in ("tasks", "inventory"))
    db_session.commit()
    return ann, bo, cy, di, ed


@pytest.fixture()
def rows(people, db_session):
    """Tasks of every kind: 48 of them, some with all that can hang on one."""
    today, at = clock.today(), datetime(2026, 11, 3, 8, 0, 0, 120, tzinfo=timezone.utc)
    ann, bo, cy, di, ed = people
    tasks = [Task(
        title=f"Task {n} 100%_é", description="x" * n, category=("other", "", "projects")[n % 3], status=list(TaskStatus)[n % 4],
        priority=list(Priority)[n % 4], owner_id=people[n % 5].id, end_date=today + timedelta(days=n % 9 - 4) if n % 4 else None,
        approval_due=today + timedelta(days=n) if n % 3 else None, approval_needed="Budget" if n % 2 else "", support_needed="Van" if n % 5 == 0 else "",
        raise_at_huddle=n % 7 == 0, recurring=list(Recurrence)[n % 4], updated_at=at + timedelta(minutes=n * 7 % 48), created_at=at.replace(microsecond=0),
    ) for n in range(48)]
    db_session.add_all(tasks)
    db_session.flush()
    for n, task in enumerate(tasks):
        db_session.add_all(TaskCollaborator(task_id=task.id, user_id=p.id) for p in people[: n % 4] if p.id != task.owner_id)
        db_session.add_all(TaskTag(task_id=task.id, tag=tag) for tag in ("b", "Z", "ä", "a-b", "ab")[: n % 6])
        if n % 6 == 0:
            db_session.add_all([TaskChecklistItem(task_id=task.id, text=f"c{i}", done=i == 1, position=3 - i) for i in range(3)])
            db_session.add_all([TaskMilestone(task_id=task.id, label=f"m{i}", due_date=today if i else None) for i in range(3)])
            db_session.add_all([TaskComment(task_id=task.id, author_id=p.id, body=p.full_name, created_at=at + timedelta(seconds=p.id)) for p in people[:3]])
            db_session.add(AuditLog(actor_id=ann.id if n % 12 else None, action="update_task", entity_type="task", entity_id=task.id, detail='{"fields": ["title"]}'))
    db_session.add_all(TaskDependency(task_id=tasks[a].id, depends_on_id=tasks[b].id) for a, b in ((0, 1), (0, 2), (3, 0), (4, 0), (2, 5)))
    db_session.commit()
    return tasks


def ask_all(people, same_answer, *paths):
    for path in paths:
        for person in people:
            same_answer(person, path)


@pytest.mark.parametrize("query", [
    "", "overdue=true", "huddle_flag=true", "category=", "category=projects", "status_=blocked", "tag=Z", "tag=AB", "tag=", "q=100%25_", "q=%5C",
    "q=TASK 1", "q=É", "owner_id=0", "involving={cy}", "owner_id={ann}&overdue=1", "status_=late", "owner_id=x",
])
def test_the_list_of_tasks(people, rows, same_answer, query):
    ask_all(people, same_answer, "/api/tasks?" + query.format(ann=people[0].id, cy=people[2].id))


def test_one_task_and_what_belongs_to_it(people, rows, same_answer):
    for task in rows[:7]:
        ask_all(people, same_answer, *(f"/api/tasks/{task.id}{part}" for part in ("", "/dependencies", "/activity")))
    ask_all(people, same_answer, "/api/tasks/tags", "/api/tasks/0/activity", "/api/tasks/x")


def test_the_first_page_and_the_workload(people, rows, same_answer, db_session):
    # more than the twenty that are shown of one person, some due on the same day
    db_session.add_all(Task(title=f"More {n}", owner_id=people[2].id, end_date=clock.today() + timedelta(days=n % 3)) for n in range(25))
    db_session.commit()
    ask_all(people, same_answer, "/api/dashboard", "/api/workload")


@pytest.mark.parametrize("off", [False, True])
def test_huddles(people, rows, same_answer, db_session, off):
    from app.app_settings import set_setting

    at = datetime(2026, 11, 3, 8, 0, tzinfo=timezone.utc)
    huddles = [Huddle(title=f"H{n}", created_by_id=people[0].id, scheduled_for=date(2026, 11, n + 1) if n else None, created_at=at + timedelta(days=n)) for n in range(3)]
    db_session.add_all(huddles)
    db_session.flush()
    for n, task in enumerate(rows[:9]):
        db_session.add(HuddleItem(huddle_id=huddles[n % 2].id, position=9 - n // 2, task_id=task.id if n % 3 else None, title=f"I{n}", notes="secret"))
        db_session.add(ActionItem(huddle_id=huddles[0].id, text=f"do {n}", assignee_id=people[n % 5].id if n % 2 else None, converted_task_id=task.id if n > 6 else None))
        db_session.add(HuddleMinutes(huddle_id=huddles[1].id, raw_transcript="x", cleaned_minutes="- x", model_used="local", created_at=at + timedelta(minutes=n)))
    db_session.commit()
    if off:
        set_setting(db_session, "modules_off", ["tasks"])
        db_session.commit()
    ask_all(people, same_answer, "/api/huddles", "/api/huddles/0", "/api/huddles/0/minutes", "/api/huddles/0/action-items", "/api/dashboard",
            *(f"/api/huddles/{h.id}{part}" for h in huddles for part in ("", "/minutes", "/action-items")))


@pytest.fixture()
def away(people, db_session):
    today = clock.today()
    spans = [(today - timedelta(days=start), length) for start in range(-60, 60, 7) for length in (0, 1, 4, 9)]
    spans += [(date(2026, 12, 28), 10), (date(2025, 12, 20), 20), (date(2026, 1, 3), 1), (date(2026, 8, 31), 0)]
    for n, (start, length) in enumerate(spans):
        half = length == 0 and n % 3
        db_session.add(LeaveEntry(user_id=people[n % 5].id, leave_type=list(LeaveType)[n % 3], start_date=start, end_date=start + timedelta(days=length),
                                  day_part=list(DayPart)[n % 3] if half else DayPart.full, note=f"n{n}"))
    db_session.commit()


@pytest.mark.parametrize("path", [
    "", "?date_from=2026-08-01", "?date_from=2026-12-01&date_to=2027-01-03", "?user_id=0", "?user_id={cy}", "?date_to=soon",
    "/summary", "/summary?year=2025", "/summary?year=2026", "/summary?year=2027", "/summary?year=1969", "/board", "/board?month=", "/board?month=2026-12",
    "/board?month=2026-2", "/board?month=2026-08", "/board?month= 2026-%2B8", "/board?month=2_026-08", "/board?month=2026-13", "/board?month=2026-00",
    "/board?month=2026-08-01", "/board?month=0-5", "/board?month=2026", "/board?month=-2026-08", "/board?month=2026.0-08", "/board?month=2027-02",
])
def test_leave(people, away, same_answer, path):
    ask_all(people, same_answer, "/api/leave" + path.format(cy=people[2].id))


def test_refusals_say_the_same(people, rows, same_answer, db_session):
    """Only what both refuse: a change that is made would differ for whoever comes second."""
    ann, bo, cy, di, ed = people
    task = next(t for t in rows if t.owner_id == ann.id and not any(c.user_id == cy.id for c in t.collaborators))
    huddle = Huddle(title="H", created_by_id=ann.id)
    entry = LeaveEntry(user_id=cy.id, leave_type=LeaveType.annual, start_date=date(2026, 8, 3), end_date=date(2026, 8, 5))
    db_session.add_all([huddle, entry])
    db_session.flush()
    item = HuddleItem(huddle_id=huddle.id, title="x")
    db_session.add(item)
    db_session.commit()
    leave = {"leave_type": "medical", "start_date": "2026-08-05", "end_date": "2026-08-07"}
    # 0 depends on 1 and 2, 3 on 0
    refused = [
        ("PATCH", f"/api/tasks/{rows[1].id}", {"title": "x"}), ("PATCH", f"/api/tasks/{rows[1].id}", {"title": None, "recurring": None}),
        ("PATCH", f"/api/tasks/{rows[1].id}", {"category": "nope"}), ("PATCH", f"/api/tasks/{rows[1].id}/status", {"status": "late"}),
        ("POST", "/api/tasks", {"title": "x", "category": "nope"}), ("POST", "/api/tasks", {"title": ""}), ("POST", "/api/tasks", {"title": "a\0"}),
        ("DELETE", f"/api/tasks/{task.id + 90000000}", None), ("POST", f"/api/tasks/{task.id + 90000000}/comments", {"body": "x"}),
        ("POST", f"/api/tasks/{rows[0].id}/dependencies", {"depends_on_id": rows[0].id}), ("POST", f"/api/tasks/{rows[0].id}/dependencies", {"depends_on_id": 0}),
        ("POST", f"/api/tasks/{rows[0].id}/dependencies", {"depends_on_id": rows[1].id}), ("POST", f"/api/tasks/{rows[1].id}/dependencies", {"depends_on_id": rows[3].id}),
        ("DELETE", f"/api/tasks/{rows[0].id}/dependencies/0", None),
        ("POST", f"/api/huddles/{huddle.id}/items", {}), ("POST", f"/api/huddles/{huddle.id}/items", {"task_id": 0}), ("POST", "/api/huddles/0/items", {"title": "x"}),
        ("POST", f"/api/huddles/{huddle.id}/items/reorder", {"item_ids": []}), ("POST", f"/api/huddles/{huddle.id}/items/reorder", {"item_ids": [item.id, 0]}),
        ("DELETE", f"/api/huddles/{huddle.id}/items/0", None), ("POST", f"/api/huddles/{huddle.id}/status?new_status=late", None), ("POST", "/api/huddles/0/status?new_status=live", None),
        ("POST", "/api/huddles/0/minutes", {"raw_transcript": "x"}), ("POST", "/api/huddles/0/agenda/auto", None), ("POST", "/api/huddles/0/action-items", {"text": "x"}),
        ("POST", f"/api/huddles/{huddle.id}/action-items", {"text": "x", "assignee_id": 1}), ("POST", f"/api/huddles/{huddle.id}/action-items", {"text": "x", "assignee_id": 99999999999}),
        ("POST", "/api/huddles/action-items/0/to-task", None), ("PUT", "/api/leave/0", leave), ("DELETE", "/api/leave/0", None),
        ("POST", "/api/leave", {**leave, "end_date": "2026-12-01"}), ("POST", "/api/leave", {**leave, "end_date": "2026-08-01"}), ("POST", "/api/leave", {**leave, "day_part": "am"}),
    ]
    for method, path, body in refused:
        for person in (people if method != "PATCH" else (di, ed)) if "nope" not in str(body) else (ann,):
            answer = same_answer(person, path, method, json=body)
            assert answer.status_code >= 400, (method, path, body, answer.text)
    # somebody else's, for those who may and may not see it; and days that are taken
    for person in (bo, di):
        assert same_answer(person, f"/api/leave/{entry.id}", "PUT", json=leave).status_code == 403
    assert same_answer(di, f"/api/leave/{entry.id}", "DELETE").status_code == 403
    assert same_answer(cy, "/api/leave", "POST", json=leave).json()["detail"] == "This overlaps your annual leave (2026-08-03 to 2026-08-05). Choose other dates"
    assert same_answer(cy, f"/api/tasks/{task.id}", "DELETE").status_code in (403, 404)
