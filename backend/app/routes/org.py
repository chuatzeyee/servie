"""Org API: job titles, teams and their roles (seats), and who holds them."""

from collections import defaultdict

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.access import Level, require_access
from app.audit import log_action
from app.db import get_db
from app.deps import get_current_user
from app.envelope import ok
from app.models import JobTitle, OrgRole, OrgRoleMember, Team, User, UserStatus
from app.schemas import (
    JobTitleIn,
    JobTitleOut,
    JobTitlePatch,
    OrgOrderIn,
    OrgRoleIn,
    OrgRolePatch,
    RoleMembersIn,
    TeamIn,
    TeamPatch,
)

router = APIRouter(prefix="/api/org", tags=["org"])

admin_manage = require_access("admin", Level.manage)


# ---------- helpers ----------


def _get_title(db: Session, title_id: int) -> JobTitle:
    title = db.get(JobTitle, title_id)
    if title is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Job title not found")
    return title


def _get_team(db: Session, team_id: int) -> Team:
    team = db.get(Team, team_id)
    if team is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Team not found")
    return team


def _get_role(db: Session, role_id: int) -> OrgRole:
    role = db.get(OrgRole, role_id)
    if role is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Role not found")
    return role


def _ensure_user_exists(db: Session, user_id: int) -> None:
    if db.get(User, user_id) is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Unknown user")


def _members_by_role(db: Session, role_ids: list[int]) -> dict[int, list[int]]:
    by_role: dict[int, list[int]] = defaultdict(list)
    if not role_ids:
        return by_role
    for m in db.scalars(
        select(OrgRoleMember).where(OrgRoleMember.role_id.in_(role_ids))
    ).all():
        by_role[m.role_id].append(m.user_id)
    return by_role


def _serialize_team(db: Session, team: Team) -> dict:
    roles = db.scalars(
        select(OrgRole).where(OrgRole.team_id == team.id).order_by(OrgRole.id)
    ).all()
    members = _members_by_role(db, [r.id for r in roles])
    return {
        "id": team.id,
        "name": team.name,
        "leader_id": team.leader_id,
        "roles": [
            {
                "id": r.id,
                "name": r.name,
                "lead_id": r.lead_id,
                "member_ids": sorted(members.get(r.id, [])),
            }
            for r in roles
        ],
    }


def _serialize_role(db: Session, role: OrgRole) -> dict:
    member_ids = sorted(
        db.scalars(
            select(OrgRoleMember.user_id).where(OrgRoleMember.role_id == role.id)
        ).all()
    )
    return {
        "id": role.id,
        "team_id": role.team_id,
        "name": role.name,
        "lead_id": role.lead_id,
        "member_ids": member_ids,
    }


# ---------- GET /api/org ----------


@router.get("")
def get_org(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    titles = db.scalars(select(JobTitle).order_by(JobTitle.sort, JobTitle.id)).all()
    teams = db.scalars(select(Team).order_by(Team.id)).all()
    return ok({
        "titles": [{"id": t.id, "name": t.name, "sort": t.sort} for t in titles],
        "teams": [_serialize_team(db, t) for t in teams],
    })


# ---------- titles ----------


@router.post("/titles", status_code=status.HTTP_201_CREATED)
def create_title(
    body: JobTitleIn, admin: User = Depends(admin_manage), db: Session = Depends(get_db)
):
    max_sort = db.scalar(select(func.max(JobTitle.sort)))
    title = JobTitle(name=body.name, sort=(max_sort + 1) if max_sort is not None else 0)
    db.add(title)
    db.flush()
    log_action(
        db, admin.id, "org_create_title", "title", title.id,
        {"before": None, "after": {"name": title.name, "sort": title.sort}},
    )
    db.commit()
    return ok(JobTitleOut.model_validate(title).model_dump())


@router.patch("/titles/{title_id}")
def update_title(
    title_id: int,
    body: JobTitlePatch,
    admin: User = Depends(admin_manage),
    db: Session = Depends(get_db),
):
    title = _get_title(db, title_id)
    changes = body.model_dump(exclude_unset=True)
    before = {"name": title.name, "sort": title.sort}
    for field, value in changes.items():
        setattr(title, field, value)
    log_action(
        db, admin.id, "org_update_title", "title", title.id,
        {"before": before, "after": changes},
    )
    db.commit()
    return ok(JobTitleOut.model_validate(title).model_dump())


@router.delete("/titles/{title_id}")
def delete_title(
    title_id: int, admin: User = Depends(admin_manage), db: Session = Depends(get_db)
):
    title = _get_title(db, title_id)
    if db.scalar(select(User.id).where(User.job_title_id == title_id)):
        raise HTTPException(status.HTTP_409_CONFLICT, "Someone still has this job title. Give them another one first")
    log_action(
        db, admin.id, "org_delete_title", "title", title.id,
        {"before": {"name": title.name, "sort": title.sort}, "after": None},
    )
    db.delete(title)
    db.commit()
    return ok()


@router.put("/titles/order")
def reorder_titles(
    body: OrgOrderIn, admin: User = Depends(admin_manage), db: Session = Depends(get_db)
):
    titles = db.scalars(select(JobTitle)).all()
    by_id = {t.id: t for t in titles}
    if set(body.ids) != set(by_id.keys()):
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "ids must match every existing job title exactly once"
        )
    before = {t.id: t.sort for t in titles}
    for i, title_id in enumerate(body.ids):
        by_id[title_id].sort = i
    log_action(
        db, admin.id, "org_reorder_titles", "title", None,
        {"before": before, "after": dict(enumerate(body.ids))},
    )
    db.commit()
    ordered = sorted(titles, key=lambda t: t.sort)
    return ok([JobTitleOut.model_validate(t).model_dump() for t in ordered])


# ---------- teams ----------


@router.post("/teams", status_code=status.HTTP_201_CREATED)
def create_team(
    body: TeamIn, admin: User = Depends(admin_manage), db: Session = Depends(get_db)
):
    team = Team(name=body.name)
    db.add(team)
    db.flush()
    log_action(
        db, admin.id, "org_create_team", "team", team.id,
        {"before": None, "after": {"name": team.name}},
    )
    db.commit()
    return ok(_serialize_team(db, team))


@router.patch("/teams/{team_id}")
def update_team(
    team_id: int,
    body: TeamPatch,
    admin: User = Depends(admin_manage),
    db: Session = Depends(get_db),
):
    team = _get_team(db, team_id)
    changes = body.model_dump(exclude_unset=True)
    if changes.get("leader_id") is not None:
        _ensure_user_exists(db, changes["leader_id"])
    before = {"name": team.name, "leader_id": team.leader_id}
    for field, value in changes.items():
        setattr(team, field, value)
    log_action(
        db, admin.id, "org_update_team", "team", team.id,
        {"before": before, "after": changes},
    )
    db.commit()
    return ok(_serialize_team(db, team))


@router.delete("/teams/{team_id}")
def delete_team(
    team_id: int, admin: User = Depends(admin_manage), db: Session = Depends(get_db)
):
    team = _get_team(db, team_id)
    if db.scalar(select(OrgRole.id).where(OrgRole.team_id == team_id)):
        raise HTTPException(status.HTTP_409_CONFLICT, "Remove this team's roles first")
    log_action(
        db, admin.id, "org_delete_team", "team", team.id,
        {"before": {"name": team.name, "leader_id": team.leader_id}, "after": None},
    )
    db.delete(team)
    db.commit()
    return ok()


# ---------- roles ----------


@router.post("/roles", status_code=status.HTTP_201_CREATED)
def create_role(
    body: OrgRoleIn, admin: User = Depends(admin_manage), db: Session = Depends(get_db)
):
    _get_team(db, body.team_id)
    if body.lead_id is not None:
        _ensure_user_exists(db, body.lead_id)
    role = OrgRole(team_id=body.team_id, name=body.name, lead_id=body.lead_id)
    db.add(role)
    db.flush()
    log_action(
        db, admin.id, "org_create_role", "role", role.id,
        {"before": None, "after": {"team_id": role.team_id, "name": role.name, "lead_id": role.lead_id}},
    )
    db.commit()
    return ok(_serialize_role(db, role))


@router.patch("/roles/{role_id}")
def update_role(
    role_id: int,
    body: OrgRolePatch,
    admin: User = Depends(admin_manage),
    db: Session = Depends(get_db),
):
    role = _get_role(db, role_id)
    changes = body.model_dump(exclude_unset=True)
    if "team_id" in changes:
        _get_team(db, changes["team_id"])
    if changes.get("lead_id") is not None:
        _ensure_user_exists(db, changes["lead_id"])
    before = {"team_id": role.team_id, "name": role.name, "lead_id": role.lead_id}
    for field, value in changes.items():
        setattr(role, field, value)
    log_action(
        db, admin.id, "org_update_role", "role", role.id,
        {"before": before, "after": changes},
    )
    db.commit()
    return ok(_serialize_role(db, role))


@router.delete("/roles/{role_id}")
def delete_role(
    role_id: int, admin: User = Depends(admin_manage), db: Session = Depends(get_db)
):
    role = _get_role(db, role_id)
    before = {"team_id": role.team_id, "name": role.name, "lead_id": role.lead_id}
    db.query(OrgRoleMember).filter(OrgRoleMember.role_id == role_id).delete()
    log_action(
        db, admin.id, "org_delete_role", "role", role.id, {"before": before, "after": None}
    )
    db.delete(role)
    db.commit()
    return ok()


@router.put("/roles/{role_id}/members")
def set_role_members(
    role_id: int,
    body: RoleMembersIn,
    admin: User = Depends(admin_manage),
    db: Session = Depends(get_db),
):
    role = _get_role(db, role_id)
    user_ids = list(dict.fromkeys(body.user_ids))  # de-dup, keep order
    if user_ids:
        users = db.scalars(select(User).where(User.id.in_(user_ids))).all()
        found = {u.id for u in users}
        missing = set(user_ids) - found
        if missing:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "Unknown user id(s): " + ", ".join(str(i) for i in sorted(missing)),
            )
        inactive = sorted(u.id for u in users if u.status != UserStatus.active)
        if inactive:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST, "Only active users can be role members"
            )
    before = sorted(
        db.scalars(select(OrgRoleMember.user_id).where(OrgRoleMember.role_id == role_id)).all()
    )
    db.query(OrgRoleMember).filter(OrgRoleMember.role_id == role_id).delete()
    db.add_all(OrgRoleMember(role_id=role_id, user_id=uid) for uid in user_ids)
    log_action(
        db, admin.id, "org_set_role_members", "role", role.id,
        {"before": before, "after": sorted(user_ids)},
    )
    db.commit()
    return ok(_serialize_role(db, role))
