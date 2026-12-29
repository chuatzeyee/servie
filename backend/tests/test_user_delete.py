from app.models import AuditLog, Task, UserStatus
from tests.conftest import make_user


class TestDeleteUser:
    def test_admin_deletes_clean_user(self, client, db_session, admin_headers):
        target = make_user(db_session, "gone@example.com")
        resp = client.delete(f"/api/users/{target.id}", headers=admin_headers)
        assert resp.status_code == 200, resp.text
        users = client.get("/api/users", headers=admin_headers).json()["data"]
        assert all(u["email"] != "gone@example.com" for u in users)

    def test_admin_deletes_pending_user(self, client, db_session, admin_headers):
        target = make_user(db_session, "spam@example.com", status=UserStatus.pending)
        resp = client.delete(f"/api/users/{target.id}", headers=admin_headers)
        assert resp.status_code == 200, resp.text

    def test_cannot_delete_self(self, client, db_session, admin_headers):
        me = client.get("/api/users/me", headers=admin_headers).json()["data"]
        resp = client.delete(f"/api/users/{me['id']}", headers=admin_headers)
        assert resp.status_code == 400

    def test_non_admin_forbidden(self, client, db_session, engineer_headers):
        target = make_user(db_session, "victim@example.com")
        resp = client.delete(f"/api/users/{target.id}", headers=engineer_headers)
        assert resp.status_code == 403

    def test_user_with_records_409_suggests_deactivate(
        self, client, db_session, admin_headers
    ):
        target = make_user(db_session, "busy@example.com")
        db_session.add(Task(title="Owned task", owner_id=target.id))
        db_session.commit()
        resp = client.delete(f"/api/users/{target.id}", headers=admin_headers)
        assert resp.status_code == 409
        assert "eactivate" in resp.json()["detail"]
        # account still exists
        users = client.get("/api/users", headers=admin_headers).json()["data"]
        assert any(u["email"] == "busy@example.com" for u in users)

    def test_audit_actor_anonymised_not_blocking(self, client, db_session, admin_headers):
        target = make_user(db_session, "registered@example.com")
        db_session.add(
            AuditLog(actor_id=target.id, action="register", entity_type="user", entity_id=target.id)
        )
        db_session.commit()
        log_id = db_session.query(AuditLog).filter_by(actor_id=target.id).one().id
        resp = client.delete(f"/api/users/{target.id}", headers=admin_headers)
        assert resp.status_code == 200, resp.text
        db_session.expire_all()
        row = db_session.get(AuditLog, log_id)
        assert row is not None and row.actor_id is None

    def test_missing_user_404(self, client, admin_headers):
        assert client.delete("/api/users/99999", headers=admin_headers).status_code == 404
