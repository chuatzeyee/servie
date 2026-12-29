from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AppMeta, JobTitle, OrgRole, OrgRoleMember, Team
from app.pack import value as pack_value
from app.schemas import PositionOut

# Highest first; job title grants nothing, it labels and sorts people.
SEED_TITLES: tuple[str, ...] = pack_value("JOB_TITLES")
SEED_TEAMS: tuple[str, ...] = pack_value("TEAMS")


def seed_org(db: Session) -> None:
    """Once ever per table, as app.seed: job titles and teams, unless rows already exist."""
    titles = [JobTitle(name=name, sort=i) for i, name in enumerate(SEED_TITLES)]
    teams = [Team(name=name) for name in SEED_TEAMS]
    for mark, model, rows in (
        ("job_titles_seeded", JobTitle, titles),
        ("teams_seeded", Team, teams),
    ):
        if db.get(AppMeta, mark) is not None:
            continue
        if db.scalar(select(model.id).limit(1)) is None:
            db.add_all(rows)
        db.add(AppMeta(key=mark, value="1"))
    db.commit()


def positions_of(db: Session, user_id: int) -> list[PositionOut]:
    """Every seat a user holds: team leader, org role lead, org role member."""
    positions: list[PositionOut] = []

    for team in db.scalars(select(Team).where(Team.leader_id == user_id).order_by(Team.id)).all():
        positions.append(
            PositionOut(kind="leader", team_id=team.id, team=team.name, role_id=None, role=None)
        )

    ic_rows = db.execute(
        select(OrgRole, Team.name)
        .join(Team, OrgRole.team_id == Team.id)
        .where(OrgRole.lead_id == user_id)
        .order_by(OrgRole.id)
    ).all()
    for role, team_name in ic_rows:
        positions.append(
            PositionOut(kind="lead", team_id=role.team_id, team=team_name, role_id=role.id, role=role.name)
        )

    member_rows = db.execute(
        select(OrgRole, Team.name)
        .join(Team, OrgRole.team_id == Team.id)
        .join(OrgRoleMember, OrgRoleMember.role_id == OrgRole.id)
        .where(OrgRoleMember.user_id == user_id)
        .order_by(OrgRole.id)
    ).all()
    for role, team_name in member_rows:
        positions.append(
            PositionOut(
                kind="member", team_id=role.team_id, team=team_name, role_id=role.id, role=role.name
            )
        )

    return positions
