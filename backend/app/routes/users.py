from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import pack
from app.access import Level, access_payload, assert_admin_remains, has, require_access
from app.app_settings import get_setting
from app.audit import log_action
from app.db import get_db
from app.deps import get_current_user
from app.envelope import ok
from app.limiter import refuse_guessing, wrong_password
from app.models import (
    AccessProfile,
    AuditLog,
    JobTitle,
    OrgRole,
    OrgRoleMember,
    Team,
    User,
    UserOverride,
    UserStatus,
)
from app.org import positions_of
from app.org_profile import page_words, ticket_system
from app.schemas import ApproveIn, ChangePasswordIn, UserOut, UserPatch
from app.security import create_access_token, hash_password, verify_password

router = APIRouter(prefix="/api/users", tags=["users"])

admin_manage = require_access("admin", Level.manage)


def _users_with_overrides(db: Session, user_ids: list[int]) -> set[int]:
    """User ids (from `user_ids`) that have at least one per-module override --
    one query, not one per user, for the "tweaked" badge on the People tab."""
    if not user_ids:
        return set()
    q = select(UserOverride.user_id).where(UserOverride.user_id.in_(user_ids)).distinct()
    return set(db.scalars(q).all())


def _profile_or_none(db: Session, profile_id: int | None) -> AccessProfile | None:
    return db.get(AccessProfile, profile_id) if profile_id is not None else None


def _user_out(db: Session, user: User, overridden: set[int] | None = None) -> dict:
    data = UserOut.model_validate(user).model_dump()
    data["positions"] = [p.model_dump() for p in positions_of(db, user.id)]
    if overridden is None:
        overridden = _users_with_overrides(db, [user.id])
    data["has_overrides"] = user.id in overridden
    return data


def _picker_out(db: Session, user: User) -> dict:
    """`_user_out` without the access fields (`profile_id`, `has_overrides`)."""
    data = UserOut.model_validate(user).model_dump(exclude={"profile_id", "has_overrides"})
    data["positions"] = [p.model_dump() for p in positions_of(db, user.id)]
    return data


@router.get("/me")
def me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    # Only /users/me ever attaches an access map, and only the caller's own: access_payload runs
    # effective_access per user, so attaching it to every colleague returned by list_users below
    # would leak their grants and do needless work for an endpoint everyone signed in can call.
    data = _user_out(db, user)
    data["ticket_system"] = ticket_system()
    data["access"] = access_payload(db, user)
    data["words"] = page_words()
    return ok(data)


@router.get("")
def list_users(
    status_filter: str | None = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    # An ungated picker endpoint for everyone signed in (collaborator/assignee pickers etc.) —
    # see the comment on me() above for why it must never attach an access map.
    q = select(User).order_by(User.full_name, User.id)
    if status_filter:
        try:
            q = q.where(User.status == UserStatus(status_filter))
        except ValueError:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Unknown status filter")
    users = db.scalars(q).all()
    # only user admins see pending/disabled accounts; everyone else gets active
    # members (for collaborator pickers)
    if not has(db, user, "admin", Level.manage):
        users = [u for u in users if u.status == UserStatus.active]
        # Who holds which profile, and who has been tweaked, is admin business too.
        return ok([_picker_out(db, u) for u in users])
    overridden = _users_with_overrides(db, [u.id for u in users])
    return ok([_user_out(db, u, overridden) for u in users])


@router.post("/{user_id}/approve")
def approve(
    user_id: int,
    body: ApproveIn,
    admin: User = Depends(admin_manage),
    db: Session = Depends(get_db),
):
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    before = {"status": target.status.value, "profile_id": target.profile_id}
    target.status = UserStatus.active
    if body.profile_id is not None:
        profile = _profile_or_none(db, body.profile_id)
        if profile is None:
            # Given profile_id didn't resolve: default to the joiner setting.
            profile = _profile_or_none(db, get_setting(db, "default_profile_id"))
        target.profile_id = profile.id if profile else None
    elif _profile_or_none(db, target.profile_id) is None:
        # No profile_id given, and the user doesn't already have a valid one
        # (new joiner, or a dangling legacy profile_id): default to the
        # joiner setting.
        profile = _profile_or_none(db, get_setting(db, "default_profile_id"))
        target.profile_id = profile.id if profile else None
    # else: re-activating someone who already has a valid profile (e.g. a
    # disabled administrator) must not demote them -- keep target.profile_id as-is.
    db.flush()
    assert_admin_remains(db, admin)
    after = {"status": target.status.value, "profile_id": target.profile_id}
    log_action(db, admin.id, "approve_user", "user", target.id, {"before": before, "after": after})
    db.commit()
    return ok(UserOut.model_validate(target).model_dump())


@router.patch("/{user_id}")
def update_user(
    user_id: int,
    body: UserPatch,
    admin: User = Depends(admin_manage),
    db: Session = Depends(get_db),
):
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    changes = body.model_dump(exclude_unset=True)
    if changes.get("job_title_id") is not None and db.get(JobTitle, changes["job_title_id"]) is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Unknown job title")
    for field, value in changes.items():
        setattr(target, field, value)
    log_action(db, admin.id, "update_user", "user", target.id, {"fields": sorted(changes)})
    db.commit()
    return ok(UserOut.model_validate(target).model_dump())


@router.post("/{user_id}/reset-password")
def reset_password(
    user_id: int,
    admin: User = Depends(admin_manage),
    db: Session = Depends(get_db),
):
    """Generate a temporary password for the user (no email infra; the admin
    hands it over out-of-band). Also re-activates a disabled account, and ends the
    person's sign-ins everywhere."""
    import secrets

    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    temp = pack.value("PASSWORD_PREFIX") + secrets.token_urlsafe(9)
    target.password_hash = hash_password(temp)
    target.token_version = User.token_version + 1
    if target.status == UserStatus.disabled:
        target.status = UserStatus.active
    log_action(db, admin.id, "reset_password", "user", target.id)
    db.commit()
    return ok({"temp_password": temp, "user": UserOut.model_validate(target).model_dump()})


@router.post("/me/change-password")
def change_password(
    body: ChangePasswordIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Ends the person's sign-ins everywhere, and returns a new token for this browser."""
    account = ("own-password", str(user.id))
    refuse_guessing(*account)
    if not verify_password(body.current_password, user.password_hash):
        wrong_password(*account)
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Current password is incorrect")
    user.password_hash = hash_password(body.new_password)
    user.token_version = User.token_version + 1
    log_action(db, user.id, "change_password", "user", user.id)
    db.commit()
    db.refresh(user)
    token = create_access_token(user.id, user.role.value, get_setting(db, "session_hours"), user.token_version)
    return ok({"access_token": token})


@router.delete("/{user_id}")
def delete_user(
    user_id: int,
    admin: User = Depends(admin_manage),
    db: Session = Depends(get_db),
):
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    if target.id == admin.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Cannot delete your own account")
    name = target.full_name
    try:
        # keep the audit trail but anonymise the actor, otherwise every
        # account that ever registered would be undeletable
        db.query(AuditLog).filter(AuditLog.actor_id == target.id).update(
            {"actor_id": None}
        )
        # vacate org seats explicitly (not just relying on FK ON DELETE SET
        # NULL/CASCADE) so SQLite without the FK pragma behaves the same as Postgres
        db.query(Team).filter(Team.leader_id == target.id).update({"leader_id": None})
        db.query(OrgRole).filter(OrgRole.lead_id == target.id).update({"lead_id": None})
        db.query(OrgRoleMember).filter(OrgRoleMember.user_id == target.id).delete()
        db.delete(target)
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This account has linked records (tasks, issuances, audit history). "
            "Deactivate it instead.",
        )
    assert_admin_remains(db, admin)
    log_action(db, admin.id, "delete_user", "user", user_id, {"name": name})
    db.commit()
    return ok()


@router.post("/{user_id}/disable")
def disable(
    user_id: int,
    admin: User = Depends(admin_manage),
    db: Session = Depends(get_db),
):
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    if target.id == admin.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Cannot disable your own account")
    target.status = UserStatus.disabled
    db.flush()
    assert_admin_remains(db, admin)
    log_action(db, admin.id, "disable_user", "user", target.id)
    db.commit()
    return ok(UserOut.model_validate(target).model_dump())
