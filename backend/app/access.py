"""Access engine: module grants, profiles, per-user overrides and seeding."""
from __future__ import annotations

from collections.abc import Callable
from enum import Enum, IntEnum
from typing import NamedTuple

from fastapi import Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import optional
from app.db import get_db
from app.deps import get_current_user
from app.models import (
    AccessProfile,
    OrgRole,
    OrgRoleMember,
    ProfileGrant,
    Role,
    Task,
    TaskCollaborator,
    Team,
    User,
    UserOverride,
    UserStatus,
)

# The keys that grants and settings hold, in the order Admin shows them.
_SHARED_MODULES = (
    "home",
    "tickets",
    "ask",
    "tasks",
    "workload",
    "inventory",
    "stocktake",
    "huddles",
    "leave",
    "requests",
    "admin",
)
# with the optional ones that this installation has (app.optional)
MODULES: tuple[str, ...] = tuple(
    module for shared in _SHARED_MODULES
    for module in (shared, *(m for m in optional.AFTER.get(shared, ()) if m in optional.modules()))
)

# Never switched off: where everyone lands, and where modules are switched on again.
ALWAYS_ON = frozenset({"home", "admin"})

# Only these modules carry a scope; `home` inherits `tasks`' scope rather than
# carrying its own.
SCOPED = frozenset({"tasks", "workload", "leave"})


class Level(IntEnum):
    hidden = 0
    view = 1
    edit = 2
    manage = 3


class Scope(str, Enum):
    own = "own"
    roles = "roles"
    teams = "teams"
    everyone = "everyone"


class Grant(NamedTuple):
    level: Level
    scope: Scope | None


def _profile(default: Level, exceptions: dict[str, Level]) -> dict[str, Grant]:
    """Build a profile's grants: `default` level everywhere, overridden per
    `exceptions`; scoped modules always seed as `everyone`."""
    grants: dict[str, Grant] = {}
    for module in MODULES:
        level = exceptions.get(module, default)
        scope = Scope.everyone if module in SCOPED else None
        grants[module] = Grant(level, scope)
    return grants


_HIDDEN = dict.fromkeys(optional.MANAGERS_ONLY, Level.hidden)
_engineer = _profile(Level.edit, {"stocktake": Level.hidden, "admin": Level.hidden, **_HIDDEN})
_assistant = dict(_engineer)
_assistant["stocktake"] = Grant(Level.edit, _assistant["stocktake"].scope)
_assistant["requests"] = Grant(Level.view, _assistant["requests"].scope)

# Seeded profiles: every module present, all scopes "everyone".
SEED_PROFILES: dict[str, dict[str, Grant]] = {
    "Head": _profile(Level.manage, {}),
    "Team Leader": _profile(
        Level.manage,
        {
            "admin": Level.hidden,
            "leave": Level.edit,
            "requests": Level.edit,
            **_HIDDEN,
        },
    ),
    "Engineer": _engineer,
    "Assistant": _assistant,
}

# Legacy role -> profile name.
ROLE_PROFILE: dict[Role, str] = {
    Role.admin: "Head",
    Role.manager: "Team Leader",
    Role.engineer: "Engineer",
    Role.assistant: "Assistant",
}

DEFAULT_JOINER = "Engineer"


def _modules_off(db: Session) -> frozenset[str]:
    """Single plug-in point for the `modules_off` setting: the modules the administrator has
    switched off for everyone, never one of ALWAYS_ON.

    Local import: app.app_settings imports DEFAULT_JOINER from this module at module
    load time, so importing it back at module level here would be circular."""
    from app.app_settings import get_setting

    return frozenset(get_setting(db, "modules_off")) - ALWAYS_ON


SWITCHED_OFF = "This part of SVCLand is switched off."


def require_module_on(db: Session, module: str) -> None:
    """403 SWITCHED_OFF when the administrator has switched `module` off. For the paths that
    `has`/`require_access` do not cover: those that serve no signed-in user (public
    intake, paired displays, upload keys), and those of one module that use another's data."""
    if module in _modules_off(db):
        raise HTTPException(status.HTTP_403_FORBIDDEN, SWITCHED_OFF)


def _base_grants(db: Session, user: User) -> dict[str, Grant]:
    profile = db.get(AccessProfile, user.profile_id) if user.profile_id is not None else None
    if profile is None:
        # No profile_id, or it points at a profile that no longer exists.
        return dict(SEED_PROFILES[ROLE_PROFILE[user.role]])

    rows = db.scalars(select(ProfileGrant).where(ProfileGrant.profile_id == profile.id)).all()
    grants = {
        row.module: Grant(Level[row.level], Scope(row.scope) if row.scope else None)
        for row in rows
        if row.module in MODULES  # not one left by a module this tree lacks
    }
    # Defensive: every module key must be present even if a (future, custom)
    # profile is missing one.
    for module in MODULES:
        grants.setdefault(module, Grant(Level.hidden, Scope.everyone if module in SCOPED else None))
    return grants


def _apply_overrides(db: Session, user: User, grants: dict[str, Grant]) -> None:
    overrides = db.scalars(select(UserOverride).where(UserOverride.user_id == user.id)).all()
    for row in overrides:
        current = grants.get(row.module)
        if current is None:
            continue
        level = Level[row.level] if row.level is not None else current.level
        scope = Scope(row.scope) if row.scope is not None else current.scope
        grants[row.module] = Grant(level, scope)


def _apply_modules_off(db: Session, grants: dict[str, Grant]) -> None:
    for module in _modules_off(db):
        if module in grants:
            grants[module] = Grant(Level.hidden, grants[module].scope)


def own_grants(db: Session, user: User) -> dict[str, Grant]:
    """A user's grants for every module, whether it is switched on or off: profile, then overrides
    field-by-field."""
    grants = _base_grants(db, user)
    _apply_overrides(db, user, grants)
    return grants


def effective_access(db: Session, user: User) -> dict[str, Grant]:
    """`own_grants`, then `modules_off` forced to hidden."""
    grants = own_grants(db, user)
    _apply_modules_off(db, grants)
    return grants


def access_payload(db: Session, user: User) -> dict[str, dict[str, str | None]]:
    """`effective_access`, serialized for the API: `{module: {level, scope}}`."""
    return {
        module: {"level": grant.level.name, "scope": grant.scope.value if grant.scope else None}
        for module, grant in effective_access(db, user).items()
    }


def has(db: Session, user: User, module: str, level: Level) -> bool:
    grant = effective_access(db, user).get(module)
    return grant is not None and grant.level >= level


def require_access(module: str, level: Level, *others: tuple[str, Level]) -> Callable[..., User]:
    """FastAPI dependency: 403 "You don't have access to this. Ask an administrator" unless the current
    user has at least `level` on `module`, or what one of `others` asks for.

    Validates each module immediately (at route-decoration time), not on the
    first request: a typo'd module name in a route would otherwise silently
    403 every caller forever instead of failing loudly at import."""
    needs = ((module, level), *others)
    for name, _ in needs:
        if name not in MODULES:
            raise ValueError(f"require_access: unknown module {name!r}")

    def checker(
        user: User = Depends(get_current_user), db: Session = Depends(get_db)
    ) -> User:
        if not any(has(db, user, *need) for need in needs):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "You don't have access to this. Ask an administrator")
        return user

    return checker


def assert_admin_remains(db: Session, actor: User) -> None:
    """Guards against ever locking everyone out of Admin. Call after
    `db.flush()`-ing a change that might affect who can manage `admin`, and
    before `db.commit()`: on violation this raises 409 and the caller must
    not commit (closing the session without committing rolls the change
    back).

    Two independent failure modes, checked in this order: (1) the change
    would leave zero active users with effective `admin: manage` anywhere in
    the system; (2) `actor` specifically lost their own `admin: manage`, even
    though other admins remain."""
    active_users = db.scalars(select(User).where(User.status == UserStatus.active)).all()
    if not any(has(db, u, "admin", Level.manage) for u in active_users):
        raise HTTPException(
            status.HTTP_409_CONFLICT, "This would leave nobody able to manage Admin."
        )
    fresh_actor = db.get(User, actor.id)
    if (
        fresh_actor is None
        or fresh_actor.status != UserStatus.active
        or not has(db, fresh_actor, "admin", Level.manage)
    ):
        raise HTTPException(
            status.HTTP_409_CONFLICT, "You can't remove your own Admin access."
        )


def visible_user_ids(db: Session, viewer: User, module: str) -> set[int] | None:
    """The user ids whose data `viewer` may see under `module`'s scope.

    `None` means everyone (unscoped module, or an explicit scope `everyone`).
    `own` is just the viewer. `roles` is the viewer plus every lead and member
    of every org role the viewer holds a seat in (as lead or member). `teams`
    is the viewer plus every leader, lead and member across every team the
    viewer holds a seat in (as leader, lead, or member of any of its roles).
    Vacant seats (no `lead_id` / `leader_id`) contribute nothing.

    Fails closed: a module with no recognized grant (e.g. a typo'd module
    name), or a scoped module whose grant carries no scope (bad/legacy
    data), is treated as `own` rather than `everyone`. Only an unscoped
    module, or an actual `Scope.everyone` grant, returns `None`."""
    grant = effective_access(db, viewer).get(module)
    if grant is None:
        return {viewer.id}
    if module not in SCOPED:
        return None
    if grant.scope is None:
        return {viewer.id}
    if grant.scope == Scope.everyone:
        return None
    if grant.scope == Scope.own:
        return {viewer.id}
    if grant.scope == Scope.roles:
        return _roles_scope_ids(db, viewer)
    return _teams_scope_ids(db, viewer)


def task_visible_clause(ids: set[int] | None):
    """The owner-or-collaborator predicate for `Task` rows visible to a
    `tasks`-scoped viewer whose `visible_user_ids(...)` is `ids`. `None`
    (everyone) has no clause to apply."""
    if ids is None:
        return None
    return Task.owner_id.in_(ids) | Task.collaborators.any(TaskCollaborator.user_id.in_(ids))


def sees_task(db: Session, viewer: User, task_id: int) -> bool:
    """Whether `viewer` could open the task: the `tasks` level, then its scope."""
    if not has(db, viewer, "tasks", Level.view):
        return False
    clause = task_visible_clause(visible_user_ids(db, viewer, "tasks"))
    return clause is None or db.scalar(select(Task.id).where(Task.id == task_id, clause)) is not None


def _roles_scope_ids(db: Session, viewer: User) -> set[int]:
    role_ids = set(db.scalars(select(OrgRole.id).where(OrgRole.lead_id == viewer.id)).all())
    role_ids |= set(
        db.scalars(select(OrgRoleMember.role_id).where(OrgRoleMember.user_id == viewer.id)).all()
    )
    ids = {viewer.id}
    if role_ids:
        ids |= set(
            db.scalars(
                select(OrgRole.lead_id).where(OrgRole.id.in_(role_ids), OrgRole.lead_id.is_not(None))
            ).all()
        )
        ids |= set(
            db.scalars(
                select(OrgRoleMember.user_id).where(OrgRoleMember.role_id.in_(role_ids))
            ).all()
        )
    return ids


def _teams_scope_ids(db: Session, viewer: User) -> set[int]:
    team_ids = set(db.scalars(select(Team.id).where(Team.leader_id == viewer.id)).all())
    team_ids |= set(db.scalars(select(OrgRole.team_id).where(OrgRole.lead_id == viewer.id)).all())
    member_role_ids = set(
        db.scalars(select(OrgRoleMember.role_id).where(OrgRoleMember.user_id == viewer.id)).all()
    )
    if member_role_ids:
        team_ids |= set(
            db.scalars(select(OrgRole.team_id).where(OrgRole.id.in_(member_role_ids))).all()
        )

    ids = {viewer.id}
    if not team_ids:
        return ids
    ids |= set(
        db.scalars(
            select(Team.leader_id).where(Team.id.in_(team_ids), Team.leader_id.is_not(None))
        ).all()
    )
    role_ids = set(db.scalars(select(OrgRole.id).where(OrgRole.team_id.in_(team_ids))).all())
    if role_ids:
        ids |= set(
            db.scalars(
                select(OrgRole.lead_id).where(OrgRole.id.in_(role_ids), OrgRole.lead_id.is_not(None))
            ).all()
        )
        ids |= set(
            db.scalars(
                select(OrgRoleMember.user_id).where(OrgRoleMember.role_id.in_(role_ids))
            ).all()
        )
    return ids


def seed_access(db: Session) -> None:
    """Once ever per table: create the four seed profiles unless profiles
    already exist, then assign `profile_id` to any active or disabled user
    missing one, by their legacy role. Pending users are left alone: they get
    their profile when approved (the joiner default, or the administrator's pick)."""
    if db.scalar(select(AccessProfile.id).limit(1)) is None:
        for name, grants in SEED_PROFILES.items():
            profile = AccessProfile(name=name)
            db.add(profile)
            db.flush()  # assign profile.id before inserting its grants
            for module, grant in grants.items():
                db.add(
                    ProfileGrant(
                        profile_id=profile.id,
                        module=module,
                        level=grant.level.name,
                        scope=grant.scope.value if grant.scope else None,
                    )
                )
        db.commit()

    profile_ids = {name: pid for name, pid in db.execute(select(AccessProfile.name, AccessProfile.id))}
    unassigned = select(User).where(
        User.profile_id.is_(None), User.status.in_((UserStatus.active, UserStatus.disabled))
    )
    for user in db.scalars(unassigned).all():
        profile_name = ROLE_PROFILE.get(user.role)
        if profile_name:
            user.profile_id = profile_ids.get(profile_name)
    db.commit()
