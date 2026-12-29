from app.models import AuditLog, JobTitle, OrgRole, OrgRoleMember, Team, UserStatus
from app.org import SEED_TEAMS, SEED_TITLES, seed_org
from tests.conftest import make_user


def _title_id(db_session, name="Head"):
    seed_org(db_session)
    return db_session.query(JobTitle).filter_by(name=name).one().id


def _team_id(db_session, name="Desktop"):
    # The starter pack seeds no teams, so tests create their own by name
    # instead of relying on an organisation's own seeded set.
    seed_org(db_session)
    team = db_session.query(Team).filter_by(name=name).first()
    if team is None:
        team = Team(name=name)
        db_session.add(team)
        db_session.commit()
    return team.id


class TestGetOrg:
    def test_get_org_shape(self, client, db_session, engineer_headers):
        seed_org(db_session)
        resp = client.get("/api/org", headers=engineer_headers)
        assert resp.status_code == 200, resp.text
        data = resp.json()["data"]
        assert set(data.keys()) == {"titles", "teams"}
        assert {t["name"] for t in data["titles"]} == set(SEED_TITLES)
        for t in data["titles"]:
            assert set(t.keys()) == {"id", "name", "sort"}
        assert {t["name"] for t in data["teams"]} == set(SEED_TEAMS)
        for t in data["teams"]:
            assert set(t.keys()) == {"id", "name", "leader_id", "roles"}
            assert t["roles"] == []


class TestTitles:
    def test_create_title(self, client, db_session, admin_headers):
        seed_org(db_session)
        resp = client.post("/api/org/titles", json={"name": "Director"}, headers=admin_headers)
        assert resp.status_code == 201, resp.text
        body = resp.json()["data"]
        assert body["name"] == "Director"

    def test_patch_title_name_and_sort(self, client, db_session, admin_headers):
        title_id = _title_id(db_session)
        resp = client.patch(
            f"/api/org/titles/{title_id}", json={"name": "Boss", "sort": 99}, headers=admin_headers
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()["data"]
        assert body["name"] == "Boss"
        assert body["sort"] == 99

    def test_reorder_titles(self, client, db_session, admin_headers):
        seed_org(db_session)
        ids = [t.id for t in db_session.query(JobTitle).order_by(JobTitle.sort).all()]
        reversed_ids = list(reversed(ids))
        resp = client.put(
            "/api/org/titles/order", json={"ids": reversed_ids}, headers=admin_headers
        )
        assert resp.status_code == 200, resp.text
        org = client.get("/api/org", headers=admin_headers).json()["data"]
        ordered = sorted(org["titles"], key=lambda t: t["sort"])
        assert [t["id"] for t in ordered] == reversed_ids

    def test_reorder_titles_mismatched_ids_400(self, client, db_session, admin_headers):
        seed_org(db_session)
        resp = client.put("/api/org/titles/order", json={"ids": [999999]}, headers=admin_headers)
        assert resp.status_code == 400

    def test_delete_title_in_use_409(self, client, db_session, admin_headers):
        title_id = _title_id(db_session)
        make_user(db_session, "titled@example.com")
        from app.models import User as UserModel

        u = db_session.query(UserModel).filter_by(email="titled@example.com").one()
        u.job_title_id = title_id
        db_session.commit()
        resp = client.delete(f"/api/org/titles/{title_id}", headers=admin_headers)
        assert resp.status_code == 409

    def test_delete_title_unused_200(self, client, db_session, admin_headers):
        seed_org(db_session)
        title = JobTitle(name="Spare Title", sort=999)
        db_session.add(title)
        db_session.commit()
        resp = client.delete(f"/api/org/titles/{title.id}", headers=admin_headers)
        assert resp.status_code == 200, resp.text


class TestTeams:
    def test_create_team(self, client, db_session, admin_headers):
        resp = client.post("/api/org/teams", json={"name": "Ops"}, headers=admin_headers)
        assert resp.status_code == 201, resp.text
        assert resp.json()["data"]["name"] == "Ops"

    def test_patch_team_leader(self, client, db_session, admin_headers):
        team_id = _team_id(db_session)
        leader = make_user(db_session, "leader@example.com")
        resp = client.patch(
            f"/api/org/teams/{team_id}", json={"leader_id": leader.id}, headers=admin_headers
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["data"]["leader_id"] == leader.id

    def test_vacant_seats(self, client, db_session, admin_headers):
        team_id = _team_id(db_session)
        leader = make_user(db_session, "vacate-leader@example.com")
        resp = client.patch(
            f"/api/org/teams/{team_id}", json={"leader_id": leader.id}, headers=admin_headers
        )
        assert resp.status_code == 200, resp.text

        resp = client.patch(
            f"/api/org/teams/{team_id}", json={"leader_id": None}, headers=admin_headers
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["data"]["leader_id"] is None

        role_resp = client.post(
            "/api/org/roles",
            json={"team_id": team_id, "name": "Lead Seat", "lead_id": leader.id},
            headers=admin_headers,
        )
        assert role_resp.status_code == 201, role_resp.text
        role_id = role_resp.json()["data"]["id"]
        assert role_resp.json()["data"]["lead_id"] == leader.id

        resp = client.patch(
            f"/api/org/roles/{role_id}", json={"lead_id": None}, headers=admin_headers
        )
        assert resp.status_code == 200, resp.text
        assert resp.json()["data"]["lead_id"] is None

    def test_delete_team_with_roles_409(self, client, db_session, admin_headers):
        team_id = _team_id(db_session)
        role_resp = client.post(
            "/api/org/roles", json={"team_id": team_id, "name": "Some Role"}, headers=admin_headers
        )
        assert role_resp.status_code == 201, role_resp.text
        resp = client.delete(f"/api/org/teams/{team_id}", headers=admin_headers)
        assert resp.status_code == 409

    def test_delete_team_without_roles_200(self, client, db_session, admin_headers):
        resp = client.post("/api/org/teams", json={"name": "Temp Team"}, headers=admin_headers)
        team_id = resp.json()["data"]["id"]
        resp = client.delete(f"/api/org/teams/{team_id}", headers=admin_headers)
        assert resp.status_code == 200, resp.text


class TestRoles:
    def test_create_role_with_ic_and_members(self, client, db_session, admin_headers):
        team_id = _team_id(db_session)
        lead = make_user(db_session, "lead@example.com")
        m1 = make_user(db_session, "member1@example.com")
        m2 = make_user(db_session, "member2@example.com")

        resp = client.post(
            "/api/org/roles",
            json={"team_id": team_id, "name": "Networking", "lead_id": lead.id},
            headers=admin_headers,
        )
        assert resp.status_code == 201, resp.text
        role = resp.json()["data"]
        assert role["lead_id"] == lead.id
        assert role["name"] == "Networking"
        role_id = role["id"]

        resp = client.put(
            f"/api/org/roles/{role_id}/members",
            json={"user_ids": [m1.id, m2.id]},
            headers=admin_headers,
        )
        assert resp.status_code == 200, resp.text
        assert sorted(resp.json()["data"]["member_ids"]) == sorted([m1.id, m2.id])

        org = client.get("/api/org", headers=admin_headers).json()["data"]
        team = next(t for t in org["teams"] if t["id"] == team_id)
        role_data = next(r for r in team["roles"] if r["id"] == role_id)
        assert sorted(role_data["member_ids"]) == sorted([m1.id, m2.id])

    def test_members_must_be_active_400(self, client, db_session, admin_headers):
        team_id = _team_id(db_session)
        role_resp = client.post(
            "/api/org/roles", json={"team_id": team_id, "name": "Field Role"}, headers=admin_headers
        )
        role_id = role_resp.json()["data"]["id"]
        pending = make_user(
            db_session, "pending-member@example.com", status=UserStatus.pending
        )
        resp = client.put(
            f"/api/org/roles/{role_id}/members",
            json={"user_ids": [pending.id]},
            headers=admin_headers,
        )
        assert resp.status_code == 400

    def test_update_role_rename_and_move(self, client, db_session, admin_headers):
        team_id = _team_id(db_session, "Desktop")
        other_team_id = _team_id(db_session, "Field")
        role_resp = client.post(
            "/api/org/roles", json={"team_id": team_id, "name": "Old Name"}, headers=admin_headers
        )
        role_id = role_resp.json()["data"]["id"]
        resp = client.patch(
            f"/api/org/roles/{role_id}",
            json={"name": "New Name", "team_id": other_team_id},
            headers=admin_headers,
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()["data"]
        assert body["name"] == "New Name"
        assert body["team_id"] == other_team_id

    def test_delete_role(self, client, db_session, admin_headers):
        team_id = _team_id(db_session)
        role_resp = client.post(
            "/api/org/roles", json={"team_id": team_id, "name": "To Delete"}, headers=admin_headers
        )
        role_id = role_resp.json()["data"]["id"]
        resp = client.delete(f"/api/org/roles/{role_id}", headers=admin_headers)
        assert resp.status_code == 200, resp.text
        assert db_session.get(OrgRole, role_id) is None


class TestPositions:
    def test_person_in_both_teams(self, client, db_session, admin_headers):
        desktop_id = _team_id(db_session, "Desktop")
        field_id = _team_id(db_session, "Field")
        person = make_user(db_session, "dual@example.com")

        lead_role = client.post(
            "/api/org/roles",
            json={"team_id": desktop_id, "name": "Desktop Lead", "lead_id": person.id},
            headers=admin_headers,
        ).json()["data"]

        member_role = client.post(
            "/api/org/roles",
            json={"team_id": field_id, "name": "Field Seat"},
            headers=admin_headers,
        ).json()["data"]
        resp = client.put(
            f"/api/org/roles/{member_role['id']}/members",
            json={"user_ids": [person.id]},
            headers=admin_headers,
        )
        assert resp.status_code == 200, resp.text

        token = client.post(
            "/api/auth/login",
            json={"email": "dual@example.com", "password": "correct-horse-battery"},
        ).json()["data"]["access_token"]
        headers = {"Authorization": f"Bearer {token}"}
        me = client.get("/api/users/me", headers=headers).json()["data"]
        kinds = {(p["kind"], p["team_id"], p["role_id"]) for p in me["positions"]}
        assert ("lead", desktop_id, lead_role["id"]) in kinds
        assert ("member", field_id, member_role["id"]) in kinds
        assert len(me["positions"]) == 2

        listed = client.get("/api/users", headers=admin_headers).json()["data"]
        listed_person = next(u for u in listed if u["email"] == "dual@example.com")
        assert len(listed_person["positions"]) == 2

    def test_delete_user_vacates_positions(self, client, db_session, admin_headers):
        team_id = _team_id(db_session)
        person = make_user(db_session, "triple@example.com")
        team = db_session.get(Team, team_id)
        team.leader_id = person.id
        db_session.commit()

        role = OrgRole(team_id=team_id, name="Lead Role", lead_id=person.id)
        db_session.add(role)
        db_session.commit()

        other_role = OrgRole(team_id=team_id, name="Member Role")
        db_session.add(other_role)
        db_session.commit()
        db_session.add(OrgRoleMember(role_id=other_role.id, user_id=person.id))
        db_session.commit()
        person_id, role_id, other_role_id = person.id, role.id, other_role.id

        resp = client.delete(f"/api/users/{person_id}", headers=admin_headers)
        assert resp.status_code == 200, resp.text

        db_session.expire_all()
        assert db_session.get(Team, team_id).leader_id is None
        assert db_session.get(OrgRole, role_id).lead_id is None
        assert (
            db_session.query(OrgRoleMember)
            .filter_by(role_id=other_role_id, user_id=person_id)
            .first()
            is None
        )


class TestAuth:
    def test_non_admin_cannot_write_403(self, client, db_session, engineer_headers):
        team_id = _team_id(db_session)
        resp = client.post("/api/org/titles", json={"name": "Nope"}, headers=engineer_headers)
        assert resp.status_code == 403
        resp = client.post("/api/org/teams", json={"name": "Nope"}, headers=engineer_headers)
        assert resp.status_code == 403
        resp = client.post(
            "/api/org/roles", json={"team_id": team_id, "name": "Nope"}, headers=engineer_headers
        )
        assert resp.status_code == 403


class TestAudit:
    def test_org_writes_audited(self, client, db_session, admin_headers):
        resp = client.post("/api/org/teams", json={"name": "Audited Team"}, headers=admin_headers)
        team_id = resp.json()["data"]["id"]
        log = (
            db_session.query(AuditLog)
            .filter_by(entity_type="team", entity_id=team_id)
            .order_by(AuditLog.id.desc())
            .first()
        )
        assert log is not None
        import json as _json

        detail = _json.loads(log.detail)
        assert "before" in detail and "after" in detail
        assert detail["after"]["name"] == "Audited Team"

        resp = client.patch(
            f"/api/org/teams/{team_id}", json={"name": "Renamed Team"}, headers=admin_headers
        )
        assert resp.status_code == 200, resp.text
        log2 = (
            db_session.query(AuditLog)
            .filter_by(entity_type="team", entity_id=team_id)
            .order_by(AuditLog.id.desc())
            .first()
        )
        detail2 = _json.loads(log2.detail)
        assert detail2["before"]["name"] == "Audited Team"
        assert detail2["after"]["name"] == "Renamed Team"


def test_user_payload_carries_job_title_name(client, db_session):
    """The app shows people's job titles (never their legacy role): /users/me, login and
    the user list carry the title's name alongside job_title_id."""
    from tests.conftest import login

    title = JobTitle(name="Systems Engineer")
    db_session.add(title)
    db_session.flush()
    user = make_user(db_session, "titled@example.com")
    user.job_title_id = title.id
    untitled = make_user(db_session, "untitled@example.com")
    db_session.commit()

    token = login(client, "titled@example.com")
    headers = {"Authorization": f"Bearer {token}"}
    me = client.get("/api/users/me", headers=headers).json()["data"]
    assert me["job_title"] == "Systems Engineer"

    login_user = client.post(
        "/api/auth/login", json={"email": "titled@example.com", "password": "correct-horse-battery"}
    ).json()["data"]["user"]
    assert login_user["job_title"] == "Systems Engineer"

    by_email = {u["email"]: u for u in client.get("/api/users", headers=headers).json()["data"]}
    assert by_email["titled@example.com"]["job_title"] == "Systems Engineer"
    assert by_email[untitled.email]["job_title"] is None
