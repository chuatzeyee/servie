"""A fresh starter install starts with the generic pack: no warehouses, no
key registry entries, no teams — until someone creates their own. These
tests deliberately do not request the `_warehouses` fixture, so they see
exactly what a new public install's database looks like on first boot.
"""

from app.org import SEED_TEAMS, seed_org


def test_starter_install_lists_no_warehouses(client, engineer_headers):
    resp = client.get("/api/inventory/warehouses", headers=engineer_headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["data"] == []


def test_starter_install_lists_no_keys(client, engineer_headers):
    resp = client.get("/api/keys", headers=engineer_headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["data"] == []


def test_starter_install_seeds_no_teams(db_session):
    seed_org(db_session)
    assert SEED_TEAMS == ()
