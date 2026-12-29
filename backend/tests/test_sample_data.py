"""Sample data: what it adds, that it reaches nobody, and that removing it takes only its own rows."""
from datetime import timedelta

import pytest
from sqlalchemy import func, select

from app import clock, pack, sample_content, sample_data
from app.access import MODULES, SWITCHED_OFF
from app.automations import sweep
from app.db import Base
from app.models import (
    ActionItem,
    AppMeta,
    Asset,
    Huddle,
    IntakeRequest,
    LeaveEntry,
    Network,
    Notification,
    SampleRow,
    Site,
    Task,
    TaskChecklistItem,
    TaskComment,
    TicketRow,
    User,
    Warehouse,
    WarehouseKey,
)
from tests.conftest import login

URL = "/api/setup/sample"


@pytest.fixture()
def sample(client, admin_headers):
    resp = client.post(URL, headers=admin_headers)
    assert resp.status_code == 201, resp.text
    return client


def counts(db) -> dict[str, int]:
    """Rows by table, apart from the history, which is kept."""
    db.expire_all()
    return {t.name: db.scalar(select(func.count()).select_from(t))
            for t in Base.metadata.sorted_tables if t.name != "audit_logs"}


def get(client, headers, path):
    resp = client.get(path, headers=headers)
    assert resp.status_code == 200, f"{path}: {resp.text}"
    return resp.json()["data"]


def send(client, headers, method, path, body=None):
    resp = client.request(method, path, json=body, headers=headers)
    assert resp.status_code in (200, 201), f"{path}: {resp.text}"
    return resp.json()["data"]


def remove(client, headers) -> dict[str, str]:
    """Remove it; what stayed, and why."""
    return {s["name"]: s["why"] for s in send(client, headers, "DELETE", URL)["stays"]}


def the(db, model, **values):
    db.expire_all()
    return db.scalars(select(model).filter_by(**values)).first()


# ---------- adding ----------


def test_every_module_has_something_to_show(sample, admin_headers):
    h = admin_headers
    home = get(sample, h, "/api/dashboard")
    assert home["overdue"] and home["blocked"] and home["upcoming_approvals"] and home["asset_count"]
    assert home["open_storage_loans"] == 1
    for path in ("tasks", "inventory/assets", "inventory/warehouses", "inventory/templates", "inventory/loans", "keys",
                 "stocktake/sessions", "huddles", "leave", "intake"):
        assert get(sample, h, f"/api/{path}"), path
    assert get(sample, h, "/api/leave/board")["out_today"]
    assert [p for p in get(sample, h, "/api/workload") if p["open_count"]]
    assert get(sample, h, "/api/chatbot/insights")["gaps"]


def test_trends_has_a_year_to_draw(sample, admin_headers, db_session):
    start, end = clock.today() - timedelta(days=89), clock.today()
    data = get(sample, admin_headers, f"/api/tickets/insight?date_from={start}&date_to={end}")
    assert data["totals"]["total"] > 100
    rows = db_session.scalars(select(TicketRow)).all()
    days = {r.opened.date() for r in rows}
    assert max(days) < clock.today() and min(days) < clock.today() - timedelta(days=350)
    topics = {r.topic for r in rows}
    assert len(topics) >= 8 and "General Issue" not in topics


def test_the_people_are_invented_and_cannot_sign_in(sample, db_session):
    people = db_session.scalars(select(User).where(User.email.like("%.sample@example.com"))).all()
    assert len(people) == len(sample_content.PEOPLE)
    for person in people:
        for password in ("", "password", person.email, "correct-horse-battery"):
            resp = sample.post("/api/auth/login", json={"email": person.email, "password": password})
            assert resp.status_code == 401


def test_it_reaches_nobody(client, admin_headers, db_session, monkeypatch, freeze):
    def refuse(*args, **kwargs):
        raise AssertionError("sample data must reach nobody")

    for name in ("app.webhook.httpx.post", "app.automations.post_event", "app.ai.provider.get_provider",
                 "app.notify.push", "app.routes.stocktake.post_event", "app.routes.keys.post_event"):
        monkeypatch.setattr(name, refuse)
    send(client, admin_headers, "POST", URL)
    assert db_session.scalar(select(func.count(Notification.id))) == 0

    now = clock.now()
    admin = the(db_session, User, email="head@example.com")
    for days in (0, 8, 40):  # the daily rules, for as long as the sample data is left there
        freeze(now + timedelta(days=days))
        sweep(db_session)
    mine = db_session.scalars(select(Notification).where(Notification.user_id == admin.id)).all()
    assert {n.kind.value for n in mine} <= {"ticket_digest"}  # which comes every week, samples or not


def test_it_is_added_once_and_whole(sample, admin_headers, db_session, monkeypatch):
    before = counts(db_session)
    assert sample.post(URL, headers=admin_headers).status_code == 409
    assert counts(db_session) == before
    remove(sample, admin_headers)
    empty = counts(db_session)

    def fail(*args):
        raise RuntimeError("the last step fails")

    monkeypatch.setattr(sample_content, "_questions", fail)
    with pytest.raises(RuntimeError):
        sample.post(URL, headers=admin_headers)
    assert counts(db_session) == empty


def test_a_name_already_taken_adds_nothing(client, admin_headers, db_session):
    send(client, admin_headers, "POST", "/api/reference/sites", {"name": "Sample office"})
    before = counts(db_session)
    resp = client.post(URL, headers=admin_headers)
    assert resp.status_code == 409 and "Rename it first" in resp.json()["detail"]
    assert counts(db_session) == before


@pytest.mark.parametrize("off", [[], ["tickets"], ["ask"], ["tasks"], ["huddles"], ["inventory"], ["stocktake"],
                                 [m for m in MODULES if m not in ("home", "admin")]])
def test_modules_switched_off_get_nothing_and_removal_leaves_nothing(client, admin_headers, db_session, off):
    before = counts(db_session)
    send(client, admin_headers, "PATCH", "/api/settings", {"modules_off": off})
    send(client, admin_headers, "POST", URL)
    db_session.expire_all()
    assert (the(db_session, Huddle) is None) == ("huddles" in off)
    assert (the(db_session, TicketRow) is None) == ("tickets" in off)
    assert (the(db_session, Task) is None) == ({"tasks", "workload"} <= {*off})
    send(client, admin_headers, "PATCH", "/api/settings", {"modules_off": []})
    assert remove(client, admin_headers) == {}
    after = counts(db_session)
    assert after.pop("app_settings") == before.pop("app_settings") + bool(off)  # modules_off itself
    assert after == before


def test_it_works_where_the_lists_are_empty(client, admin_headers, db_session):
    for kind in ("networks", "sites", "categories"):
        for row in get(client, admin_headers, "/api/reference")[kind]:
            send(client, admin_headers, "DELETE", f"/api/reference/{kind}/{row['key']}")
    before = counts(db_session)
    send(client, admin_headers, "POST", URL)
    assert the(db_session, Asset).network == the(db_session, Network).key
    remove(client, admin_headers)
    assert counts(db_session) == before


# ---------- removing ----------


def test_what_was_edited_goes(sample, admin_headers, db_session):
    h = admin_headers
    site = the(db_session, Site, name="Sample office")
    send(sample, h, "PATCH", f"/api/reference/sites/{site.key}", {"name": "Old wing"})
    task = the(db_session, Task, title="Replace the oldest laptops")
    send(sample, h, "PATCH", f"/api/tasks/{task.id}", {"title": "Renamed", "tags": ["mine"]})
    send(sample, h, "PUT", f"/api/tasks/{task.id}/checklist", [{"text": "Another step", "done": True}])
    send(sample, h, "PATCH", f"/api/tasks/{task.id}/status", {"status": "done"})
    send(sample, h, "POST", "/api/tickets/reclassify")
    assert remove(sample, h) == {}
    left = counts(db_session)
    assert (left["tasks"], left["task_checklist_items"], left["ticket_rows"], left["users"]) == (0, 0, 0, 1)
    assert the(db_session, Site, name="Old wing") is None
    assert the(db_session, Site, name="Main office") is not None


def test_what_your_own_rows_use_stays_and_goes_once_they_do_not(sample, admin_headers, db_session):
    h = admin_headers
    room = send(sample, h, "POST", "/api/inventory/warehouses",
                {"name": "Tool room", "building": "Sample office", "room": "2-02", "note": ""})
    assert get(sample, h, URL)["stays"] == [{"name": "Sample office", "kind": "site", "why": "Used by 1 warehouse"}]
    assert remove(sample, h) == {"Sample office": "Used by 1 warehouse"}
    assert the(db_session, Warehouse).name == "Tool room"
    status = get(sample, h, URL)
    assert status["added"] and status["removed"]
    assert sample.post(URL, headers=h).status_code == 409

    send(sample, h, "PATCH", f"/api/inventory/warehouses/{room['id']}", {"building": "Main office"})
    assert remove(sample, h) == {}
    assert the(db_session, Site, name="Sample office") is None
    assert the(db_session, SampleRow) is None and db_session.get(AppMeta, sample_data.ADDED) is None
    assert get(sample, h, URL) == {"offered": True, "added": False, "removed": False, "stays": []}
    send(sample, h, "POST", URL)


def test_what_a_staying_row_needs_stays_with_it(sample, admin_headers, db_session):
    """My loan of a sample laptop keeps it, its room, its template and its site; not the other laptops."""
    h = admin_headers
    laptop = the(db_session, Asset, inventory_number="SAMPLE-001")
    send(sample, h, "PATCH", f"/api/inventory/assets/{laptop.id}", {"is_storage_device": True})
    send(sample, h, "POST", "/api/inventory/loans", {"asset_id": laptop.id, "borrower": "Dana"})
    assert remove(sample, h) == {
        "SAMPLE-001": "Used by 1 loan", "Sample laptop": "Used by 1 asset", "Sample office": "Used by 1 warehouse",
        "Sample store room": "Used by 1 asset",
    }
    assert counts(db_session)["assets"] == 1 and counts(db_session)["storage_loans"] == 1


def test_a_task_someone_works_on_stays_whole(sample, admin_headers, db_session):
    h = admin_headers
    wifi = the(db_session, Task, title="Improve Wi-Fi in the meeting rooms")
    send(sample, h, "POST", f"/api/tasks/{wifi.id}/comments", {"body": "I will call them."})
    stayed = remove(sample, h)
    assert stayed == {
        "Improve Wi-Fi in the meeting rooms": "Used by 1 comment",
        "Kim Sample": "Used by 1 task", "Robin Sample": "Used by 1 comment",
    }
    bodies = db_session.scalars(select(TaskComment.body).order_by(TaskComment.id)).all()
    assert bodies == ["The supplier expects them next week.", "I will call them."]
    assert counts(db_session)["tasks"] == 1 and counts(db_session)["task_tags"] == 1


def test_a_sample_task_handed_to_someone_or_on_a_real_agenda_stays(sample, admin_headers, db_session):
    h = admin_headers
    admin = the(db_session, User, email="head@example.com")
    label = the(db_session, Task, title="Label the cables in the store room")
    label.owner_id = admin.id
    db_session.commit()
    guide = the(db_session, Task, title="Update the guide for new joiners")
    huddle = send(sample, h, "POST", "/api/huddles", {"title": "Ours"})
    send(sample, h, "POST", f"/api/huddles/{huddle['id']}/items", {"task_id": guide.id})
    assert remove(sample, h) == {
        label.title: f"Now {admin.full_name}'s", guide.title: "Used by 1 agenda item", "Kim Sample": "Used by 1 task",
    }


def test_a_real_task_of_a_sample_person_keeps_the_person(sample, admin_headers, db_session):
    sam = the(db_session, User, full_name="Sam Sample")
    send(sample, admin_headers, "POST", "/api/tasks", {"title": "Mine", "collaborator_ids": [sam.id]})
    assert remove(sample, admin_headers) == {"Sam Sample": "Used by 1 collaborator"}
    assert counts(db_session)["tasks"] == 1


def test_a_sample_account_that_someone_was_given_stays(sample, admin_headers, db_session):
    alex = the(db_session, User, full_name="Alex Sample")
    password = send(sample, admin_headers, "POST", f"/api/users/{alex.id}/reset-password")["temp_password"]
    theirs = {"Authorization": f"Bearer {login(sample, alex.email, password)}"}
    task = send(sample, theirs, "POST", "/api/tasks", {"title": "Theirs"})
    send(sample, theirs, "DELETE", f"/api/tasks/{task['id']}")
    assert remove(sample, admin_headers) == {"Alex Sample": "Used by 2 changes"}


def test_a_row_that_takes_a_deleted_sample_rows_key_is_not_a_sample(sample, admin_headers, db_session):
    """SQLite gives the key of a table's last row, once deleted, to the next one."""
    h = admin_headers
    # deleted through the app
    template = the(db_session, Asset).template_id
    send(sample, h, "POST", "/api/reference/sites", {"name": "Annex"})
    for asset in db_session.scalars(select(Asset)).all():
        asset.template_id = None
    db_session.commit()
    send(sample, h, "DELETE", f"/api/inventory/templates/{template}")
    network = get(sample, h, "/api/reference")["networks"][0]["key"]
    mine = send(sample, h, "POST", "/api/inventory/templates",
                {"name": "My laptop", "network": network, "asset_type": "laptop"})
    # deleted by the database, as leave is with its person
    last = db_session.scalar(select(func.max(LeaveEntry.id)))
    db_session.execute(LeaveEntry.__table__.delete().where(LeaveEntry.id == last))
    db_session.commit()
    today = str(clock.today())
    leave = send(sample, h, "POST", "/api/leave", {"leave_type": "annual", "start_date": today, "end_date": today})
    if db_session.get_bind().dialect.name == "sqlite":
        assert (mine["id"], leave["id"]) == (template, last)
    assert remove(sample, h) == {}
    left = counts(db_session)
    assert (left["asset_templates"], left["leave_entries"]) == (1, 1)
    assert the(db_session, Site, name="Annex") is not None


def test_parts_of_your_own_tasks_are_not_samples(sample, admin_headers, engineer_headers, db_session):
    """The database deletes a task's parts with it, and SQLite then gives their keys to those of the next task."""
    h = admin_headers
    ids = [t["id"] for t in get(sample, h, "/api/tasks")]
    for task_id in ids:
        send(sample, h, "DELETE", f"/api/tasks/{task_id}")
    colleague = the(db_session, User, email="eng@example.com")
    mine = [send(sample, h, "POST", "/api/tasks", {"title": f"Mine {i}", "collaborator_ids": [colleague.id]})["id"]
            for i in range(len(ids))]
    for task_id in mine:
        send(sample, h, "POST", f"/api/tasks/{task_id}/comments", {"body": "Started."})
    send(sample, h, "POST", f"/api/tasks/{mine[0]}/dependencies", {"depends_on_id": mine[1]})
    if db_session.get_bind().dialect.name == "sqlite":
        assert sorted(mine) == sorted(ids)
    parts = ("tasks", "task_comments", "task_collaborators", "task_dependencies")
    before = counts(db_session)
    assert remove(sample, h) == {}
    after = counts(db_session)
    assert [after[t] for t in parts] == [before[t] for t in parts] == [6, 6, 6, 1]


def test_a_link_you_made_from_a_sample_task_keeps_it(sample, admin_headers, db_session):
    """The sample link went with the task at its other end; yours has the same key and the same ends."""
    h = admin_headers
    laptops = the(db_session, Task, title="Replace the oldest laptops")
    others = [t["id"] for t in get(sample, h, "/api/tasks") if t["id"] != laptops.id]
    for task_id in others:
        send(sample, h, "DELETE", f"/api/tasks/{task_id}")
    mine = send(sample, h, "POST", "/api/tasks", {"title": "Mine"})["id"]
    send(sample, h, "POST", f"/api/tasks/{laptops.id}/dependencies", {"depends_on_id": mine})
    assert remove(sample, h)["Replace the oldest laptops"] == "Used by 1 linked task"
    assert counts(db_session)["task_dependencies"] == 1


def test_a_sample_site_deleted_and_added_again_is_yours(sample, admin_headers, db_session):
    h = admin_headers
    room, key = the(db_session, Warehouse), the(db_session, WarehouseKey)
    room.building = key.site = "Main office"
    db_session.commit()
    send(sample, h, "DELETE", "/api/reference/sites/sample-office")
    send(sample, h, "POST", "/api/reference/sites", {"name": "Sample office"})
    assert remove(sample, h) == {}
    assert the(db_session, Site, name="Sample office") is not None


def test_nothing_of_your_own_is_touched(client, admin_headers, db_session):
    h = admin_headers
    send(client, h, "POST", "/api/inventory/warehouses", {"name": "Tool room", "building": "Main office", "room": "1"})
    send(client, h, "POST", "/api/tasks", {"title": "Mine", "checklist": [{"text": "One"}], "tags": ["a"]})
    send(client, h, "POST", "/api/huddles", {"title": "Ours"})
    before = counts(db_session)
    send(client, h, "POST", URL)
    remove(client, h)
    assert counts(db_session) == before
    assert the(db_session, TaskChecklistItem).text == "One"
    assert client.delete(URL, headers=h).status_code == 404  # there is none now


def test_trends_forgets_it_at_once(sample, admin_headers):
    path = "/api/tickets/insight"
    assert get(sample, admin_headers, path)["totals"]["total"]
    remove(sample, admin_headers)
    assert get(sample, admin_headers, path)["totals"]["total"] == 0


# ---------- who may ----------


def test_only_an_administrator(client, admin_headers, engineer_headers):
    for method in ("GET", "POST", "DELETE"):
        assert client.request(method, URL, headers=engineer_headers).status_code == 403


def test_an_organisation_with_its_own_data_is_never_offered_it(client, admin_headers, db_session, monkeypatch):
    offered = pack.value
    monkeypatch.setattr(pack, "value", lambda name: False if name == "SAMPLE_DATA" else offered(name))
    before = counts(db_session)
    assert get(client, admin_headers, URL) == {"offered": False, "added": False, "removed": False, "stays": []}
    assert client.post(URL, headers=admin_headers).status_code == 404
    assert client.delete(URL, headers=admin_headers).status_code == 404
    assert counts(db_session) == before


# ---------- modules ----------


def test_home_and_admin_cannot_be_switched_off(client, admin_headers, db_session):
    for module in ("home", "admin"):
        assert client.patch("/api/settings", json={"modules_off": [module]}, headers=admin_headers).status_code == 422
    from app.app_settings import set_setting

    set_setting(db_session, "modules_off", ["home", "leave"])  # saved before Home was always on
    db_session.commit()
    assert get(client, admin_headers, "/api/dashboard")
    off = get(client, admin_headers, "/api/settings")["modules_off"]
    assert off == ["leave"]
    send(client, admin_headers, "PATCH", "/api/settings", {"modules_off": off})


READS = {"tickets": "tickets/sources", "ask": "chatbot/status", "tasks": "tasks", "workload": "workload",
         "inventory": "inventory/assets", "stocktake": "stocktake/sessions", "huddles": "huddles", "leave": "leave",
         "requests": "intake"}


def test_a_module_switched_off_is_refused_to_administrators_and_keeps_its_data(sample, admin_headers, db_session):
    before = counts(db_session)
    send(sample, admin_headers, "PATCH", "/api/settings", {"modules_off": [*READS]})
    for module, path in READS.items():
        assert sample.get(f"/api/{path}", headers=admin_headers).status_code == 403, module
    resp = sample.post("/api/intake", json={"requester_name": "A", "requester_email": "a@example.com", "summary": "Hi"})
    assert (resp.status_code, resp.json()["detail"]) == (403, SWITCHED_OFF)
    send(sample, admin_headers, "PATCH", "/api/settings", {"modules_off": []})
    assert all(get(sample, admin_headers, f"/api/{path}") for path in READS.values())
    after = counts(db_session)
    assert after.pop("app_settings") == before.pop("app_settings") + 1
    assert after == before
    assert login(sample, "head@example.com")


def test_huddles_and_requests_reach_no_tasks_while_tasks_are_off(sample, admin_headers, db_session):
    h = admin_headers
    task = the(db_session, Task)
    huddle = next(x for x in get(sample, h, "/api/huddles") if any(i["task"] for i in x["items"]))
    action = the(db_session, ActionItem)
    request = the(db_session, IntakeRequest, status="new")
    before = counts(db_session)
    send(sample, h, "PATCH", "/api/settings", {"modules_off": ["tasks"]})
    for path, body in (
        (f"/api/huddles/{huddle['id']}/agenda/auto", None),
        (f"/api/huddles/{huddle['id']}/items", {"task_id": task.id}),
        (f"/api/huddles/action-items/{action.id}/to-task", None),
    ):
        resp = sample.post(path, json=body, headers=h)
        assert (resp.status_code, resp.json()["detail"]) == (403, SWITCHED_OFF), path
    seen = [*get(sample, h, "/api/huddles"), get(sample, h, f"/api/huddles/{huddle['id']}"),
            send(sample, h, "POST", f"/api/huddles/{huddle['id']}/status?new_status=live")]
    assert not [i for x in seen for i in x["items"] if i["task"]]
    # a request can still be handled, without a task that nobody could open
    assert send(sample, h, "POST", f"/api/intake/{request.id}/accept") == {"task_id": None}
    assert the(db_session, IntakeRequest, id=request.id).status == "accepted"
    after = counts(db_session)
    assert after["tasks"] == before["tasks"] and after["huddle_items"] == before["huddle_items"]

    send(sample, h, "PATCH", "/api/settings", {"modules_off": []})
    assert [i for i in get(sample, h, f"/api/huddles/{huddle['id']}")["items"] if i["task"]]


def test_stages_change_in_inventory_while_stocktake_is_off(sample, admin_headers, db_session):
    laptop = the(db_session, Asset, inventory_number="SAMPLE-004")
    send(sample, admin_headers, "PATCH", "/api/settings", {"modules_off": ["stocktake"]})
    path = f"/api/inventory/assets/{laptop.id}/stage"
    assert send(sample, admin_headers, "POST", path, {"stage": "imaging"})["stage"] == "imaging"
    send(sample, admin_headers, "PATCH", "/api/settings", {"modules_off": ["stocktake", "inventory"]})
    assert sample.post(path, json={"stage": "ready"}, headers=admin_headers).status_code == 403
