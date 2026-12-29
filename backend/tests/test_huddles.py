from datetime import timedelta

from app import clock
from app.ai.provider import LocalProvider


def _create_task(client, headers, **overrides):
    body = {"title": "Task", **overrides}
    resp = client.post("/api/tasks", json=body, headers=headers)
    assert resp.status_code == 201
    return resp.json()["data"]


def test_local_provider_minutes_formatting():
    transcript = "Omar: new keyboards ordered\nKen: newsletter is on track\nrandom note"
    md = LocalProvider().clean_minutes(transcript, context="Weekly Huddle")
    assert "**Omar**" in md and "**Ken**" in md
    assert "- random note" in md
    assert md.startswith("# Huddle Minutes")


def test_local_provider_action_items():
    transcript = (
        "Omar: I will ask for the budget by Friday\n"
        "Ken: nothing to report\n"
        "Action: Felix to follow up on the spare monitors"
    )
    items = LocalProvider().extract_action_items(transcript)
    assert any("budget" in i for i in items)
    assert any("monitors" in i for i in items)
    assert not any(i == "Ken: nothing to report" for i in items)


def test_huddle_crud_and_items(client, admin_headers, engineer_headers):
    task = _create_task(client, engineer_headers, title="SVCLand networking")

    resp = client.post("/api/huddles", json={"title": "Friday Huddle"}, headers=admin_headers)
    assert resp.status_code == 201
    hid = resp.json()["data"]["id"]

    # engineer cannot create huddles
    resp = client.post("/api/huddles", json={"title": "Nope"}, headers=engineer_headers)
    assert resp.status_code == 403

    resp = client.post(
        f"/api/huddles/{hid}/items", json={"task_id": task["id"]}, headers=admin_headers
    )
    assert resp.status_code == 201
    items = resp.json()["data"]["items"]
    assert items[0]["title"] == "SVCLand networking"

    resp = client.post(
        f"/api/huddles/{hid}/items", json={"title": "Other: lights in Block B"}, headers=admin_headers
    )
    items = resp.json()["data"]["items"]
    assert len(items) == 2

    # reorder
    ids = [i["id"] for i in items]
    resp = client.post(
        f"/api/huddles/{hid}/items/reorder", json={"item_ids": ids[::-1]}, headers=admin_headers
    )
    reordered = resp.json()["data"]["items"]
    assert reordered[0]["title"] == "Other: lights in Block B"


def test_auto_agenda_picks_flagged_blocked_overdue(client, admin_headers, engineer_headers):
    yesterday = (clock.today() - timedelta(days=1)).isoformat()
    soon = (clock.today() + timedelta(days=3)).isoformat()
    _create_task(client, engineer_headers, title="Flagged", raise_at_huddle=True)
    _create_task(client, engineer_headers, title="Blocked", status="blocked")
    _create_task(client, engineer_headers, title="Overdue", end_date=yesterday)
    _create_task(
        client, engineer_headers, title="Approval", approval_needed="Budget owner", approval_due=soon
    )
    _create_task(client, engineer_headers, title="Quiet")  # should NOT be picked

    hid = client.post("/api/huddles", json={"title": "H"}, headers=admin_headers).json()["data"]["id"]
    resp = client.post(f"/api/huddles/{hid}/agenda/auto", headers=admin_headers)
    titles = {i["title"] for i in resp.json()["data"]["items"]}
    assert titles == {"Flagged", "Blocked", "Overdue", "Approval"}

    # idempotent: re-running does not duplicate
    resp = client.post(f"/api/huddles/{hid}/agenda/auto", headers=admin_headers)
    assert len(resp.json()["data"]["items"]) == 4


def test_minutes_and_action_items_flow(client, admin_headers):
    hid = client.post("/api/huddles", json={"title": "H"}, headers=admin_headers).json()["data"]["id"]
    transcript = "Omar: I will order the toner by Friday\nKen: demo went well"
    resp = client.post(
        f"/api/huddles/{hid}/minutes", json={"raw_transcript": transcript}, headers=admin_headers
    )
    assert resp.status_code == 201
    minutes = resp.json()["data"]
    assert "**Omar**" in minutes["cleaned_minutes"]
    assert minutes["model_used"] == "local"

    items = client.get(f"/api/huddles/{hid}/action-items", headers=admin_headers).json()["data"]
    assert any("order the toner" in i["text"] for i in items)

    # convert to task
    resp = client.post(
        f"/api/huddles/action-items/{items[0]['id']}/to-task", headers=admin_headers
    )
    assert resp.status_code == 201
    task_id = resp.json()["data"]["task_id"]
    task = client.get(f"/api/tasks/{task_id}", headers=admin_headers).json()["data"]
    assert "toner" in task["title"]

    # double conversion blocked
    resp = client.post(
        f"/api/huddles/action-items/{items[0]['id']}/to-task", headers=admin_headers
    )
    assert resp.status_code == 409


def test_huddle_status_flow(client, admin_headers):
    hid = client.post("/api/huddles", json={"title": "H"}, headers=admin_headers).json()["data"]["id"]
    resp = client.post(f"/api/huddles/{hid}/status?new_status=live", headers=admin_headers)
    assert resp.json()["data"]["status"] == "live"
    resp = client.post(f"/api/huddles/{hid}/status?new_status=ended", headers=admin_headers)
    assert resp.json()["data"]["status"] == "ended"
