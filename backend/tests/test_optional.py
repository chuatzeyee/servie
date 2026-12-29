"""Modules whose files may be absent (app.optional): absent is normal, broken is not."""

import json

import pytest

from app import optional
from app.models import AccessProfile, AppSetting, AuditLog, ProfileGrant, User, UserOverride


@pytest.fixture()
def routes(tmp_path, monkeypatch):
    """The one optional module "extra", its routes in a package of the test's own."""
    folder = tmp_path / "extra_routes"
    folder.mkdir()
    (folder / "__init__.py").write_text("")
    monkeypatch.syspath_prepend(tmp_path)
    monkeypatch.setattr(optional, "ROUTES", {"extra": ("extra_routes.first", "extra_routes.second")})
    yield folder
    import sys

    for name in [name for name in sys.modules if name.startswith("extra_routes")]:
        del sys.modules[name]


def test_a_module_without_files_is_absent(routes):
    assert optional.modules() == frozenset() and optional.routers() == []


def test_a_module_with_its_files_is_there(routes):
    (routes / "first.py").write_text("router = 1\n")
    (routes / "second.py").write_text("router = 2\n")
    assert optional.modules() == {"extra"} and optional.routers() == [1, 2]


@pytest.mark.parametrize("second", [None, "import not_installed_anywhere\n", "from app.models import NoSuchTable\n"])
def test_a_module_that_is_there_and_broken_is_never_hidden(routes, second):
    (routes / "first.py").write_text("router = 1\n")
    if second is not None:
        (routes / "second.py").write_text(second)
    assert optional.modules() == {"extra"}
    with pytest.raises(ImportError):
        optional.routers()


def test_access_to_a_module_this_app_lacks_is_kept_and_left_out(client, db_session, admin_headers):
    """A database used with a module that has since gone: its rows stay, and nothing shows or trips."""
    profile = db_session.query(AccessProfile).filter_by(name="Head").one()
    admin = db_session.query(User).filter_by(email="head@example.com").one()
    admin.profile_id = profile.id
    db_session.add_all([
        ProfileGrant(profile_id=profile.id, module="gone", level="manage"),
        UserOverride(user_id=admin.id, module="gone", level="view"),
        AppSetting(key="modules_off", value=json.dumps(["gone", "leave"])),
    ])
    db_session.commit()

    def get(path):
        return client.get(path, headers=admin_headers).json()["data"]

    assert "gone" not in get("/api/users/me")["access"]
    access = get(f"/api/access/users/{admin.id}")
    assert "gone" not in access["effective"] and access["overrides"] == {}
    grants = next(p["grants"] for p in get("/api/access/profiles") if p["name"] == "Head")
    assert "gone" not in grants and get("/api/settings")["modules_off"] == ["leave"]

    # Admin saves back what it was given
    for method, path, body in (
        ("PATCH", f"/api/access/profiles/{profile.id}", {"grants": grants}),
        ("PUT", f"/api/access/users/{admin.id}/overrides", {"overrides": {"leave": {"level": "view"}}}),
        ("PATCH", "/api/settings", {"modules_off": get("/api/settings")["modules_off"]}),
    ):
        assert client.request(method, path, json=body, headers=admin_headers).status_code == 200, path
    db_session.expire_all()
    assert db_session.query(ProfileGrant).filter_by(module="gone").count() == 1
    assert db_session.query(UserOverride).filter_by(module="gone").count() == 1
    # and the activity record does not say the kept override was removed
    entry = db_session.query(AuditLog).filter_by(action="override_set").one()
    assert "gone" not in entry.detail
