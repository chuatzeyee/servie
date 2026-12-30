"""Admin API for access profiles, per-person overrides, and an access-history
feed. Everything here requires `admin: manage`."""

from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app import optional
from app.access import (
    MODULES,
    SCOPED,
    Grant,
    Level,
    Scope,
    access_payload,
    assert_admin_remains,
    require_access,
)
from app.app_settings import get_setting
from app.audit import log_action
from app.db import get_db
from app.envelope import ok
from app.models import AccessProfile, AuditLog, ProfileGrant, User, UserOverride, UserStatus
from app.org_profile import page_words, ticket_system
from app.routes.users import _user_out
from app.schemas import (
    GrantIn,
    OverrideFieldIn,
    OverridesIn,
    ProfileAssignIn,
    ProfileIn,
    ProfilePatch,
    ViewAsEndIn,
)
from app.security import create_view_as_token

router = APIRouter(prefix="/api/access", tags=["access"])

admin_manage = require_access("admin", Level.manage)

# The labels of the app's own navigation.
MODULE_LABELS: dict[str, str] = {
    "home": "Home",
    "tickets": "Tickets",
    "ask": "IT help",
    "tasks": "Tasks (Board, Timeline, Table)",
    "workload": "Workload",
    "inventory": "Inventory",
    "stocktake": "Stocktake",
    "huddles": "Huddles",
    "leave": "Leave",
    "requests": "Requests",
    "admin": "Admin",
    **optional.LABELS,
}

HISTORY_KINDS = ("org", "profile", "override", "user", "setting", "view_as")

# Action names that predate the `<kind>_...` convention: logged by
# routes/users.py and routes/auth.py, all about a `user` entity.
_LEGACY_USER_ACTIONS = {
    "register",
    "approve_user",
    "set_role",
    "update_user",
    "reset_password",
    "change_password",
    "delete_user",
    "disable_user",
}


def _history_kind(action: str) -> str | None:
    """The history `kind` an audit-log `action` belongs to, or `None` if it
    isn't one of the admin/access kinds this feed surfaces (e.g. task or
    ticket activity, which belongs to the separate /api/activity feed)."""
    if action in _LEGACY_USER_ACTIONS:
        return "user"
    for kind in HISTORY_KINDS:
        if action == kind or action.startswith(kind + "_"):
            return kind
    return None


def _kind_prefix_clause(kind: str):
    """SQL predicate: `action == kind` or `action` starts with `"{kind}_"`.
    Underscores in `kind` itself are escaped so they match literally rather
    than acting as a SQL `LIKE` single-character wildcard (relevant for
    `view_as`, which contains one)."""
    escaped = kind.replace("\\", "\\\\").replace("_", "\\_")
    return or_(AuditLog.action == kind, AuditLog.action.like(f"{escaped}\\_%", escape="\\"))


def _kind_sql_clause(kind: str | None):
    """The SQL predicate matching audit rows for `kind` (or, if `None`, for
    any recognized kind) -- filtering happens in the query itself so cursor
    pagination never has to over-fetch and re-scan in Python."""

    def clause_for(k: str):
        if k == "user":
            return or_(_kind_prefix_clause("user"), AuditLog.action.in_(_LEGACY_USER_ACTIONS))
        return _kind_prefix_clause(k)

    if kind is not None:
        return clause_for(kind)
    return or_(*(clause_for(k) for k in HISTORY_KINDS))


# ---------- validation helpers ----------


def _parse_level(raw: str) -> Level:
    try:
        return Level[raw]
    except KeyError:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown level: {raw!r}")


def _parse_scope(raw: str) -> Scope:
    try:
        return Scope(raw)
    except ValueError:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown scope: {raw!r}")


def _parse_profile_grant(module: str, raw: GrantIn) -> Grant:
    """A profile grant's level/scope, validated but not yet defaulted: unknown
    module/level/scope is 422; a scope on an unscoped module is 422. For a
    scoped module, `scope=None` here means "not given" -- `update_profile`
    decides whether that means "keep the existing row's scope" or "default to
    `everyone`" for a brand-new row; this helper has no DB access to know
    which applies."""
    if module not in MODULES:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown module: {module!r}")
    level = _parse_level(raw.level)
    if module in SCOPED:
        scope = _parse_scope(raw.scope) if raw.scope is not None else None
    elif raw.scope is not None:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, f"{module!r} does not carry a scope"
        )
    else:
        scope = None
    return Grant(level, scope)


def _parse_override(module: str, raw: OverrideFieldIn) -> tuple[Level | None, Scope | None]:
    """A per-user override field: level/scope stay `None` (inherit from the
    profile) unless given; a scope on an unscoped module is 422; an entry
    that sets neither (`{}`) is 422 -- it would be a no-op, so the caller
    almost certainly meant to omit the module entirely instead."""
    if module not in MODULES:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown module: {module!r}")
    if raw.level is None and raw.scope is None:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            f"{module!r} override must set level or scope",
        )
    level = _parse_level(raw.level) if raw.level is not None else None
    scope = None
    if raw.scope is not None:
        if module not in SCOPED:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY, f"{module!r} does not carry a scope"
            )
        scope = _parse_scope(raw.scope)
    return level, scope


def _default_grants() -> dict[str, Grant]:
    return {m: Grant(Level.hidden, Scope.everyone if m in SCOPED else None) for m in MODULES}


# ---------- serialization helpers ----------


def _serialize_profile(db: Session, profile: AccessProfile) -> dict:
    rows = db.scalars(select(ProfileGrant).where(ProfileGrant.profile_id == profile.id)).all()
    grants = {r.module: {"level": r.level, "scope": r.scope} for r in rows if r.module in MODULES}
    for module, grant in _default_grants().items():
        grants.setdefault(
            module, {"level": grant.level.name, "scope": grant.scope.value if grant.scope else None}
        )
    user_count = db.scalar(select(func.count(User.id)).where(User.profile_id == profile.id)) or 0
    return {"id": profile.id, "name": profile.name, "user_count": user_count, "grants": grants}


def _user_access_payload(db: Session, target: User) -> dict:
    overrides = {
        r.module: {"level": r.level, "scope": r.scope}
        for r in db.scalars(select(UserOverride).where(UserOverride.user_id == target.id)).all()
        if r.module in MODULES
    }
    return {
        "profile_id": target.profile_id,
        "overrides": overrides,
        "effective": access_payload(db, target),
    }


def _get_profile(db: Session, profile_id: int) -> AccessProfile:
    profile = db.get(AccessProfile, profile_id)
    if profile is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Profile not found")
    return profile


def _get_user(db: Session, user_id: int) -> User:
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    return user


# ---------- GET /api/access/modules ----------


@router.get("/modules")
def list_modules(admin: User = Depends(admin_manage)):
    return ok([{"key": m, "label": MODULE_LABELS[m], "scoped": m in SCOPED} for m in MODULES])


# ---------- profiles ----------


@router.get("/profiles")
def list_profiles(admin: User = Depends(admin_manage), db: Session = Depends(get_db)):
    profiles = db.scalars(select(AccessProfile).order_by(AccessProfile.id)).all()
    return ok([_serialize_profile(db, p) for p in profiles])


@router.post("/profiles", status_code=status.HTTP_201_CREATED)
def create_profile(
    body: ProfileIn, admin: User = Depends(admin_manage), db: Session = Depends(get_db)
):
    if body.copy_from is not None:
        source = _get_profile(db, body.copy_from)
        rows = db.scalars(select(ProfileGrant).where(ProfileGrant.profile_id == source.id)).all()
        grants = {
            r.module: Grant(Level[r.level], Scope(r.scope) if r.scope else None) for r in rows
        }
        for module, grant in _default_grants().items():
            grants.setdefault(module, grant)
    else:
        grants = _default_grants()

    profile = AccessProfile(name=body.name)
    db.add(profile)
    db.flush()
    for module, grant in grants.items():
        db.add(
            ProfileGrant(
                profile_id=profile.id,
                module=module,
                level=grant.level.name,
                scope=grant.scope.value if grant.scope else None,
            )
        )
    after = _serialize_profile(db, profile)
    log_action(
        db, admin.id, "profile_create", "profile", profile.id, {"before": None, "after": after}
    )
    db.commit()
    return ok(after)


@router.patch("/profiles/{profile_id}")
def update_profile(
    profile_id: int,
    body: ProfilePatch,
    admin: User = Depends(admin_manage),
    db: Session = Depends(get_db),
):
    profile = _get_profile(db, profile_id)
    before = _serialize_profile(db, profile)

    if body.name is not None:
        profile.name = body.name

    if body.grants is not None:
        validated = {
            module: _parse_profile_grant(module, raw) for module, raw in body.grants.items()
        }
        existing = {
            r.module: r
            for r in db.scalars(
                select(ProfileGrant).where(ProfileGrant.profile_id == profile_id)
            ).all()
        }
        for module, grant in validated.items():
            row = existing.get(module)
            scope = grant.scope
            if module in SCOPED and scope is None:
                # No scope given in the PATCH: keep the existing row's scope
                # untouched; only a brand-new row (nothing to keep) defaults
                # to `everyone`.
                scope = Scope(row.scope) if row is not None and row.scope else Scope.everyone
            if row is None:
                db.add(
                    ProfileGrant(
                        profile_id=profile_id,
                        module=module,
                        level=grant.level.name,
                        scope=scope.value if scope else None,
                    )
                )
            else:
                row.level = grant.level.name
                row.scope = scope.value if scope else None

    db.flush()
    assert_admin_remains(db, admin)
    after = _serialize_profile(db, profile)
    log_action(
        db, admin.id, "profile_update", "profile", profile.id, {"before": before, "after": after}
    )
    db.commit()
    return ok(after)


@router.delete("/profiles/{profile_id}")
def delete_profile(
    profile_id: int, admin: User = Depends(admin_manage), db: Session = Depends(get_db)
):
    profile = _get_profile(db, profile_id)
    if db.scalar(select(User.id).where(User.profile_id == profile_id)):
        raise HTTPException(status.HTTP_409_CONFLICT, "People still have this profile. Give them another one first")
    if get_setting(db, "default_profile_id") == profile_id:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "This is the default profile for new joiners. Choose another default first"
        )
    before = _serialize_profile(db, profile)
    db.query(ProfileGrant).filter(ProfileGrant.profile_id == profile_id).delete()
    db.delete(profile)
    log_action(
        db, admin.id, "profile_delete", "profile", profile_id, {"before": before, "after": None}
    )
    db.commit()
    return ok()


# ---------- per-user profile / overrides ----------


@router.put("/users/{user_id}/profile")
def set_user_profile(
    user_id: int,
    body: ProfileAssignIn,
    admin: User = Depends(admin_manage),
    db: Session = Depends(get_db),
):
    target = _get_user(db, user_id)
    profile = _get_profile(db, body.profile_id)
    before = target.profile_id
    target.profile_id = profile.id
    db.flush()
    assert_admin_remains(db, admin)
    log_action(
        db, admin.id, "user_set_profile", "user", target.id,
        {"before": {"profile_id": before}, "after": {"profile_id": profile.id}},
    )
    db.commit()
    return ok(_user_access_payload(db, target))


@router.get("/users/{user_id}")
def get_user_access(
    user_id: int, admin: User = Depends(admin_manage), db: Session = Depends(get_db)
):
    target = _get_user(db, user_id)
    return ok(_user_access_payload(db, target))


@router.put("/users/{user_id}/overrides")
def set_user_overrides(
    user_id: int,
    body: OverridesIn,
    admin: User = Depends(admin_manage),
    db: Session = Depends(get_db),
):
    target = _get_user(db, user_id)
    before = {
        r.module: {"level": r.level, "scope": r.scope}
        for r in db.scalars(select(UserOverride).where(UserOverride.user_id == user_id)).all()
        if r.module in MODULES
    }
    validated = {module: _parse_override(module, raw) for module, raw in body.overrides.items()}

    db.query(UserOverride).filter(UserOverride.user_id == user_id, UserOverride.module.in_(MODULES)).delete()
    for module, (level, scope) in validated.items():
        db.add(
            UserOverride(
                user_id=user_id,
                module=module,
                level=level.name if level is not None else None,
                scope=scope.value if scope else None,
            )
        )
    db.flush()
    assert_admin_remains(db, admin)
    after = {
        module: {"level": level.name if level is not None else None, "scope": scope.value if scope else None}
        for module, (level, scope) in validated.items()
    }
    log_action(
        db, admin.id, "override_set", "user", target.id, {"before": before, "after": after}
    )
    db.commit()
    return ok(_user_access_payload(db, target))


# ---------- view as ----------


@router.post("/view-as/end")
def end_view_as(
    body: ViewAsEndIn, admin: User = Depends(admin_manage), db: Session = Depends(get_db)
):
    """Called with the administrator's OWN token (a view-as token is refused anyway -- this is
    a POST) once the banner's Exit is clicked, once the frontend notices the session
    token has expired, or on an explicit sign-out while still viewing as someone (the
    frontend restores the administrator's own token first in all three cases, so this call
    always goes out on it). Audit only: there is no server-side session to tear down,
    the token simply stops being used.

    Registered before `/view-as/{user_id}` below: FastAPI matches routes in
    registration order, and `{user_id}` would otherwise swallow `/view-as/end` and
    try (and fail) to parse "end" as an int."""
    target = _get_user(db, body.target_id)
    log_action(
        db, admin.id, "view_as_end", "user", target.id,
        {"before": None, "after": {"target_id": target.id, "target_name": target.full_name}},
    )
    db.commit()
    return ok()


@router.post("/view-as/{user_id}")
def start_view_as(
    user_id: int, admin: User = Depends(admin_manage), db: Session = Depends(get_db)
):
    """Starts a read-only, 30-minute "View as" session on `target`: issues a token
    whose `sub` is the target (so every gated route sees their access, not the administrator's)
    and whose `va` is the administrator (so app.deps.get_current_user can enforce read-only and
    refuse chaining). Audited here; ending the session audits separately (view-as
    tokens can't reach that endpoint -- it's a POST -- so the administrator's own token calls
    it instead)."""
    target = _get_user(db, user_id)
    if target.id == admin.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "You can't view as yourself.")
    if target.status != UserStatus.active:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Can't view as an inactive user.")

    token = create_view_as_token(admin.id, target.id, admin.token_version)
    user_payload = _user_out(db, target)
    user_payload["ticket_system"] = ticket_system()
    user_payload["access"] = access_payload(db, target)
    user_payload["words"] = page_words()

    log_action(
        db, admin.id, "view_as_start", "user", target.id,
        {"before": None, "after": {"target_id": target.id, "target_name": target.full_name}},
    )
    db.commit()
    return ok({"access_token": token, "user": user_payload})


# ---------- history ----------


def _serialize_history_row(db: Session, row: AuditLog, kind: str) -> dict:
    actor = None
    if row.actor_id is not None:
        a = db.get(User, row.actor_id)
        if a is not None:
            actor = {"id": a.id, "full_name": a.full_name}
    try:
        detail = json.loads(row.detail) if row.detail else {}
    except ValueError:
        detail = {}
    return {
        "id": row.id,
        "at": row.at.isoformat() + ("" if row.at.tzinfo else "+00:00"),
        "actor": actor,
        "action": row.action,
        "kind": kind,
        "entity_type": row.entity_type,
        "entity_id": row.entity_id,
        "detail": detail,
    }


@router.get("/history")
def history(
    user_id: int | None = None,
    kind: str | None = None,
    limit: int = 100,
    before_id: int | None = None,
    admin: User = Depends(admin_manage),
    db: Session = Depends(get_db),
):
    if kind is not None and kind not in HISTORY_KINDS:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown kind: {kind!r}")
    limit = max(1, min(limit, 500))

    q = select(AuditLog).where(_kind_sql_clause(kind)).order_by(AuditLog.id.desc())
    if user_id is not None:
        # Changes made BY this person, or TO this person (e.g. an admin
        # setting someone else's role/profile logs actor_id=admin,
        # entity_id=target -- both directions belong to the target's history).
        q = q.where(
            or_(
                AuditLog.actor_id == user_id,
                and_(AuditLog.entity_type == "user", AuditLog.entity_id == user_id),
            )
        )
    if before_id is not None:
        q = q.where(AuditLog.id < before_id)
    rows = db.scalars(q.limit(limit)).all()
    return ok([_serialize_history_row(db, row, _history_kind(row.action)) for row in rows])
