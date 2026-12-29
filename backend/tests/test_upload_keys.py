"""Upload keys for the nightly ServiceNow sync: admin management (/api/upload-keys), uploads made
with a key (POST /api/tickets/upload), and the key's reach (that route and GET /me only)."""

import hashlib
import io
import json
from datetime import datetime

import openpyxl
import pytest
from sqlalchemy import event, select, update

from app.models import AuditLog, Role, TicketBatch, TicketRow, UploadKey, User, UserStatus
from app.routes.tickets import _map_header
from app.ticket_people import person_id
from tests.conftest import login, make_user
from tests.ticket_fixtures import XLSX, upload

URL = "/api/upload-keys"
REFUSED = "This upload key no longer works. Create a new one in Ticket Analyser settings."
FIELDS = {"id", "name", "created_by", "created_at", "last_used_at", "revoked_at", "status"}
# the sync's exports: its default sysparm_fields, as ServiceNow labels them
INCIDENT = (
    ["Number", "Opened", "Short description", "Description", "Caller", "Department",
     "Incident Type", "Category", "Subcategory", "State", "Assignment group", "Assigned to",
     "Location", "Priority", "Resolved", "Closed"],
    ["INC0100", "10/10/2026 09:00:00", "Printer jam", "Level 5 printer jams on every job",
     "Alice Tan", "HR", "IT Systems", "Hardware", "Printer", "Resolved", "IT", "Bob", "Main office",
     "4 - Low", "10/10/2026 11:00:00", ""],
    ["INC0101", "10/10/2026 10:30:00", "Security key locked", "My security key is locked after PIN retries",
     "Carol Lim", "Finance", "IT Systems", "", "", "New", "IT", "", "North office", "3 - Moderate", "", ""],
)
INTERACTION = (
    ["Number", "Opened", "Opened for", "Short description", "State", "Assignment group",
     "Assigned to", "Location", "Type"],
    ["IMS0100", "10/10/2026 09:15:00", "Dan Ng", "Security key blocked", "Closed Complete", "IT",
     "Xavier", "Main office Level 5", "Walk-up"],
)


def bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def export(header: list, *rows: list) -> io.BytesIO:
    wb = openpyxl.Workbook()
    for line in (header, *rows):
        wb.active.append(line)
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf


def send(client, token: str, dataset: str = "incident"):
    """Upload the way the sync does: one file per dataset and day, with the key as bearer."""
    name = f"servicenow-{dataset}-2026-10-10.xlsx"
    content = export(*(INCIDENT if dataset == "incident" else INTERACTION))
    return client.post(
        "/api/tickets/upload", headers=bearer(token), files={"file": (name, content, XLSX)}
    )


def create_key(client, headers, name="Nightly ServiceNow sync") -> dict:
    resp = client.post(URL, headers=headers, json={"name": name})
    assert resp.status_code == 201, resp.text
    return resp.json()["data"]


def keys(client, headers) -> list[dict]:
    resp = client.get(URL, headers=headers)
    assert resp.status_code == 200, resp.text
    return resp.json()["data"]


def me(client, token: str):
    return client.get(f"{URL}/me", headers=bearer(token))


def user_named(db, email: str) -> User:
    return db.scalar(select(User).where(User.email == email))


def upload_audits(db) -> list[AuditLog]:
    return db.scalars(select(AuditLog).where(AuditLog.action == "upload_ticket_batch")).all()


@pytest.fixture()
def maker(client, db_session):
    """A second admin who makes the key, so admin_headers can still list it after the maker
    is disabled, demoted or deleted."""
    user = make_user(db_session, "maker@example.com", role=Role.admin, name="Kim Maker")
    return user, bearer(login(client, "maker@example.com"))


# ---------- managing keys ----------


@pytest.mark.parametrize("who", [None, "manager_headers", "engineer_headers", "assistant_headers"])
def test_only_admins_manage_keys(client, request, who):
    headers = request.getfixturevalue(who) if who else {}
    refused = 403 if who else 401
    assert client.get(URL, headers=headers).status_code == refused
    assert client.post(URL, headers=headers, json={"name": "Sync"}).status_code == refused
    assert client.delete(f"{URL}/1", headers=headers).status_code == refused


def test_an_admin_makes_a_key_and_sees_its_token_once(client, admin_headers):
    made = create_key(client, admin_headers, "  Nightly ServiceNow sync  ")
    other = create_key(client, admin_headers, "Spare")
    assert made["token"].startswith("svcu_") and len(made["token"]) == 48
    assert made["token"] != other["token"]
    assert set(made) == FIELDS | {"token"}
    assert made["name"] == "Nightly ServiceNow sync"
    assert made["created_by"] == "Head" and made["status"] == "active"
    assert made["last_used_at"] is None and made["revoked_at"] is None
    listed = keys(client, admin_headers)
    assert all(set(k) == FIELDS for k in listed)
    revoked = client.delete(f"{URL}/{made['id']}", headers=admin_headers).json()["data"]
    assert set(revoked) == FIELDS
    assert made["token"] not in client.get(URL, headers=admin_headers).text


@pytest.mark.parametrize(
    "body", [{}, {"name": ""}, {"name": "   "}, {"name": "x" * 61}, {"name": 7}, {"name": None}]
)
def test_key_names_need_1_to_60_characters(client, admin_headers, body):
    assert client.post(URL, headers=admin_headers, json=body).status_code == 422


def test_names_are_trimmed_before_their_length_is_checked(client, admin_headers):
    assert create_key(client, admin_headers, "x" * 60)["name"] == "x" * 60
    assert create_key(client, admin_headers, f"  {'y' * 60}  ")["name"] == "y" * 60


def test_only_the_token_hash_is_stored(client, admin_headers, db_session):
    made = create_key(client, admin_headers)
    row = db_session.get(UploadKey, made["id"])
    assert row.token_hash == hashlib.sha256(made["token"].encode()).hexdigest()
    columns = {c.name: str(getattr(row, c.name)) for c in UploadKey.__table__.columns}
    assert made["token"] not in json.dumps(columns)
    assert made["token"] not in " ".join(a.detail for a in db_session.scalars(select(AuditLog)))


def test_keys_are_listed_newest_first_with_their_status(client, admin_headers):
    old = create_key(client, admin_headers, "Old sync")
    create_key(client, admin_headers, "New sync")
    client.delete(f"{URL}/{old['id']}", headers=admin_headers)
    listed = keys(client, admin_headers)
    assert [(k["name"], k["status"]) for k in listed] == [
        ("New sync", "active"), ("Old sync", "revoked")
    ]
    assert listed[0]["revoked_at"] is None and listed[1]["revoked_at"] is not None


def test_create_and_revoke_are_audited_and_revoke_is_idempotent(client, admin_headers, db_session):
    made = create_key(client, admin_headers, "Nightly")
    first = client.delete(f"{URL}/{made['id']}", headers=admin_headers)
    again = client.delete(f"{URL}/{made['id']}", headers=admin_headers)
    assert first.status_code == again.status_code == 200
    assert first.json()["data"]["status"] == again.json()["data"]["status"] == "revoked"
    assert again.json()["data"]["revoked_at"] == first.json()["data"]["revoked_at"]
    logs = db_session.scalars(select(AuditLog).where(AuditLog.entity_type == "upload_key")).all()
    head = user_named(db_session, "head@example.com")
    assert [(a.action, a.actor_id, a.entity_id, json.loads(a.detail)) for a in logs] == [
        ("create_upload_key", head.id, made["id"], {"name": "Nightly"}),
        ("revoke_upload_key", head.id, made["id"], {"name": "Nightly"}),
    ]
    assert client.delete(f"{URL}/9999", headers=admin_headers).status_code == 404
    assert client.delete(f"{URL}/{2**63}", headers=admin_headers).status_code == 404


def test_key_writes_are_rate_limited(client, admin_headers):
    from app.limiter import limiter

    limiter.reset()
    limiter.enabled = True
    try:
        made = [client.post(URL, headers=admin_headers, json={"name": "Sync"}) for _ in range(6)]
        key_id = made[0].json()["data"]["id"]
        revokes = [client.delete(f"{URL}/{key_id}", headers=admin_headers) for _ in range(31)]
    finally:
        limiter.enabled = False
        limiter.reset()
    assert [r.status_code for r in made] == [201] * 5 + [429]
    assert [r.status_code for r in revokes] == [200] * 30 + [429]


# ---------- uploading with a key ----------


def test_a_key_uploads_an_incident_export_filed_under_its_maker(client, admin_headers, db_session):
    made = create_key(client, admin_headers)
    resp = send(client, made["token"], "incident")
    assert resp.status_code == 201, resp.text
    batch = resp.json()["data"]
    assert (batch["dataset"], batch["row_count"]) == ("incident", 2)
    assert batch["filename"] == "servicenow-incident-2026-10-10.xlsx"
    assert batch["receipt"]["new"] == 2
    assert batch["receipt"]["ignored_columns"] == ["Short description"]  # Description wins
    head = user_named(db_session, "head@example.com")
    assert db_session.get(TicketBatch, batch["id"]).uploaded_by_id == head.id
    (audit,) = upload_audits(db_session)
    assert (audit.actor_id, audit.entity_id) == (head.id, batch["id"])
    assert json.loads(audit.detail) == {"rows": 2, "via_key": made["id"], "key_name": made["name"]}
    row = db_session.scalar(select(TicketRow).where(TicketRow.number == "INC0100"))
    assert (row.department, row.incident_type, row.priority) == ("HR", "IT Systems", "4 - Low")
    sources = client.get("/api/tickets/sources", headers=admin_headers).json()["data"]
    assert sources["batches"][0]["uploaded_by"]["full_name"] == "Head"


def test_a_key_uploads_an_interaction_export(client, admin_headers, db_session):
    made = create_key(client, admin_headers)
    resp = send(client, made["token"], "interaction")
    assert resp.status_code == 201, resp.text
    batch = resp.json()["data"]
    assert (batch["dataset"], batch["row_count"]) == ("interaction", 1)
    assert batch["receipt"]["ignored_columns"] == []
    head = user_named(db_session, "head@example.com")
    assert db_session.get(TicketBatch, batch["id"]).uploaded_by_id == head.id
    (audit,) = upload_audits(db_session)
    assert json.loads(audit.detail) == {"rows": 1, "via_key": made["id"], "key_name": made["name"]}
    row = db_session.scalar(select(TicketRow).where(TicketRow.number == "IMS0100"))
    assert (row.caller, row.incident_type, row.state) == (person_id("Dan Ng"), "Walk-up", "Closed Complete")


def test_an_upload_records_the_keys_last_use(client, admin_headers):
    made = create_key(client, admin_headers)
    assert me(client, made["token"]).status_code == 200
    assert keys(client, admin_headers)[0]["last_used_at"] is None  # a check is not a use
    assert send(client, made["token"]).status_code == 201
    used = keys(client, admin_headers)[0]["last_used_at"]
    assert used is not None
    assert datetime.fromisoformat(used) >= datetime.fromisoformat(made["created_at"])


def test_a_busy_database_while_noting_the_last_use_does_not_fail_the_upload(
    client, admin_headers, db_session, engine, caplog
):
    """SQLite refuses the key's UPDATE as locked and stays locked to the end of the request."""
    made = create_key(client, admin_headers)
    refused = []

    @event.listens_for(engine, "do_execute")
    def locked(cursor, statement, parameters, context):
        if refused or statement.startswith("UPDATE upload_keys"):
            refused.append(statement)
            raise engine.dialect.dbapi.OperationalError("database is locked")

    resp = send(client, made["token"])
    event.remove(engine, "do_execute", locked)
    assert resp.status_code == 201, resp.text  # the batch had committed: a 5xx makes a duplicate
    assert len(refused) == 1, refused  # the UPDATE alone: nothing read the database after it
    assert db_session.get(TicketBatch, resp.json()["data"]["id"]).row_count == 2
    assert keys(client, admin_headers)[0]["last_used_at"] is None
    assert f"Upload key {made['id']}: last use not recorded" in caplog.text
    assert made["token"] not in caplog.text


def _end(fate: str, client, db, maker: User, key_id: int, admin_headers: dict) -> None:
    """Revoke the key, or take its maker out of the active admins."""
    if fate == "revoked":
        assert client.delete(f"{URL}/{key_id}", headers=admin_headers).status_code == 200
    elif fate == "disabled":
        maker.status = UserStatus.disabled
    elif fate == "demoted":
        maker.role = Role.manager
    else:  # deleted, as an account deletion does: the audit trail stays, without its actor
        db.execute(update(AuditLog).where(AuditLog.actor_id == maker.id).values(actor_id=None))
        db.delete(maker)
    db.commit()


@pytest.mark.parametrize(
    "fate,status,created_by",
    [
        ("revoked", "revoked", "Kim Maker"),
        ("disabled", "inactive", "Kim Maker"),
        ("demoted", "inactive", "Kim Maker"),
        ("deleted", "inactive", None),
    ],
)
def test_a_key_stops_once_revoked_or_its_maker_is_no_longer_an_active_admin(
    client, admin_headers, db_session, maker, fate, status, created_by
):
    user, headers = maker
    made = create_key(client, headers)
    assert me(client, made["token"]).status_code == 200
    _end(fate, client, db_session, user, made["id"], admin_headers)
    for resp in (send(client, made["token"]), me(client, made["token"])):
        assert resp.status_code == 401
        assert resp.json()["detail"] == REFUSED
    assert db_session.scalars(select(TicketBatch)).all() == []
    (listed,) = keys(client, admin_headers)
    assert (listed["status"], listed["created_by"]) == (status, created_by)


@pytest.mark.parametrize("token", ["svcu_" + "A" * 43, "svcu_", "svcu_not-a-real-key"])
def test_a_made_up_key_is_refused(client, token):
    for resp in (send(client, token), me(client, token)):
        assert resp.status_code == 401
        assert resp.json()["detail"] == REFUSED


def test_a_paused_key_resumes_once_its_maker_is_an_active_admin_again(client, db_session, maker):
    user, headers = maker
    made = create_key(client, headers)
    user.role = Role.manager
    db_session.commit()
    assert send(client, made["token"]).status_code == 401
    user.role = Role.admin
    db_session.commit()
    assert send(client, made["token"]).status_code == 201


# ---------- what a key can reach ----------


def test_me_names_the_key_and_takes_no_other_token(client, admin_headers, manager_headers):
    made = create_key(client, admin_headers, "Nightly")
    resp = me(client, made["token"])
    assert resp.status_code == 200
    assert resp.json() == {
        "success": True, "data": {"name": "Nightly", "created_by": "Head"}, "error": None
    }
    others = (admin_headers, manager_headers)
    refused = [client.get(f"{URL}/me", headers=h) for h in others]
    assert [r.status_code for r in refused] == [401, 401]
    assert refused[0].json()["detail"].startswith("This needs an upload key")
    assert client.get(f"{URL}/me").status_code == 401


@pytest.mark.parametrize(
    "method,path",
    [
        ("get", "/api/tickets/insight"),
        ("get", "/api/users/me"),
        ("get", "/api/upload-keys"),
        ("delete", "/api/upload-keys/1"),
        ("post", "/api/upload-keys"),
        ("get", "/api/tickets/rows"),
        ("get", "/api/tickets/sources"),
        ("delete", "/api/tickets/batches/1"),
    ],
)
def test_a_key_is_refused_everywhere_else(client, admin_headers, method, path):
    token = create_key(client, admin_headers)["token"]
    kwargs = {"json": {"name": "Another"}} if method == "post" else {}
    resp = getattr(client, method)(path, headers=bearer(token), **kwargs)
    assert resp.status_code == 401, (path, resp.status_code)


# ---------- uploads with a user token, as before ----------


def test_user_tokens_upload_exactly_as_before(client, engineer_headers, db_session):
    resp = upload(client, engineer_headers)
    assert resp.status_code == 201, resp.text
    assert resp.json()["data"]["row_count"] == 3
    eng = user_named(db_session, "eng@example.com")
    assert db_session.get(TicketBatch, resp.json()["data"]["id"]).uploaded_by_id == eng.id
    (audit,) = upload_audits(db_session)
    assert (audit.actor_id, json.loads(audit.detail)) == (eng.id, {"rows": 3})


@pytest.mark.parametrize(
    "headers,detail",
    [
        ({}, "Not authenticated"),
        ({"Authorization": "Basic dXNlcjpwYXNz"}, "Not authenticated"),
        ({"Authorization": "Bearer nonsense"}, "Invalid or expired token"),
    ],
)
def test_uploads_without_a_valid_token_are_refused_as_before(client, headers, detail):
    resp = upload(client, headers)
    assert resp.status_code == 401 and resp.json()["detail"] == detail


def test_a_disabled_users_token_still_cannot_upload(client, engineer_headers, db_session):
    eng = user_named(db_session, "eng@example.com")
    eng.status = UserStatus.disabled
    db_session.commit()
    resp = upload(client, engineer_headers)
    assert resp.status_code == 401 and resp.json()["detail"] == "Account not active"


def test_servicenow_sync_headers_map_and_existing_aliases_keep_priority():
    sheet = _map_header(("Number", "Caller.Department", "Type"), iter(()))
    assert (sheet.columns["department"], sheet.columns["incident_type"]) == (1, 2)
    both = _map_header(("Number", "Department", "Department String", "Type", "Incident Type"),
                       iter(()))
    assert (both.columns["department"], both.columns["incident_type"]) == (2, 4)
