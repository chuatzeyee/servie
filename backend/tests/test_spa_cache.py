"""The built app's cache headers: index.html re-checked every load, hashed bundles kept a year."""

from app.main import spa_cache_headers


def test_index_is_rechecked_and_hashed_bundles_are_kept():
    assert spa_cache_headers("index.html") == {"Cache-Control": "no-cache"}
    assert spa_cache_headers("main-WNLZP72E.js")["Cache-Control"].endswith("immutable")
    assert spa_cache_headers("styles-ABCD1234.css")["Cache-Control"].endswith("immutable")
    assert spa_cache_headers("logo.png") == {}
    assert spa_cache_headers("main.js") == {}
