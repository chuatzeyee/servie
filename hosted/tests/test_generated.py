"""The generated files are those that the self-hosted server gives now, and the function keeps to what
it may read and say."""

from __future__ import annotations

import re
import subprocess
import sys

import pytest

from harness.stack import HOSTED

FUNCTION = HOSTED / "supabase/functions/servie"
SOURCES = sorted(FUNCTION.rglob("*.ts"))
MIGRATIONS = sorted((HOSTED / "supabase/migrations").glob("*.sql"))


@pytest.mark.parametrize("tool", ["emit_tables", "emit_seed", "emit_contract"])
def test_nothing_generated_is_out_of_date(tool):
    done = subprocess.run([sys.executable, str(HOSTED / f"tools/{tool}.py"), "--check"], capture_output=True, text=True)
    assert done.returncode == 0, done.stderr


def test_the_function_never_asks_for_the_projects_own_database_or_keys():
    forbidden = re.compile(r"SUPABASE_DB_URL|SERVICE_ROLE|SUPABASE_SECRET|SUPABASE_ANON|SUPABASE_JWT|env\.toObject")
    assert [p.name for p in SOURCES if forbidden.search(p.read_text("utf-8"))] == []
    reads = {name for p in SOURCES for name in re.findall(r'(?:required|env\.get)\("([A-Z_]+)"\)', p.read_text("utf-8"))}
    assert reads == {"SUPABASE_URL", "SERVIE_DB_URL", "SERVIE_SIGNING_KEY", "SERVIE_DB_CONNECTIONS", "SERVIE_ORIGINS", "SERVIE_TEST",
                     "GROQ_API_KEY"}


def test_the_environment_is_read_in_one_file():
    assert [p.name for p in SOURCES if "Deno.env" in p.read_text("utf-8")] == ["env.ts"]


def test_no_long_dashes_or_middle_dots():
    marks = re.compile("[\\u2013\\u2014\\u00b7]")
    files = [*SOURCES, *MIGRATIONS, *FUNCTION.rglob("*.json"), *HOSTED.glob("*.md"), *HOSTED.glob("*.py")]
    assert [p.name for p in files if marks.search(p.read_text("utf-8"))] == []


def test_the_migrations_name_no_other_schema_but_to_read_the_sign_in():
    for path in MIGRATIONS:
        code = re.sub(r"--.*", "", path.read_text("utf-8"))
        assert not re.search(r"\b(app|api|public|storage|realtime|extensions|vault)\.\w", code), path.name
        assert not re.search(r"\b(insert into|update|delete from|alter table|create table|grant \w+ on) auth\.", code), path.name


def test_packages_are_pinned():
    imports = re.findall(r'"npm:([^"]+)"', (FUNCTION / "deno.json").read_text("utf-8"))
    assert imports and all(re.fullmatch(r"@?[\w/-]+@\d+\.\d+\.\d+", name) for name in imports)
    assert [p.name for p in SOURCES if re.search(r'from "(npm:|jsr:|https?:)', p.read_text("utf-8"))] == []
