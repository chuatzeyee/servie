"""Every backend permission decision runs through the access engine (app.access).

- Every /api route is gated by `require_access`, or sits in the explicit PUBLIC or
  SIGNED_IN set below.
- The legacy role matrix pins today's status codes per role: deploy-day behaviour
  must not change, except that assistants may now create tasks and engineers lose the
  two stocktake session reads (stocktake is hidden for them).
- No role comparisons are left outside the files allowed to know about roles.
"""

import re
from datetime import date
from importlib import import_module
from importlib.util import find_spec
from pathlib import Path

import pytest
from fastapi.routing import APIRoute

from app import optional
from app.access import Level
from app.main import create_app
from app.models import AccessProfile, LeaveEntry, LeaveType, Role, Task, User, UserOverride
from tests.conftest import make_user

# --- route inventory -------------------------------------------------------------------------

# No `require_access` gate: each route authenticates by other means, or not at all.
PUBLIC = {
    ("POST", "/api/auth/register"): "sign-up: no account yet",
    ("POST", "/api/auth/login"): "sign-in: no account yet",
    ("GET", "/api/health"): "liveness probe",
    ("GET", "/api/setup"): "whether a new installation has to be set up (rate limited)",
    ("POST", "/api/setup"): "the first administrator: the one-time code from the server's log (limited wrong tries)",
    # Pinned by tests/test_org_profile.py: never the ticket system's address or any other setting.
    ("GET", "/api/profile"): "the organisation's names, banner and email domains for the signed-out pages (rate limited)",
    ("GET", "/api/profile/logo"): "the organisation's logo for the sign-in page (rate limited)",
    ("POST", "/api/intake"): "public IT request form, no login (rate limited)",
    # app.upload_keys: the ServiceNow sync's upload key
    ("POST", "/api/tickets/upload"): "upload-key ingest (key, or user with tickets: edit)",
    ("GET", "/api/upload-keys/me"): "upload-key self check: an upload key and nothing else",
}

# A valid sign-in and nothing more: data every member needs whatever their modules.
SIGNED_IN = {
    ("GET", "/api/users/me"): "the caller's own account",
    ("GET", "/api/users"): "people pickers; pending/disabled users only with admin: manage",
    ("POST", "/api/users/me/change-password"): "the caller's own password",
    ("GET", "/api/org"): "org chart for pickers and scopes",
    ("GET", "/api/reference"): "the lists edited in Admin, for names and pickers",
    ("GET", "/api/notifications"): "the caller's own notifications",
    ("POST", "/api/notifications/read-all"): "the caller's own notifications",
    ("POST", "/api/notifications/{notification_id}/read"): "the caller's own notifications",
}

# the optional modules' own rows, for those this tree has (app.optional)
OPTIONAL_GATES = import_module("tests.optional_modules").gates() if find_spec("tests.optional_modules") else []
for _gates in OPTIONAL_GATES:
    PUBLIC |= _gates.PUBLIC

ACCESS_CHECKER = "require_access.<locals>.checker"


def _api_routes(routes):
    for route in routes:
        if hasattr(route, "original_router"):  # FastAPI's included-router wrapper
            yield from _api_routes(route.original_router.routes)
        elif isinstance(route, APIRoute) and route.path.startswith("/api"):
            yield route


def _calls(dependant) -> set[str]:
    names = set()
    for dep in dependant.dependencies:
        if dep.call is not None:
            names.add(getattr(dep.call, "__qualname__", ""))
        names |= _calls(dep)
    return names


def _route_table() -> dict[tuple[str, str], set[str]]:
    table = {}
    for route in _api_routes(create_app().routes):
        for method in route.methods:
            table[(method, route.path)] = _calls(route.dependant)
    return table


def test_every_api_route_is_gated_or_public():
    table = _route_table()
    assert not (PUBLIC.keys() | SIGNED_IN.keys()) - table.keys(), "stale PUBLIC/SIGNED_IN entry"
    ungated = []
    for key, calls in sorted(table.items()):
        if key in PUBLIC:
            assert ACCESS_CHECKER not in calls, key
        elif key in SIGNED_IN:
            assert "get_current_user" in calls and ACCESS_CHECKER not in calls, key
        elif ACCESS_CHECKER not in calls:
            ungated.append(key)
    assert ungated == []


# --- legacy role matrix ----------------------------------------------------------------------

ROLES = ("engineer", "assistant", "manager", "admin")

# (method, path, json body, expected status for engineer, assistant, manager, admin).
# Expected codes were recorded before access profiles existed; the only intended
# differences are the two engineer stocktake reads (marked below). Assistants creating
# tasks is pinned by test_assistant_can_create_task. `{other_task}` and
# `{other_leave}` are a task / leave entry owned by a fifth, unrelated user.
MATRIX = [
    # home
    ("GET", "/api/dashboard", None, (200, 200, 200, 200)),
    # tickets
    ("GET", "/api/tickets/sources", None, (200, 200, 200, 200)),
    ("GET", "/api/tickets/rules", None, (200, 200, 200, 200)),
    ("DELETE", "/api/tickets/batches/999", None, (403, 403, 404, 404)),
    ("PUT", "/api/tickets/exclusions", {}, (403, 403, 422, 422)),
    # ask
    ("GET", "/api/chatbot/status", None, (200, 200, 200, 200)),
    ("GET", "/api/chatbot/insights", None, (403, 403, 200, 200)),
    # ask manage-only write: for managers only before access profiles too, so
    # engineer/assistant 403; manager/admin pass the gate and then 422 on the missing required `file` field.
    ("POST", "/api/chatbot/kb", None, (403, 403, 422, 422)),
    # tasks
    ("GET", "/api/tasks", None, (200, 200, 200, 200)),
    ("PATCH", "/api/tasks/{other_task}", {"title": "Renamed"}, (403, 403, 200, 200)),
    ("DELETE", "/api/tasks/{other_task}", None, (403, 403, 200, 200)),
    ("POST", "/api/notifications/sweep", None, (403, 403, 200, 200)),
    # workload
    ("GET", "/api/workload", None, (200, 200, 200, 200)),
    # inventory (and keys)
    ("GET", "/api/inventory/assets", None, (200, 200, 200, 200)),
    ("DELETE", "/api/inventory/templates/999", None, (403, 403, 404, 404)),
    ("POST", "/api/inventory/assets/999/stage", {"stage": "imaging"}, (403, 404, 404, 404)),
    ("GET", "/api/keys", None, (200, 200, 200, 200)),
    ("DELETE", "/api/keys/999", None, (403, 403, 404, 404)),
    # stocktake: engineers were 200 / 404 on these two reads before access profiles; they now get 403
    # (stocktake is hidden for engineers, and a hidden module's APIs all return 403)
    ("GET", "/api/stocktake/sessions", None, (403, 200, 200, 200)),
    ("GET", "/api/stocktake/sessions/999/variance", None, (403, 404, 404, 404)),
    ("POST", "/api/stocktake/sessions/999/close", None, (403, 404, 404, 404)),
    # huddles
    ("GET", "/api/huddles", None, (200, 200, 200, 200)),
    ("DELETE", "/api/huddles/999/items/1", None, (403, 403, 404, 404)),
    # leave
    ("GET", "/api/leave", None, (200, 200, 200, 200)),
    ("DELETE", "/api/leave/{other_leave}", None, (403, 403, 403, 200)),
    # requests
    ("GET", "/api/intake", None, (200, 200, 200, 200)),
    ("POST", "/api/intake/999/accept", None, (404, 403, 404, 404)),
    ("POST", "/api/intake/999/decline", None, (404, 403, 404, 404)),
    # admin
    ("GET", "/api/activity", None, (403, 403, 403, 200)),
    ("GET", "/api/upload-keys", None, (403, 403, 403, 200)),
    ("POST", "/api/users/999/disable", None, (403, 403, 403, 404)),
    ("POST", "/api/org/titles", {}, (403, 403, 403, 422)),
    ("POST", "/api/reference/networks", {}, (403, 403, 403, 422)),
    ("POST", "/api/reference/sites", {}, (403, 403, 403, 422)),
    # signed in only
    ("GET", "/api/users/me", None, (200, 200, 200, 200)),
    ("GET", "/api/users", None, (200, 200, 200, 200)),
    ("GET", "/api/org", None, (200, 200, 200, 200)),
    ("GET", "/api/reference", None, (200, 200, 200, 200)),
    ("GET", "/api/notifications", None, (200, 200, 200, 200)),
    *(row for gates in OPTIONAL_GATES for row in gates.MATRIX),
]


def _seed_others(db) -> dict[str, int]:
    owner = make_user(db, "owner@example.com")
    task = Task(title="Someone else's", owner_id=owner.id)
    leave = LeaveEntry(
        user_id=owner.id,
        leave_type=LeaveType.annual,
        start_date=date(2026, 12, 1),
        end_date=date(2026, 12, 1),
    )
    db.add_all([task, leave])
    db.commit()
    return {"other_task": task.id, "other_leave": leave.id}


@pytest.mark.parametrize("role_index,role", list(enumerate(ROLES)))
@pytest.mark.parametrize(
    "method,path,body,expected", MATRIX, ids=[f"{m} {p}" for m, p, _, _ in MATRIX]
)
def test_legacy_role_matrix(request, client, db_session, role_index, role, method, path, body, expected):
    headers = request.getfixturevalue(f"{role}_headers")
    url = path.format(**_seed_others(db_session))
    resp = client.request(method, url, headers=headers, json=body)
    assert resp.status_code == expected[role_index], resp.text


# --- the one intended change, hidden modules, set_role ---------------------------------------


def test_assistant_can_create_task(client, assistant_headers):
    resp = client.post("/api/tasks", json={"title": "Restock the lab"}, headers=assistant_headers)
    assert resp.status_code == 201, resp.text


def test_hidden_module_api_403(client, db_session, engineer_headers):
    engineer = db_session.query(User).filter_by(email="eng@example.com").one()
    assert client.get("/api/workload", headers=engineer_headers).status_code == 200
    db_session.add(UserOverride(user_id=engineer.id, module="workload", level=Level.hidden.name))
    db_session.commit()
    resp = client.get("/api/workload", headers=engineer_headers)
    assert resp.status_code == 403
    assert resp.json()["detail"] == "You don't have access to this. Ask an administrator"


def test_tickets_upload_user_token_403_when_tickets_hidden(client, db_session, engineer_headers):
    """POST /api/tickets/upload is PUBLIC (app.upload_keys.upload_actor takes an upload key or
    a user token with tickets: edit); a user whose tickets is hidden must still be refused,
    before the (missing) file is ever considered."""
    engineer = db_session.query(User).filter_by(email="eng@example.com").one()
    db_session.add(UserOverride(user_id=engineer.id, module="tickets", level=Level.hidden.name))
    db_session.commit()
    resp = client.post("/api/tickets/upload", headers=engineer_headers)
    assert resp.status_code == 403
    assert resp.json()["detail"] == "You don't have access to this. Ask an administrator"


# --- upload_actor, wall_viewer and report_actor all resolve
# a user token through app.deps.resolve_user; a positional get_current_user(creds, db) call
# bug in all three once silently dropped the view-as read-only check (and crashed with an
# AttributeError on a plain user token, since get_current_user now takes `request` first). ---


def _start_view_as(client, admin_headers, target_id):
    resp = client.post(f"/api/access/view-as/{target_id}", headers=admin_headers)
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    return {"Authorization": f"Bearer {data['access_token']}"}


def test_view_as_token_403_on_tickets_upload(client, db_session, admin_headers):
    """POST /api/tickets/upload (upload_keys.upload_actor): a write, so a view-as token
    is refused even though the target has tickets: edit."""
    target = make_user(db_session, "upload-target@example.com", role=Role.engineer)
    headers = _start_view_as(client, admin_headers, target.id)
    resp = client.post("/api/tickets/upload", headers=headers)
    assert resp.status_code == 403
    assert resp.json()["detail"] == "You can't change anything while viewing as someone else."


def test_profile_reassignment_changes_access(client, db_session, admin_headers):
    """Promoting an engineer in the admin UI (a profile reassignment; there is no
    `set_role` any more) must still change what they can do."""
    target = make_user(db_session, "target@example.com", role=Role.engineer)
    team_leader_id = db_session.query(AccessProfile).filter_by(name="Team Leader").one().id
    from tests.conftest import login

    headers = {"Authorization": f"Bearer {login(client, 'target@example.com')}"}
    assert client.get("/api/chatbot/insights", headers=headers).status_code == 403
    client.put(
        f"/api/access/users/{target.id}/profile",
        json={"profile_id": team_leader_id},
        headers=admin_headers,
    )
    assert client.get("/api/chatbot/insights", headers=headers).status_code == 200


# --- no role checks left ---------------------------------------------------------------------

APP_DIR = Path(__file__).resolve().parent.parent / "app"
ROLE_AWARE = {"access.py", "models.py", "schemas.py", "routes/auth.py", "routes/setup.py"}
ROLE_CHECK = re.compile(
    r"require_(admin|manager|stocktaker|roles)\b"
    r"|\bRole\.(admin|manager|engineer|assistant)\b"
    r"|\.role(\.value)?\s*(==|!=)\s*\"(admin|manager|engineer|assistant)\""
    r"|\.role\.in_\("
)


def test_no_role_checks_left():
    hits = []
    for path in sorted(APP_DIR.rglob("*.py")):
        rel = path.relative_to(APP_DIR).as_posix()
        if rel in ROLE_AWARE:
            continue
        for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if ROLE_CHECK.search(line):
                hits.append(f"{rel}:{n}: {line.strip()}")
    assert hits == []
