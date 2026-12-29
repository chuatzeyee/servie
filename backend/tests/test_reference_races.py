"""Deleting a network or category, or deleting or renaming a site, while another request starts to use it. A file
database and a connection for each request, so that one waits for the other as it does in use.
Whichever comes first wins, and nothing is left on a network, site or category that is gone."""

import threading

import pytest

from app import automations
from app.models import (
    Asset,
    AssetTemplate,
    IntakeRequest,
    Network,
    Site,
    Task,
    TaskCategory,
    Warehouse,
    WarehouseKey,
)
from app.routes import huddles, intake, inventory, keys, reference, tasks
from tests.conftest import empty_database

pytestmark = pytest.mark.usefixtures("_warehouses")

HELD_S = 0.7  # how long the second request is given: to finish, or to be found waiting


@pytest.fixture()
def engine(_postgres, tmp_path):
    with empty_database(_postgres, f"sqlite:///{tmp_path / 'races.db'}") as eng:
        yield eng


@pytest.fixture(params=["new asset", "changed asset", "new template", "changed template"])
def use_guest(request, client, admin_headers):
    """A request that puts something on the network `guest`."""
    store = client.get("/api/inventory/warehouses", headers=admin_headers).json()["data"][0]["id"]
    new, thing = request.param.split()
    url = f"/api/inventory/{thing}s"
    body = (
        {"inventory_number": "PC-1", "network": "guest", "warehouse_id": store}
        if thing == "asset"
        else {"name": "Laptop", "network": "guest", "asset_type": "laptop"}
    )
    if new == "new":
        return lambda: client.post(url, json=body, headers=admin_headers)
    made = client.post(url, json={**body, "network": "corporate"}, headers=admin_headers)
    method = client.patch if thing == "asset" else client.put
    return lambda: method(f"{url}/{made.json()['data']['id']}", json=body, headers=admin_headers)


def _overlap(monkeypatch, module, name, second):
    """While the first request is just past `module.name`, send `second`; its answer comes back."""
    real, answers, threads = getattr(module, name), [], []

    def then_second(*args, **kwargs):
        result = real(*args, **kwargs)
        if threads:  # the second request calls it too
            return result
        thread = threading.Thread(target=lambda: answers.append(second()))
        threads.append(thread)
        thread.start()
        thread.join(HELD_S)
        return result

    monkeypatch.setattr(module, name, then_second)
    return threads, answers


def _assert_none_left_behind(db_session):
    db_session.expire_all()
    known = {n.key for n in db_session.query(Network)}
    held = {row.network for model in (Asset, AssetTemplate) for row in db_session.query(model)}
    assert held <= known


def test_a_delete_that_starts_second_is_refused(
    client, admin_headers, db_session, monkeypatch, use_guest
):
    db_session.rollback()
    threads, answers = _overlap(
        monkeypatch, inventory, "_check_listed",
        lambda: client.delete("/api/reference/networks/guest", headers=admin_headers),
    )
    first = use_guest()
    threads[0].join()
    assert first.status_code in (200, 201), first.text
    assert answers[0].status_code == 409
    assert answers[0].json()["detail"].startswith("Used by 1 ")
    _assert_none_left_behind(db_session)


def test_a_use_that_starts_second_is_refused(
    client, admin_headers, db_session, monkeypatch, use_guest
):
    db_session.rollback()
    threads, answers = _overlap(monkeypatch, reference, "_refuse_if_used", use_guest)
    first = client.delete("/api/reference/networks/guest", headers=admin_headers)
    threads[0].join()
    assert first.status_code == 200, first.text
    assert (answers[0].status_code, answers[0].json()["detail"]) == (422, "Unknown network")
    _assert_none_left_behind(db_session)


# ---------- sites, whose names the rooms and keys hold ----------

SITE = "/api/reference/sites/north"


@pytest.fixture(params=["new room", "changed room", "new key", "changed key"])
def use_north(request, client, admin_headers):
    """The module that checks the site, and a request that puts something at North."""
    new, thing = request.param.split()
    url = "/api/inventory/warehouses" if thing == "room" else "/api/keys"
    body = {"name": "Cage", "building": "North"} if thing == "room" else {"label": "Gate", "site": "North"}
    # nothing else is at North, so that only this request can stop a delete
    room = client.get("/api/inventory/warehouses", headers=admin_headers).json()["data"][0]
    client.delete(f"/api/inventory/warehouses/{room['id']}", headers=admin_headers)
    module = inventory if thing == "room" else keys
    if new == "new":
        return module, lambda: client.post(url, json=body, headers=admin_headers)
    field = "building" if thing == "room" else "site"
    made = client.post(url, json={**body, field: "South"}, headers=admin_headers).json()["data"]
    method = client.patch if thing == "room" else client.put
    return module, lambda: method(f"{url}/{made['id']}", json=body, headers=admin_headers)


def _held_sites(db_session):
    db_session.expire_all()
    held = {r.building for r in db_session.query(Warehouse)} | {k.site for k in db_session.query(WarehouseKey)}
    assert held <= {s.name for s in db_session.query(Site)}
    return held


def _rename(client, headers, name="Far north"):
    return lambda: client.patch(SITE, json={"name": name}, headers=headers)


def test_a_site_delete_that_starts_second_is_refused(client, admin_headers, db_session, monkeypatch, use_north):
    db_session.rollback()
    module, use = use_north
    threads, answers = _overlap(
        monkeypatch, module, "_check_listed", lambda: client.delete(SITE, headers=admin_headers)
    )
    first = use()
    threads[0].join()
    assert first.status_code in (200, 201), first.text
    assert (answers[0].status_code, answers[0].json()["detail"][:10]) == (409, "Used by 1 ")
    assert "North" in _held_sites(db_session)


def test_a_use_of_a_site_being_deleted_is_refused(client, admin_headers, db_session, monkeypatch, use_north):
    db_session.rollback()
    threads, answers = _overlap(monkeypatch, reference, "_refuse_if_used", use_north[1])
    first = client.delete(SITE, headers=admin_headers)
    threads[0].join()
    assert first.status_code == 200, first.text
    assert (answers[0].status_code, answers[0].json()["detail"]) == (422, "Unknown site")
    _held_sites(db_session)


def test_a_rename_that_starts_second_reaches_the_new_use(client, admin_headers, db_session, monkeypatch, use_north):
    db_session.rollback()
    module, use = use_north
    threads, answers = _overlap(monkeypatch, module, "_check_listed", _rename(client, admin_headers))
    first = use()
    threads[0].join()
    assert first.status_code in (200, 201), first.text
    assert answers[0].status_code == 200, answers[0].text
    assert "Far north" in _held_sites(db_session)


def test_a_use_of_a_site_being_renamed_is_refused(client, admin_headers, db_session, monkeypatch, use_north):
    db_session.rollback()
    threads, answers = _overlap(monkeypatch, reference, "log_action", use_north[1])
    first = _rename(client, admin_headers)()
    threads[0].join()
    assert first.status_code == 200, first.text
    assert (answers[0].status_code, answers[0].json()["detail"]) == (422, "Unknown site")
    _held_sites(db_session)


@pytest.mark.parametrize("second", ["rename", "delete"])
def test_a_site_changed_again_during_a_rename(client, admin_headers, db_session, monkeypatch, second):
    db_session.rollback()
    then = (
        _rename(client, admin_headers, "Top") if second == "rename"
        else lambda: client.delete(SITE, headers=admin_headers)
    )
    threads, answers = _overlap(monkeypatch, reference, "log_action", then)
    assert _rename(client, admin_headers)().status_code == 200
    threads[0].join()
    assert answers[0].status_code == (200 if second == "rename" else 409)
    assert ("Top" if second == "rename" else "Far north") in _held_sites(db_session)


@pytest.mark.parametrize("first", ["use", "delete"])
@pytest.mark.parametrize("thing", ["key", "asset"])
def test_a_new_use_is_never_lost_with_its_room(client, admin_headers, db_session, monkeypatch, thing, first):
    room = client.get("/api/inventory/warehouses", headers=admin_headers).json()["data"][0]["id"]
    db_session.rollback()
    module, model, url, body = (
        (keys, WarehouseKey, "/api/keys", {"label": "Gate"}) if thing == "key"
        else (inventory, Asset, "/api/inventory/assets", {"inventory_number": "PC-1", "network": "guest"})
    )

    def add():
        return client.post(url, json={**body, "warehouse_id": room}, headers=admin_headers)

    def delete():
        return client.delete(f"/api/inventory/warehouses/{room}", headers=admin_headers)

    if first == "use":
        threads, answers = _overlap(monkeypatch, module, "log_action", delete)
        won = add()
    else:
        threads, answers = _overlap(monkeypatch, inventory, "_refuse_if_used", add)
        won = delete()
    threads[0].join()
    assert won.status_code in (200, 201), won.text
    # on a busy machine the use can begin only once the room is gone: 400, Unknown warehouse
    assert answers[0].status_code in ((409,) if first == "use" else (409, 400))
    db_session.expire_all()
    assert db_session.query(model).count() == (1 if first == "use" else 0)


def test_editing_a_room_being_deleted_finds_it_gone(client, admin_headers, db_session, monkeypatch):
    room = client.get("/api/inventory/warehouses", headers=admin_headers).json()["data"][0]["id"]
    db_session.rollback()
    url = f"/api/inventory/warehouses/{room}"
    threads, answers = _overlap(
        monkeypatch, inventory, "_refuse_if_used",
        lambda: client.patch(url, json={"room": "9"}, headers=admin_headers),
    )
    assert client.delete(url, headers=admin_headers).status_code == 200
    threads[0].join()
    assert [(a.status_code, a.json()["detail"]) for a in answers] == [(404, "Warehouse not found")]


# ---------- task categories ----------


def _held_categories(db_session):
    db_session.expire_all()
    held = {t.category for t in db_session.query(Task)} - {""}
    assert held <= {c.key for c in db_session.query(TaskCategory)}
    return held


def _category(client, headers, name):
    """A category that no task has yet, and a request that deletes it."""
    key = client.post("/api/reference/categories", json={"name": name}, headers=headers).json()["data"]["key"]
    return lambda: client.delete(f"/api/reference/categories/{key}", headers=headers)


@pytest.fixture(params=["new", "changed"])
def pick_events(request, client, admin_headers):
    """A person puts a task in the category `events`."""
    body = {"title": "Open day", "category": "events"}
    if request.param == "new":
        return lambda: client.post("/api/tasks", json=body, headers=admin_headers)
    made = client.post("/api/tasks", json={"title": "Open day"}, headers=admin_headers).json()["data"]
    return lambda: client.patch(f"/api/tasks/{made['id']}", json=body, headers=admin_headers)


def test_a_category_delete_that_starts_second_is_refused(client, admin_headers, db_session, monkeypatch, pick_events):
    delete = _category(client, admin_headers, "Events")
    db_session.rollback()
    threads, answers = _overlap(monkeypatch, tasks, "_check_listed", delete)
    first = pick_events()
    threads[0].join()
    assert first.status_code in (200, 201), first.text
    assert (answers[0].status_code, answers[0].json()["detail"]) == (409, "Used by 1 task")
    assert _held_categories(db_session) == {"events"}


def test_a_use_of_a_category_being_deleted_is_refused(client, admin_headers, db_session, monkeypatch, pick_events):
    delete = _category(client, admin_headers, "Events")
    db_session.rollback()
    threads, answers = _overlap(monkeypatch, reference, "_refuse_if_used", pick_events)
    first = delete()
    threads[0].join()
    assert first.status_code == 200, first.text
    assert (answers[0].status_code, answers[0].json()["detail"]) == (422, "Unknown category")
    assert _held_categories(db_session) == set()


@pytest.fixture(params=["new task", "accepted request", "action item", "recurring"])
def app_picks(request, client, admin_headers, db_session):
    """The app puts a task in a category by itself: the module, that category's name, the request."""
    if request.param == "new task":
        return tasks, "Other", lambda: client.post("/api/tasks", json={"title": "Call"}, headers=admin_headers)
    if request.param == "accepted request":
        db_session.add(IntakeRequest(
            requester_name="Ana", requester_email="ana@example.com", location="", summary="Mouse", detail=""
        ))
        db_session.commit()
        return intake, "Request", lambda: client.post("/api/intake/1/accept", headers=admin_headers)
    if request.param == "action item":
        huddle = client.post("/api/huddles", json={"title": "Weekly"}, headers=admin_headers).json()["data"]["id"]
        item = client.post(
            f"/api/huddles/{huddle}/action-items", json={"text": "Call"}, headers=admin_headers
        ).json()["data"]["id"]
        return huddles, "Other", lambda: client.post(f"/api/huddles/action-items/{item}/to-task", headers=admin_headers)
    task = client.post("/api/tasks", json={"title": "Check", "recurring": "weekly"}, headers=admin_headers).json()["data"]

    def finish():
        # the finished task leaves the category as its copy takes it, so only the copy can hold it
        return client.patch(f"/api/tasks/{task['id']}/status", json={"status": "done"}, headers=admin_headers)

    return automations, "Events", finish


@pytest.mark.parametrize("first", ["use", "delete"])
def test_a_category_the_app_picks_is_never_a_deleted_one(
    client, admin_headers, db_session, monkeypatch, app_picks, first
):
    module, name, use = app_picks
    delete = _category(client, admin_headers, name)
    if module is automations:
        # the task it copies had the category when it was read, and has left it since
        real = automations.Task
        monkeypatch.setattr(automations, "Task", lambda **values: real(**{**values, "category": "events"}))
    db_session.rollback()
    if first == "use":
        threads, answers = _overlap(monkeypatch, module, "_drop_unlisted", delete)
        won, held = use(), {name.lower()}
    else:
        threads, answers = _overlap(monkeypatch, reference, "_refuse_if_used", use)
        won, held = delete(), set()
    threads[0].join()
    assert won.status_code in (200, 201), won.text
    assert answers[0].status_code == 409 if first == "use" else answers[0].status_code in (200, 201)
    assert _held_categories(db_session) == held
