import pytest
from sqlalchemy.exc import IntegrityError

from app.models import AccessProfile, AppMeta, JobTitle, Role, Team, User, UserStatus
from app.org import SEED_TEAMS, SEED_TITLES, seed_org
from app.security import hash_password


def test_seed_org_creates_titles_in_order(db_session):
    seed_org(db_session)
    titles = db_session.query(JobTitle).order_by(JobTitle.sort).all()
    assert tuple(t.name for t in titles) == SEED_TITLES


def test_seed_org_is_idempotent(db_session):
    seed_org(db_session)
    seed_org(db_session)
    assert db_session.query(JobTitle).count() == len(SEED_TITLES)
    assert db_session.query(Team).count() == len(SEED_TEAMS)


def test_emptied_titles_and_teams_stay_empty(db_session, monkeypatch):
    monkeypatch.setattr("app.org.SEED_TEAMS", ("North", "South"))
    seed_org(db_session)
    assert db_session.query(Team).count() == 2
    db_session.query(JobTitle).delete()
    db_session.query(Team).delete()
    db_session.commit()
    seed_org(db_session)
    assert (db_session.query(JobTitle).count(), db_session.query(Team).count()) == (0, 0)


def test_a_database_with_rows_gets_the_mark_and_nothing_else(db_session, monkeypatch):
    monkeypatch.setattr("app.org.SEED_TEAMS", ("North", "South"))
    db_session.add_all([JobTitle(name="Lead", sort=4), Team(name="West")])
    db_session.commit()
    for _ in range(2):
        seed_org(db_session)
        assert [(t.name, t.sort) for t in db_session.query(JobTitle)] == [("Lead", 4)]
        assert [t.name for t in db_session.query(Team)] == ["West"]
        assert {m.key for m in db_session.query(AppMeta)} - {"schema_version"} == {"job_titles_seeded", "teams_seeded"}


def test_each_table_is_seeded_on_its_own(db_session, monkeypatch):
    monkeypatch.setattr("app.org.SEED_TEAMS", ("North", "South"))
    db_session.add(Team(name="West"))
    db_session.commit()
    seed_org(db_session)
    assert db_session.query(JobTitle).count() == len(SEED_TITLES)
    assert [t.name for t in db_session.query(Team)] == ["West"]


def test_a_seeding_that_fails_leaves_no_mark(db_session, monkeypatch):
    monkeypatch.setattr("app.org.SEED_TEAMS", ("North", "North"))
    with pytest.raises(IntegrityError):
        seed_org(db_session)
    db_session.rollback()
    assert [m.key for m in db_session.query(AppMeta)] == ["schema_version"] and db_session.query(JobTitle).count() == 0


def test_user_has_title_and_profile_columns(db_session):
    seed_org(db_session)
    title = db_session.query(JobTitle).first()
    profile = AccessProfile(name="Org Cols Profile")
    db_session.add(profile)
    db_session.flush()
    user = User(
        email="org-cols@example.com",
        password_hash=hash_password("correct-horse-battery"),
        full_name="Org Cols",
        role=Role.engineer,
        status=UserStatus.active,
        job_title_id=title.id,
        profile_id=profile.id,
    )
    db_session.add(user)
    db_session.commit()
    user_id = user.id
    profile_id = profile.id

    db_session.expire_all()
    reloaded = db_session.get(User, user_id)
    assert reloaded.job_title_id == title.id
    assert reloaded.profile_id == profile_id
