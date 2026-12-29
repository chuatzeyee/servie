"""`app.pack` picks starter or private values by name. `conftest.py` sets
`SVCLAND_PACK=starter` before the app is imported, so these run against the
starter values whatever the installation has of its own."""

import pytest

from app import pack, starter


def test_starter_pack_has_empty_warehouses_and_key_registry():
    assert pack.value("WAREHOUSES") == []
    assert pack.value("KEY_REGISTRY") == []


def test_starter_and_private_define_the_same_public_names():
    try:
        from app import private
    except ImportError:
        pytest.skip("this installation has no values of its own")
    for name in pack.NAMES:
        assert hasattr(starter, name), f"starter.py has no {name}"
        assert hasattr(private, name), f"app/private has no {name}"


def test_unknown_name_raises_key_error():
    with pytest.raises(KeyError):
        pack.value("NOT_A_REAL_NAME")


def test_app_starts_without_a_private_pack(monkeypatch):
    """`pack.value()` must fall back to starter values even with
    SVCLAND_PACK unset, when app/private isn't importable."""
    monkeypatch.delenv("SVCLAND_PACK", raising=False)
    monkeypatch.setattr(pack, "private", None)
    assert pack.value("WAREHOUSES") == []
    assert pack.value("JOB_TITLES") == starter.JOB_TITLES


def test_load_private_returns_none_when_the_package_is_absent(monkeypatch):
    """A missing `app.private` package falls back to
    starter values — this is the only case `_load_private()` may swallow."""

    def _fake_import(name):
        raise ModuleNotFoundError(f"No module named {name!r}", name=name)

    monkeypatch.setattr(pack.importlib, "import_module", _fake_import)
    assert pack._load_private() is None


def test_load_private_reraises_a_broken_dependency_inside_the_package(monkeypatch):
    """A `ModuleNotFoundError` raised while `app.private` itself imports
    something else (a typo'd import, a missing dependency) must not be
    mistaken for the package being absent — it must stop startup."""

    def _fake_import(name):
        raise ModuleNotFoundError("No module named 'bogus_dependency'", name="bogus_dependency")

    monkeypatch.setattr(pack.importlib, "import_module", _fake_import)
    with pytest.raises(ModuleNotFoundError):
        pack._load_private()


def test_load_private_reraises_any_other_error_inside_the_package(monkeypatch):
    """A non-import error raised while loading `app.private` (a syntax
    error, a bad value, ...) must also stop startup, never be swallowed."""

    def _fake_import(name):
        raise ValueError("app/private/__init__.py is broken")

    monkeypatch.setattr(pack.importlib, "import_module", _fake_import)
    with pytest.raises(ValueError):
        pack._load_private()
