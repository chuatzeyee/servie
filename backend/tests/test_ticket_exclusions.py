"""Excluded topics: 'Hide alerts' leaves them out of every figure; managers set the list."""

from tests.ticket_fixtures import upload

BASE = "/api/tickets"


def _rows(client, headers, noise):
    resp = client.get(f"{BASE}/rows", headers=headers, params={"noise": noise, "limit": 500})
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    return data["rows"] if isinstance(data, dict) else data


def _total(client, headers, noise):
    resp = client.get(f"{BASE}/insight", headers=headers, params={"noise": noise, "compare": "none"})
    assert resp.status_code == 200, resp.text
    return resp.json()["data"]["totals"]["total"]


def test_an_excluded_topic_leaves_every_figure_while_alerts_are_hidden(client, manager_headers):
    assert upload(client, manager_headers).status_code == 201
    rows = _rows(client, manager_headers, "hide")
    topic = rows[0]["topic"]
    n = sum(r["topic"] == topic for r in rows)
    before = _total(client, manager_headers, "hide")

    resp = client.put(f"{BASE}/exclusions", headers=manager_headers, json={"topics": [f"  {topic} "]})
    assert resp.status_code == 200, resp.text
    assert resp.json()["data"] == [topic]
    assert client.get(f"{BASE}/exclusions", headers=manager_headers).json()["data"] == [topic]

    assert all(r["topic"] != topic for r in _rows(client, manager_headers, "hide"))
    assert _total(client, manager_headers, "hide") == before - n  # the cached insight was recomputed
    assert sum(r["topic"] == topic for r in _rows(client, manager_headers, "show")) == n  # still there
    # asking for the topic by name shows it, as it does for an alert topic
    named = client.get(f"{BASE}/rows", headers=manager_headers, params={"noise": "hide", "topic": topic}).json()["data"]
    assert (named["rows"] if isinstance(named, dict) else named)

    # clearing the list brings it back
    client.put(f"{BASE}/exclusions", headers=manager_headers, json={"topics": []})
    assert _total(client, manager_headers, "hide") == before


def test_only_managers_change_the_list(client, engineer_headers):
    assert client.get(f"{BASE}/exclusions", headers=engineer_headers).status_code == 200
    resp = client.put(f"{BASE}/exclusions", headers=engineer_headers, json={"topics": ["Patching"]})
    assert resp.status_code == 403
    assert client.put(f"{BASE}/exclusions", json={"topics": []}).status_code == 401


def test_the_picker_lists_every_topic_of_the_period_with_its_tickets(client, manager_headers):
    assert upload(client, manager_headers).status_code == 201
    client.put(f"{BASE}/exclusions", headers=manager_headers, json={"topics": []})  # no default exclusion
    rows = client.get(f"{BASE}/exclusions/topics", headers=manager_headers).json()["data"]
    assert rows and all(set(r) == {"label", "count", "excluded"} for r in rows)
    assert [r["count"] for r in rows] == sorted((r["count"] for r in rows), reverse=True)
    assert sum(r["count"] for r in rows) <= 3 and not any(r["excluded"] for r in rows)
    topic = rows[0]["label"]
    client.put(f"{BASE}/exclusions", headers=manager_headers, json={"topics": [topic, "Not On File"]})
    after = {r["label"]: r for r in client.get(f"{BASE}/exclusions/topics", headers=manager_headers).json()["data"]}
    assert after[topic]["excluded"] and after[topic]["count"] == rows[0]["count"]
    assert after["Not On File"] == {"label": "Not On File", "count": 0, "excluded": True}  # excluded, none this period
    # a period with no tickets offers only the excluded topics
    empty = client.get(f"{BASE}/exclusions/topics", headers=manager_headers,
                       params={"date_from": "2030-01-01", "date_to": "2030-01-31"}).json()["data"]
    assert [r["label"] for r in empty] == sorted([topic, "Not On File"])


def test_writes_wait_for_slow_reads():
    from app import db

    assert db.BUSY_TIMEOUT_S >= 30  # SQLite's 5 s default lost saves behind slow reads


def test_the_pack_s_topics_are_excluded_once_and_can_be_unticked(db_session, monkeypatch):
    from app import starter
    from app.models import TicketExclusion
    from app.routes.ticket_exclusions import load_exclusions, seed_exclusions
    from app.ticket_taxonomy import EXCLUDED_TOPICS
    from sqlalchemy import select

    monkeypatch.setattr(starter, "EXCLUDED_AT_FIRST", ("Desk Moves",))
    seed_exclusions(db_session)
    load_exclusions(db_session)
    assert EXCLUDED_TOPICS == {"Desk Moves"}
    # a manager unticks it: the next start does not put it back
    db_session.query(TicketExclusion).delete()
    db_session.commit()
    seed_exclusions(db_session)
    assert list(db_session.scalars(select(TicketExclusion.topic))) == []


def test_the_default_never_replaces_a_list_already_chosen(db_session):
    from app.models import TicketExclusion
    from app.routes.ticket_exclusions import seed_exclusions
    from sqlalchemy import select

    db_session.add(TicketExclusion(topic="Updates or Patching"))
    db_session.commit()
    seed_exclusions(db_session)
    assert list(db_session.scalars(select(TicketExclusion.topic))) == ["Updates or Patching"]
