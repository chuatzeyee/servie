from __future__ import annotations

import enum
from datetime import date, datetime, timezone

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Enum,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship, validates

from app.db import Base
from app.ticket_people import person_id


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Role(str, enum.Enum):
    admin = "admin"
    manager = "manager"
    engineer = "engineer"
    assistant = "assistant"


class UserStatus(str, enum.Enum):
    pending = "pending"
    active = "active"
    disabled = "disabled"


class TaskStatus(str, enum.Enum):
    backlog = "backlog"
    in_progress = "in_progress"
    blocked = "blocked"
    done = "done"


class Priority(str, enum.Enum):
    low = "low"
    normal = "normal"
    high = "high"
    urgent = "urgent"


class Recurrence(str, enum.Enum):
    none = "none"
    weekly = "weekly"
    monthly = "monthly"
    quarterly = "quarterly"


class NetworkColour(str, enum.Enum):
    """The design system's named tints (`--green`, `--green-tint`, `.stamp-green`, and so on)."""

    green = "green"
    amber = "amber"
    red = "red"


class AssetType(str, enum.Enum):
    desktop = "desktop"
    laptop = "laptop"
    monitor = "monitor"
    printer = "printer"
    storage = "storage"
    peripheral = "peripheral"
    other = "other"


class Stage(str, enum.Enum):
    new = "new"
    imaging = "imaging"
    ready = "ready"
    deployed = "deployed"
    repair = "repair"
    returned = "returned"
    written_off = "written_off"


class HuddleStatus(str, enum.Enum):
    draft = "draft"
    live = "live"
    ended = "ended"


class ItemSource(str, enum.Enum):
    shortlist = "shortlist"
    auto = "auto"
    adhoc = "adhoc"


class SightMethod(str, enum.Enum):
    voice = "voice"
    manual = "manual"


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    full_name: Mapped[str] = mapped_column(String(120))
    role: Mapped[Role] = mapped_column(Enum(Role), default=Role.engineer)
    title: Mapped[str] = mapped_column(String(120), default="")
    status: Mapped[UserStatus] = mapped_column(Enum(UserStatus), default=UserStatus.pending)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    job_title_id: Mapped[int | None] = mapped_column(
        ForeignKey("job_titles.id", ondelete="SET NULL"), nullable=True
    )
    # Fresh DBs get the real FK; existing DBs keep the plain INTEGER column
    # added by app.migrations (ALTER cannot add FKs portably).
    # effective_access() tolerates a profile_id that no longer resolves to a
    # profile and falls back to the role's seed profile.
    profile_id: Mapped[int | None] = mapped_column(
        ForeignKey("access_profiles.id", ondelete="SET NULL"), nullable=True
    )
    # Raised with every new password: a sign-in made before that is refused (app.deps).
    token_version: Mapped[int] = mapped_column(Integer, default=0, server_default="0")

    job_title: Mapped["JobTitle | None"] = relationship()


class JobTitle(Base):
    """Labels and sorts people; grants nothing."""

    __tablename__ = "job_titles"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(60), unique=True)
    sort: Mapped[int] = mapped_column(Integer, default=0)


class Team(Base):
    __tablename__ = "teams"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(60), unique=True)
    leader_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )


class OrgRole(Base):
    """A named position within a team (e.g. "Team Leader"); its lead is the incumbent."""

    __tablename__ = "org_roles"
    __table_args__ = (UniqueConstraint("team_id", "name"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    team_id: Mapped[int] = mapped_column(ForeignKey("teams.id"))
    name: Mapped[str] = mapped_column(String(80))
    lead_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )


class OrgRoleMember(Base):
    """Who sits in an org role; deleting the role or the user drops the membership."""

    __tablename__ = "org_role_members"

    role_id: Mapped[int] = mapped_column(
        ForeignKey("org_roles.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )


class AccessProfile(Base):
    """A named bundle of per-module grants (e.g. "Engineer"); seeded from
    app.access.SEED_PROFILES and assignable to users via User.profile_id."""

    __tablename__ = "access_profiles"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(60), unique=True)


class ProfileGrant(Base):
    """One module's level/scope within a profile."""

    __tablename__ = "profile_grants"

    profile_id: Mapped[int] = mapped_column(
        ForeignKey("access_profiles.id", ondelete="CASCADE"), primary_key=True
    )
    module: Mapped[str] = mapped_column(String(20), primary_key=True)
    level: Mapped[str] = mapped_column(String(10))
    scope: Mapped[str | None] = mapped_column(String(10), nullable=True)


class UserOverride(Base):
    """A per-user, per-module exception to their profile. `level`/`scope` are
    nullable: a null field means "keep the profile's value", so an override
    can replace just the level, just the scope, or both."""

    __tablename__ = "user_overrides"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    module: Mapped[str] = mapped_column(String(20), primary_key=True)
    level: Mapped[str | None] = mapped_column(String(10), nullable=True)
    scope: Mapped[str | None] = mapped_column(String(10), nullable=True)


class TaskCollaborator(Base):
    __tablename__ = "task_collaborators"
    __table_args__ = (UniqueConstraint("task_id", "user_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))

    user: Mapped[User] = relationship()


class TaskTag(Base):
    __tablename__ = "task_tags"
    __table_args__ = (UniqueConstraint("task_id", "tag"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    tag: Mapped[str] = mapped_column(String(60), index=True)


class TaskChecklistItem(Base):
    __tablename__ = "task_checklist_items"

    id: Mapped[int] = mapped_column(primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    text: Mapped[str] = mapped_column(String(500))
    done: Mapped[bool] = mapped_column(Boolean, default=False)
    position: Mapped[int] = mapped_column(Integer, default=0)


class TaskComment(Base):
    __tablename__ = "task_comments"

    id: Mapped[int] = mapped_column(primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    author_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    body: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    author: Mapped[User] = relationship()


class TaskMilestone(Base):
    __tablename__ = "task_milestones"

    id: Mapped[int] = mapped_column(primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    label: Mapped[str] = mapped_column(String(200))
    due_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    done: Mapped[bool] = mapped_column(Boolean, default=False)


class Task(Base):
    __tablename__ = "tasks"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(300))
    description: Mapped[str] = mapped_column(Text, default="")
    category: Mapped[str] = mapped_column(String(40), default="")  # TaskCategory.key, or empty
    status: Mapped[TaskStatus] = mapped_column(Enum(TaskStatus), default=TaskStatus.backlog)
    priority: Mapped[Priority] = mapped_column(Enum(Priority), default=Priority.normal)
    start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    approval_needed: Mapped[str] = mapped_column(String(300), default="")
    approval_due: Mapped[date | None] = mapped_column(Date, nullable=True)
    blocked_on: Mapped[str] = mapped_column(String(500), default="")
    support_needed: Mapped[str] = mapped_column(Text, default="")
    accesses_needed: Mapped[str] = mapped_column(Text, default="")
    external_stakeholders: Mapped[str] = mapped_column(String(500), default="")
    raise_at_huddle: Mapped[bool] = mapped_column(Boolean, default=False)
    recurring: Mapped[Recurrence] = mapped_column(Enum(Recurrence), default=Recurrence.none)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )

    owner: Mapped[User] = relationship()
    # each list has an order: PostgreSQL would give a changed row last
    collaborators: Mapped[list[TaskCollaborator]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by=TaskCollaborator.user_id
    )
    tags: Mapped[list[TaskTag]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by=TaskTag.tag
    )
    checklist: Mapped[list[TaskChecklistItem]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True,
        order_by=(TaskChecklistItem.position, TaskChecklistItem.id),
    )
    comments: Mapped[list[TaskComment]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by=TaskComment.created_at
    )
    milestones: Mapped[list[TaskMilestone]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by=TaskMilestone.id
    )


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[int] = mapped_column(primary_key=True)
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    action: Mapped[str] = mapped_column(String(80))
    entity_type: Mapped[str] = mapped_column(String(40))
    entity_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    detail: Mapped[str] = mapped_column(Text, default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    actor: Mapped[User | None] = relationship()


class Warehouse(Base):
    __tablename__ = "warehouses"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120), unique=True)
    building: Mapped[str] = mapped_column(String(40))  # Site.name
    room: Mapped[str] = mapped_column(String(60), default="")
    note: Mapped[str] = mapped_column(String(300), default="")


class Network(Base):
    """A network an asset can be on, edited in Admin. `key` is what assets and templates hold; it is
    made from the first name and never changes."""

    __tablename__ = "networks"

    key: Mapped[str] = mapped_column(String(20), primary_key=True)
    name: Mapped[str] = mapped_column(String(60), unique=True)
    colour: Mapped[str] = mapped_column(String(20))
    classification: Mapped[str] = mapped_column(String(40), default="")
    sort: Mapped[int] = mapped_column(Integer, default=0)


class TaskCategory(Base):
    """A category a task can be in, edited in Admin. Tasks hold its `key`, which never changes."""

    __tablename__ = "task_categories"

    key: Mapped[str] = mapped_column(String(40), primary_key=True)
    name: Mapped[str] = mapped_column("label", String(60), unique=True)
    sort: Mapped[int] = mapped_column(Integer, default=0)


class Site(Base):
    """A site that rooms and keys are at, edited in Admin. They hold its `name`, so a rename changes
    them too; `key` never changes."""

    __tablename__ = "sites"

    key: Mapped[str] = mapped_column(String(20), primary_key=True)
    name: Mapped[str] = mapped_column(String(40), unique=True)
    sort: Mapped[int] = mapped_column(Integer, default=0)


class AssetTemplate(Base):
    __tablename__ = "asset_templates"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200), unique=True)
    network: Mapped[str] = mapped_column(String(20))  # Network.key
    asset_type: Mapped[AssetType] = mapped_column(Enum(AssetType))
    model: Mapped[str] = mapped_column(String(200), default="")
    os: Mapped[str] = mapped_column(String(100), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    is_project_template: Mapped[bool] = mapped_column(Boolean, default=False)
    project_name: Mapped[str] = mapped_column(String(120), default="")


class Asset(Base):
    __tablename__ = "assets"

    id: Mapped[int] = mapped_column(primary_key=True)
    inventory_number: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    serial_number: Mapped[str] = mapped_column(String(120), default="")
    asset_type: Mapped[AssetType] = mapped_column(Enum(AssetType), default=AssetType.other)
    model: Mapped[str] = mapped_column(String(200), default="")
    os: Mapped[str] = mapped_column(String(100), default="")
    network: Mapped[str] = mapped_column(String(20))  # Network.key
    stage: Mapped[Stage] = mapped_column(Enum(Stage), default=Stage.new)
    warehouse_id: Mapped[int] = mapped_column(ForeignKey("warehouses.id"), index=True)
    template_id: Mapped[int | None] = mapped_column(
        ForeignKey("asset_templates.id"), nullable=True
    )
    assigned_to: Mapped[str] = mapped_column(String(200), default="")
    is_storage_device: Mapped[bool] = mapped_column(Boolean, default=False)
    barcode: Mapped[str] = mapped_column(String(120), default="", index=True)
    rfid_tag: Mapped[str] = mapped_column(String(120), default="", index=True)
    notes: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )

    warehouse: Mapped[Warehouse] = relationship()
    template: Mapped[AssetTemplate | None] = relationship()


class MovementKind(str, enum.Enum):
    created = "created"
    stage = "stage"
    warehouse = "warehouse"
    assigned = "assigned"
    loan_out = "loan_out"
    loan_return = "loan_return"
    sighted = "sighted"
    tagged = "tagged"


class AssetMovement(Base):
    """Movement history: every meaningful event in an asset's life."""

    __tablename__ = "asset_movements"

    id: Mapped[int] = mapped_column(primary_key=True)
    asset_id: Mapped[int] = mapped_column(
        ForeignKey("assets.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[MovementKind] = mapped_column(Enum(MovementKind))
    actor_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    from_value: Mapped[str] = mapped_column(String(200), default="")
    to_value: Mapped[str] = mapped_column(String(200), default="")
    note: Mapped[str] = mapped_column(String(300), default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)

    actor: Mapped[User | None] = relationship()


class StorageLoan(Base):
    __tablename__ = "storage_loans"
    # At most one open loan per asset — enforced at the DB, not just the check.
    __table_args__ = (
        Index(
            "uq_open_loan_per_asset",
            "asset_id",
            unique=True,
            sqlite_where=text("returned_at IS NULL"),
            postgresql_where=text("returned_at IS NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    asset_id: Mapped[int] = mapped_column(ForeignKey("assets.id"), index=True)
    borrower: Mapped[str] = mapped_column(String(200))
    issued_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    due_back: Mapped[date | None] = mapped_column(Date, nullable=True)
    returned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    asset: Mapped[Asset] = relationship()
    issued_by: Mapped[User] = relationship()


class StocktakeSession(Base):
    __tablename__ = "stocktake_sessions"
    # At most one open session per warehouse.
    __table_args__ = (
        Index(
            "uq_open_session_per_warehouse",
            "warehouse_id",
            unique=True,
            sqlite_where=text("closed_at IS NULL"),
            postgresql_where=text("closed_at IS NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    warehouse_id: Mapped[int] = mapped_column(ForeignKey("warehouses.id"))
    quarter: Mapped[str] = mapped_column(String(10))
    started_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    warehouse: Mapped[Warehouse] = relationship()


class StocktakeRecord(Base):
    __tablename__ = "stocktake_records"
    __table_args__ = (UniqueConstraint("session_id", "asset_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    session_id: Mapped[int] = mapped_column(
        ForeignKey("stocktake_sessions.id", ondelete="CASCADE")
    )
    asset_id: Mapped[int] = mapped_column(ForeignKey("assets.id", ondelete="CASCADE"))
    sighted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    method: Mapped[SightMethod] = mapped_column(Enum(SightMethod), default=SightMethod.manual)
    raw_heard: Mapped[str] = mapped_column(String(300), default="")

    asset: Mapped[Asset] = relationship()


class Huddle(Base):
    __tablename__ = "huddles"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    scheduled_for: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[HuddleStatus] = mapped_column(Enum(HuddleStatus), default=HuddleStatus.draft)
    created_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    items: Mapped[list[HuddleItem]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by="(HuddleItem.position, HuddleItem.id)"
    )


class HuddleItem(Base):
    __tablename__ = "huddle_items"

    id: Mapped[int] = mapped_column(primary_key=True)
    huddle_id: Mapped[int] = mapped_column(ForeignKey("huddles.id", ondelete="CASCADE"))
    position: Mapped[int] = mapped_column(Integer, default=0)
    source: Mapped[ItemSource] = mapped_column(Enum(ItemSource), default=ItemSource.adhoc)
    task_id: Mapped[int | None] = mapped_column(
        ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True
    )
    title: Mapped[str] = mapped_column(String(300))
    notes: Mapped[str] = mapped_column(Text, default="")

    task: Mapped[Task | None] = relationship()


class HuddleMinutes(Base):
    __tablename__ = "huddle_minutes"

    id: Mapped[int] = mapped_column(primary_key=True)
    huddle_id: Mapped[int] = mapped_column(ForeignKey("huddles.id", ondelete="CASCADE"))
    raw_transcript: Mapped[str] = mapped_column(Text, default="")
    cleaned_minutes: Mapped[str] = mapped_column(Text, default="")
    model_used: Mapped[str] = mapped_column(String(80), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ActionItem(Base):
    __tablename__ = "action_items"

    id: Mapped[int] = mapped_column(primary_key=True)
    huddle_id: Mapped[int] = mapped_column(ForeignKey("huddles.id", ondelete="CASCADE"))
    text: Mapped[str] = mapped_column(String(500))
    assignee_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    converted_task_id: Mapped[int | None] = mapped_column(
        ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True
    )

    assignee: Mapped[User | None] = relationship(foreign_keys=[assignee_id])


class NotificationKind(str, enum.Enum):
    mention = "mention"
    assigned = "assigned"
    status_change = "status_change"
    approval_due = "approval_due"
    stale_blocked = "stale_blocked"
    request_new = "request_new"
    comment = "comment"
    ticket_digest = "ticket_digest"


class Notification(Base):
    __tablename__ = "notifications"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[NotificationKind] = mapped_column(Enum(NotificationKind))
    text: Mapped[str] = mapped_column(String(500))
    task_id: Mapped[int | None] = mapped_column(
        ForeignKey("tasks.id", ondelete="CASCADE"), nullable=True
    )
    actor_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    actor: Mapped[User | None] = relationship(foreign_keys=[actor_id])


class TaskDependency(Base):
    __tablename__ = "task_dependencies"
    # task_id is blocked by depends_on_id
    __table_args__ = (UniqueConstraint("task_id", "depends_on_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    task_id: Mapped[int] = mapped_column(
        ForeignKey("tasks.id", ondelete="CASCADE"), index=True
    )
    depends_on_id: Mapped[int] = mapped_column(
        ForeignKey("tasks.id", ondelete="CASCADE"), index=True
    )


class IntakeRequest(Base):
    """Login-free IT request: quarantined until an engineer accepts it as a task."""

    __tablename__ = "intake_requests"

    id: Mapped[int] = mapped_column(primary_key=True)
    requester_name: Mapped[str] = mapped_column(String(120))
    requester_email: Mapped[str] = mapped_column(String(255))
    location: Mapped[str] = mapped_column(String(120), default="")
    summary: Mapped[str] = mapped_column(String(300))
    detail: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(20), default="new")  # new|accepted|declined
    converted_task_id: Mapped[int | None] = mapped_column(
        ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class WarehouseKey(Base):
    """A physical key in the registry. It need not belong to a warehouse."""

    __tablename__ = "warehouse_keys"

    id: Mapped[int] = mapped_column(primary_key=True)
    registry_no: Mapped[int | None] = mapped_column(Integer, unique=True, nullable=True)
    site: Mapped[str] = mapped_column(String(40), default="")  # Site.name, or empty
    warehouse_id: Mapped[int | None] = mapped_column(
        ForeignKey("warehouses.id", ondelete="CASCADE"), index=True, nullable=True
    )
    label: Mapped[str] = mapped_column(String(160))
    code: Mapped[str] = mapped_column(String(80), default="")
    copies: Mapped[int] = mapped_column(Integer, default=1)
    notes: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    warehouse: Mapped[Warehouse | None] = relationship()


class KeyIssue(Base):
    """A key handed to a holder; open until returned."""

    __tablename__ = "key_issues"

    id: Mapped[int] = mapped_column(primary_key=True)
    key_id: Mapped[int] = mapped_column(ForeignKey("warehouse_keys.id", ondelete="CASCADE"), index=True)
    holder: Mapped[str] = mapped_column(String(200))
    issued_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    due_back: Mapped[date | None] = mapped_column(Date, nullable=True)
    returned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    key: Mapped[WarehouseKey] = relationship()
    issued_by: Mapped[User] = relationship()


SERVICENOW = "servicenow"  # the system of every upload that names none


class TicketBatch(Base):
    """One uploaded export (incident or interaction), classified on upload. A ticket is known by its
    batch's system and its own number: two systems may both have a ticket 1."""

    __tablename__ = "ticket_batches"

    id: Mapped[int] = mapped_column(primary_key=True)
    filename: Mapped[str] = mapped_column(String(255))
    dataset: Mapped[str] = mapped_column(String(20), default="incident")
    # a key of app.ticket_presets.PRESETS, or "sample"
    system: Mapped[str] = mapped_column(String(40), default=SERVICENOW, server_default=SERVICENOW)
    uploaded_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    row_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    uploaded_by: Mapped[User] = relationship()


class TicketRow(Base):
    __tablename__ = "ticket_rows"

    id: Mapped[int] = mapped_column(primary_key=True)
    batch_id: Mapped[int] = mapped_column(
        ForeignKey("ticket_batches.id", ondelete="CASCADE"), index=True
    )
    number: Mapped[str] = mapped_column(String(40), default="", index=True)
    # opened/resolved_at/closed_at hold naive local wall-clock times as exported
    opened: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    priority: Mapped[str] = mapped_column(String(40), default="")
    caller: Mapped[str] = mapped_column(String(200), default="")
    department: Mapped[str] = mapped_column(String(120), default="")
    incident_type: Mapped[str] = mapped_column(String(80), default="")
    category: Mapped[str] = mapped_column(String(120), default="")
    subcategory: Mapped[str] = mapped_column(String(120), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    state: Mapped[str] = mapped_column(String(40), default="")
    assignment_group: Mapped[str] = mapped_column(String(120), default="")
    team: Mapped[str] = mapped_column(String(60), default="")  # norm_group(assignment_group)
    assigned_to: Mapped[str] = mapped_column(String(200), default="")
    location: Mapped[str] = mapped_column(String(80), default="")
    # how it was fixed (ServiceNow Resolution notes / code); the chatbot learns from these
    resolution_notes: Mapped[str] = mapped_column(Text, default="")
    close_code: Mapped[str] = mapped_column(String(80), default="")
    # classification output
    kind: Mapped[str] = mapped_column(String(10), default="")  # Issue|Enquiry
    topic: Mapped[str] = mapped_column(String(160), default="", index=True)
    application: Mapped[str] = mapped_column(String(160), default="")
    # rule|ai|manual — reclassify and seed-sync only touch "rule" rows
    label_source: Mapped[str] = mapped_column(String(12), default="rule")

    @validates("caller", "assigned_to")
    def _no_names(self, _key: str, value: str | None) -> str:
        """Whatever writes a ticket, a person is stored as a UIN (app.ticket_people)."""
        return person_id(value)


class TicketPerson(Base):
    """The UINs seen in ticket data, so a full name typed in a later ticket's text is recognised
    without keeping any name. A UIN cannot be turned back into a name."""

    __tablename__ = "ticket_people"

    uin: Mapped[str] = mapped_column(String(20), primary_key=True)


class TicketRule(Base):
    """Editable classification rule: regex on Description -> label."""

    __tablename__ = "ticket_rules"

    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(10))  # topic|app
    pattern: Mapped[str] = mapped_column(String(400))
    label: Mapped[str] = mapped_column(String(160))
    priority: Mapped[int] = mapped_column(Integer, default=100)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)


class TicketGapAck(Base):
    """A coverage gap a manager acknowledged as expected (e.g. before a rollout)."""

    __tablename__ = "ticket_gap_acks"

    id: Mapped[int] = mapped_column(primary_key=True)
    dataset: Mapped[str] = mapped_column(String(20))
    date_from: Mapped[date] = mapped_column(Date)
    date_to: Mapped[date] = mapped_column(Date)
    reason: Mapped[str] = mapped_column(String(200), default="")
    created_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    created_by: Mapped[User | None] = relationship()


class SurveyResult(Base):
    """One answer to a ServiceNow satisfaction survey question (asmt_metric_result), for the
    CSAT trend; a re-sent answer replaces the earlier copy (same instance and question)."""

    __tablename__ = "survey_results"
    __table_args__ = (UniqueConstraint("instance", "question", name="uq_survey_answer"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    instance: Mapped[str] = mapped_column(String(40))  # AINST0012345
    question: Mapped[str] = mapped_column(String(300), default="")
    survey: Mapped[str] = mapped_column(String(160), default="")
    ticket: Mapped[str] = mapped_column(String(40), default="", index=True)  # INC/IMS number
    taken_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    value: Mapped[float] = mapped_column(Float)
    low: Mapped[float | None] = mapped_column(Float, nullable=True)  # the question's scale
    high: Mapped[float | None] = mapped_column(Float, nullable=True)


class TicketBackfill(Base):
    """A month the Send to SVCLand bookmark has re-exported in full, so it is not asked again."""

    __tablename__ = "ticket_backfills"

    dataset: Mapped[str] = mapped_column(String(20), primary_key=True)  # incident|interaction|survey
    month: Mapped[str] = mapped_column(String(7), primary_key=True)  # YYYY-MM
    rows: Mapped[int] = mapped_column(Integer, default=0)
    done_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ImportMapping(Base):
    """The last match confirmed for a system's files with these headers (app.ticket_import): proposed
    again for the next one, never applied unseen."""

    __tablename__ = "import_mappings"

    system: Mapped[str] = mapped_column(String(40), primary_key=True)
    header_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    mapping: Mapped[str] = mapped_column(Text)  # JSON: field -> header
    date_order: Mapped[str] = mapped_column(String(3))  # dmy|mdy|iso
    dataset: Mapped[str] = mapped_column(String(20))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class TicketExclusion(Base):
    """A topic that is not IT demand (moving desks, say): 'Hide alerts' leaves it out
    of every figure, as it does monitoring alerts (app.ticket_taxonomy.EXCLUDED_TOPICS)."""

    __tablename__ = "ticket_exclusions"

    topic: Mapped[str] = mapped_column(String(160), primary_key=True)
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class KbArticle(Base):
    """A ServiceNow knowledge article the chatbot answers from (app.kb), as text; replaced
    wholesale by each import of the knowledge-base export."""

    __tablename__ = "kb_articles"

    number: Mapped[str] = mapped_column(String(40), primary_key=True)  # KB0000001
    title: Mapped[str] = mapped_column(String(300), default="")
    knowledge_base: Mapped[str] = mapped_column(String(60), default="")  # its name in the pack's KNOWLEDGE_BASES
    body: Mapped[str] = mapped_column(Text, default="")  # plain text, steps on their own lines
    has_images: Mapped[bool] = mapped_column(Boolean, default=False)  # screenshots stay in ServiceNow
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    valid_to: Mapped[date | None] = mapped_column(Date, nullable=True)
    # only for those who may see ticket details; what the person importing said, where the pack lists no
    # KNOWLEDGE_BASES
    staff_only: Mapped[bool] = mapped_column(Boolean, default=False)


class ChatQuestion(Base):
    """A question to the IT help chatbot, for its insights: whether any source matched, what the
    answer cited, and the asker's rating. Insights show questions without names."""

    __tablename__ = "chat_questions"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    question: Mapped[str] = mapped_column(String(1000), default="")
    matched: Mapped[bool] = mapped_column(Boolean, default=False)  # any article or ticket found
    cited: Mapped[str] = mapped_column(String(400), default="")  # "KB0000001,INC0012345"
    rating: Mapped[int] = mapped_column(Integer, default=0)  # 1 helpful, -1 not helpful, 0 not rated
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)


class AppSetting(Base):
    """A Admin-editable app setting (app.app_settings): JSON-encoded value, falling back to
    app.config.Settings (or a computed default) until a row exists for the key."""

    __tablename__ = "app_settings"

    key: Mapped[str] = mapped_column(String(60), primary_key=True)
    value: Mapped[str] = mapped_column(Text)


class OrgLogo(Base):
    """The organisation's uploaded logo: one row (id 1), its type read from its first bytes."""

    __tablename__ = "org_logo"

    id: Mapped[int] = mapped_column(primary_key=True)
    mime: Mapped[str] = mapped_column(String(20))
    data: Mapped[bytes] = mapped_column(LargeBinary)


class AppMeta(Base):
    """Tiny key/value store for app-level markers (e.g. ticket_classifier_version)."""

    __tablename__ = "app_meta"

    key: Mapped[str] = mapped_column(String(60), primary_key=True)
    value: Mapped[str] = mapped_column(String(200), default="")


class SampleRow(Base):
    """A row that the sample data added (app.sample_data), so that exactly those can be removed."""

    __tablename__ = "sample_rows"

    table: Mapped[str] = mapped_column("table_name", String(40), primary_key=True)
    key: Mapped[str] = mapped_column("row_key", String(40), primary_key=True)
    # what a later row with the same key would not share (app.sample_data.MARKS); may be empty
    mark: Mapped[str] = mapped_column(String(40), default="")


class LeaveType(str, enum.Enum):
    annual = "annual"
    medical = "medical"
    planned = "planned"


class DayPart(str, enum.Enum):
    full = "full"
    am = "am"
    pm = "pm"


class LeaveEntry(Base):
    """Voluntarily self-reported leave; visible to the whole team, no approval."""

    __tablename__ = "leave_entries"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    leave_type: Mapped[LeaveType] = mapped_column(Enum(LeaveType))
    start_date: Mapped[date] = mapped_column(Date, index=True)
    end_date: Mapped[date] = mapped_column(Date, index=True)
    day_part: Mapped[DayPart] = mapped_column(Enum(DayPart), default=DayPart.full)
    note: Mapped[str] = mapped_column(String(300), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    user: Mapped[User] = relationship()


class UploadKey(Base):
    """A key for unattended uploads of ServiceNow exports. Only the
    SHA-256 of its token is stored; app.upload_keys decides whether the token still works."""

    __tablename__ = "upload_keys"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(60))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    # SET NULL keeps a deleted creator deletable; a key stops working once its creator is gone
    created_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    # when the key last delivered an upload (best effort, see app.upload_keys.record_use)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    created_by: Mapped[User | None] = relationship()
