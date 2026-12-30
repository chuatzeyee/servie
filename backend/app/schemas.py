import re
from datetime import date, datetime, timezone
from typing import Annotated, Any
from urllib.parse import urlsplit
from zoneinfo import available_timezones

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    EmailStr,
    Field,
    PlainSerializer,
    StringConstraints,
    computed_field,
    field_validator,
)
from pydantic_core import PydanticCustomError

from app.models import (
    AssetType,
    DayPart,
    HuddleStatus,
    ItemSource,
    LeaveType,
    MovementKind,
    NetworkColour,
    Priority,
    Recurrence,
    Role,
    SightMethod,
    Stage,
    TaskStatus,
    UserStatus,
)
from app.ticket_taxonomy import family as topic_family


def _as_utc_iso(dt: datetime) -> str:
    # SQLite drops tzinfo; treat naive stored timestamps as the UTC they are.
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat()


UtcDateTime = Annotated[datetime, PlainSerializer(_as_utc_iso, return_type=str)]


def _wall_clock(dt: datetime) -> datetime:
    # Ticket timestamps are naive local wall-clock values as exported.
    # PostgreSQL timestamptz returns them tagged with the session zone, so the
    # wall clock is the value itself: drop the zone, never shift the hour.
    return dt.replace(tzinfo=None)


def _as_local_iso(dt: datetime) -> str:
    return _wall_clock(dt).isoformat(timespec="seconds")


LocalDateTime = Annotated[datetime, PlainSerializer(_as_local_iso, return_type=str)]


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------- auth / users ----------


# 72-byte cap matches bcrypt's real limit — longer inputs are silently
# truncated by the algorithm, so we reject them honestly instead. It takes no NUL.
NewPassword = Annotated[str, Field(min_length=10, max_length=72, pattern=r"^[^\x00]*$")]


class RegisterIn(BaseModel):
    email: EmailStr
    password: NewPassword
    full_name: str = Field(min_length=1, max_length=120)
    title: str = Field(default="", max_length=120)


class LoginIn(BaseModel):
    email: EmailStr
    # above any password that can be set; passlib raises on one of more than 4096 bytes
    password: str = Field(max_length=1024)


class PositionOut(BaseModel):
    kind: str  # "leader" | "lead" | "member"
    team_id: int
    team: str
    role_id: int | None = None
    role: str | None = None


class AccessGrantOut(BaseModel):
    level: str
    scope: str | None = None


class UserOut(ORMModel):
    id: int
    email: str
    full_name: str
    role: Role
    title: str
    status: UserStatus
    job_title_id: int | None = None
    # The job title's name: what the app shows for a person (the legacy `role` is not shown).
    job_title: str | None = None
    profile_id: int | None = None
    positions: list[PositionOut] = []
    # Not an ORM attribute: patched in post-hoc (see routes/users.py, routes/auth.py),
    # same pattern as `positions`.
    access: dict[str, AccessGrantOut] | None = None
    # Also patched in post-hoc: whether this user has any per-module override
    # (the People tab's "tweaked" badge). Admins only: GET /api/users omits it,
    # and profile_id, for everyone else.
    has_overrides: bool = False

    @field_validator("job_title", mode="before")
    @classmethod
    def _job_title_name(cls, value: object) -> object:
        # Read from the ORM, `job_title` is the JobTitle row: keep just its name.
        return getattr(value, "name", value)


class ApproveIn(BaseModel):
    profile_id: int | None = None


class ChangePasswordIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=72)
    new_password: NewPassword


class UserPatch(BaseModel):
    full_name: str | None = Field(default=None, min_length=1, max_length=120)
    title: str | None = Field(default=None, max_length=120)
    job_title_id: int | None = None


# ---------- tasks ----------


class ChecklistItemIn(BaseModel):
    text: str = Field(min_length=1, max_length=500)
    done: bool = False


class ChecklistItemOut(ORMModel):
    id: int
    text: str
    done: bool
    position: int


class MilestoneIn(BaseModel):
    label: str = Field(min_length=1, max_length=200)
    due_date: date | None = None
    done: bool = False


class MilestoneOut(ORMModel):
    id: int
    label: str
    due_date: date | None
    done: bool


class CommentIn(BaseModel):
    body: str = Field(min_length=1, max_length=10_000)


class CommentOut(ORMModel):
    id: int
    author: UserOut
    body: str
    created_at: UtcDateTime


class TaskIn(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    description: str = Field(default="", max_length=20_000)
    category: str | None = Field(default=None, max_length=40)  # None: routes/tasks.py picks one
    status: TaskStatus = TaskStatus.backlog
    priority: Priority = Priority.normal
    start_date: date | None = None
    end_date: date | None = None
    approval_needed: str = Field(default="", max_length=300)
    approval_due: date | None = None
    blocked_on: str = Field(default="", max_length=500)
    support_needed: str = Field(default="", max_length=5_000)
    accesses_needed: str = Field(default="", max_length=5_000)
    external_stakeholders: str = Field(default="", max_length=500)
    raise_at_huddle: bool = False
    recurring: Recurrence = Recurrence.none
    collaborator_ids: list[int] = Field(default=[], max_length=100)
    tags: list[str] = Field(default=[], max_length=50)
    checklist: list[ChecklistItemIn] = Field(default=[], max_length=200)
    milestones: list[MilestoneIn] = Field(default=[], max_length=100)


class TaskPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=300)
    description: str | None = None
    category: str | None = Field(default=None, max_length=40)
    status: TaskStatus | None = None
    priority: Priority | None = None
    start_date: date | None = None
    end_date: date | None = None
    approval_needed: str | None = None
    approval_due: date | None = None
    blocked_on: str | None = None
    support_needed: str | None = None
    accesses_needed: str | None = None
    external_stakeholders: str | None = None
    raise_at_huddle: bool | None = None
    recurring: Recurrence | None = None
    collaborator_ids: list[int] | None = None
    tags: list[str] | None = None


class TaskOut(ORMModel):
    id: int
    title: str
    description: str
    category: str
    status: TaskStatus
    priority: Priority
    start_date: date | None
    end_date: date | None
    owner: UserOut
    approval_needed: str
    approval_due: date | None
    blocked_on: str
    support_needed: str
    accesses_needed: str
    external_stakeholders: str
    raise_at_huddle: bool
    recurring: Recurrence
    created_at: UtcDateTime
    updated_at: UtcDateTime
    collaborators: list[UserOut] = []
    tags: list[str] = []
    checklist: list[ChecklistItemOut] = []
    milestones: list[MilestoneOut] = []
    comments: list[CommentOut] = []

    @field_validator("tags", mode="before")
    @classmethod
    def _tags_from_orm(cls, v):
        if v and not isinstance(v[0], str):
            return sorted(t.tag for t in v)
        return v

    @field_validator("collaborators", mode="before")
    @classmethod
    def _collaborators_from_orm(cls, v):
        if v and hasattr(v[0], "user"):
            return [c.user for c in v]
        return v


class StatusIn(BaseModel):
    status: TaskStatus


class TaskBrief(ORMModel):
    """Lightweight task shape for dashboards/huddle slides — no child collections,
    so serialization never triggers per-task lazy loads."""

    id: int
    title: str
    description: str
    category: str
    status: TaskStatus
    priority: Priority
    start_date: date | None
    end_date: date | None
    owner: UserOut
    approval_needed: str
    approval_due: date | None
    blocked_on: str
    support_needed: str
    raise_at_huddle: bool


# ---------- inventory ----------


class WarehouseIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    building: str = Field(min_length=1, max_length=40)
    room: str = Field(default="", max_length=60)
    note: str = Field(default="", max_length=300)


class WarehousePatch(BaseModel):
    """`None` here only means "not given": routes/inventory.py refuses it."""

    name: str | None = Field(default=None, min_length=1, max_length=120)
    building: str | None = Field(default=None, min_length=1, max_length=40)
    room: str | None = Field(default=None, max_length=60)
    note: str | None = Field(default=None, max_length=300)


class WarehouseOut(ORMModel):
    id: int
    name: str
    building: str
    room: str
    note: str


class TemplateIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    network: str = Field(max_length=20)
    asset_type: AssetType
    model: str = Field(default="", max_length=200)
    os: str = Field(default="", max_length=100)
    notes: str = ""
    is_project_template: bool = False
    project_name: str = Field(default="", max_length=120)


class TemplateOut(ORMModel):
    id: int
    name: str
    network: str
    asset_type: AssetType
    model: str
    os: str
    notes: str
    is_project_template: bool
    project_name: str


class AssetIn(BaseModel):
    inventory_number: str = Field(min_length=1, max_length=80)
    serial_number: str = Field(default="", max_length=120)
    asset_type: AssetType = AssetType.other
    model: str = Field(default="", max_length=200)
    os: str = Field(default="", max_length=100)
    network: str = Field(max_length=20)
    warehouse_id: int
    template_id: int | None = None
    assigned_to: str = Field(default="", max_length=200)
    is_storage_device: bool = False
    barcode: str = Field(default="", max_length=120)
    rfid_tag: str = Field(default="", max_length=120)
    notes: str = ""


class AssetPatch(BaseModel):
    inventory_number: str | None = Field(default=None, min_length=1, max_length=80)
    serial_number: str | None = None
    asset_type: AssetType | None = None
    model: str | None = None
    os: str | None = None
    network: str | None = Field(default=None, max_length=20)
    warehouse_id: int | None = None
    assigned_to: str | None = None
    is_storage_device: bool | None = None
    barcode: str | None = Field(default=None, max_length=120)
    rfid_tag: str | None = Field(default=None, max_length=120)
    notes: str | None = None


class AssetOut(ORMModel):
    id: int
    inventory_number: str
    serial_number: str
    asset_type: AssetType
    model: str
    os: str
    network: str
    stage: Stage
    warehouse: WarehouseOut
    template_id: int | None
    assigned_to: str
    is_storage_device: bool
    barcode: str
    rfid_tag: str
    notes: str
    updated_at: UtcDateTime


class MovementOut(ORMModel):
    id: int
    kind: MovementKind
    actor: UserOut | None
    from_value: str
    to_value: str
    note: str
    at: UtcDateTime


class ActivityFeedItem(BaseModel):
    id: int
    actor: UserOut | None
    action: str
    entity_type: str
    entity_id: int | None
    entity_label: str
    detail: dict
    at: str


class StageIn(BaseModel):
    stage: Stage
    override: bool = False


class BatchFromTemplateIn(BaseModel):
    warehouse_id: int
    inventory_numbers: list[str] = Field(min_length=1, max_length=500)


class LoanIn(BaseModel):
    asset_id: int
    borrower: str = Field(min_length=1, max_length=200)
    due_back: date | None = None


class LoanOut(ORMModel):
    id: int
    asset: AssetOut
    borrower: str
    issued_by: UserOut
    issued_at: UtcDateTime
    due_back: date | None
    returned_at: UtcDateTime | None


# ---------- stocktake ----------


class SessionIn(BaseModel):
    warehouse_id: int
    quarter: str = Field(pattern=r"^\d{4}-Q[1-4]$")


class SessionOut(ORMModel):
    id: int
    warehouse: WarehouseOut
    quarter: str
    started_at: UtcDateTime
    closed_at: UtcDateTime | None


class SightIn(BaseModel):
    heard: str = Field(min_length=1, max_length=300)
    method: SightMethod = SightMethod.manual


class SightOut(BaseModel):
    matched: bool
    asset: AssetOut | None = None
    already_sighted: bool = False
    candidates: list[AssetOut] = []


class VarianceOut(BaseModel):
    sighted: list[AssetOut]
    missing: list[AssetOut]
    total_expected: int
    total_sighted: int


# ---------- huddles ----------


class HuddleIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    scheduled_for: date | None = None


class HuddleItemIn(BaseModel):
    task_id: int | None = None
    title: str = Field(default="", max_length=300)
    notes: str = ""
    source: ItemSource = ItemSource.adhoc


class HuddleItemOut(ORMModel):
    id: int
    position: int
    source: ItemSource
    task_id: int | None
    title: str
    notes: str
    task: TaskBrief | None = None


class HuddleOut(ORMModel):
    id: int
    title: str
    scheduled_for: date | None
    status: HuddleStatus
    created_by_id: int
    items: list[HuddleItemOut] = []


class MinutesIn(BaseModel):
    raw_transcript: str = Field(min_length=1, max_length=200_000)


class MinutesOut(ORMModel):
    id: int
    huddle_id: int
    raw_transcript: str
    cleaned_minutes: str
    model_used: str
    created_at: UtcDateTime


class ActionItemIn(BaseModel):
    text: str = Field(min_length=1, max_length=500)
    assignee_id: int | None = None


class ActionItemOut(ORMModel):
    id: int
    huddle_id: int
    text: str
    assignee: UserOut | None
    converted_task_id: int | None


class ReorderIn(BaseModel):
    item_ids: list[int]


# ---------- notifications ----------


class NotificationOut(ORMModel):
    id: int
    kind: str
    text: str
    task_id: int | None
    actor: UserOut | None
    read_at: UtcDateTime | None
    created_at: UtcDateTime


# ---------- workload ----------


class WorkloadCell(BaseModel):
    user: UserOut
    open_count: int
    due_week: int
    overdue: int
    blocked: int
    urgent: int
    tasks: list[TaskBrief]


# ---------- dependencies ----------


class DependencyIn(BaseModel):
    depends_on_id: int


class DependencyOut(BaseModel):
    id: int
    depends_on: TaskBrief


class DependentOut(BaseModel):
    id: int
    task: TaskBrief


# ---------- intake ----------


class IntakeIn(BaseModel):
    requester_name: str = Field(min_length=1, max_length=120)
    requester_email: EmailStr
    location: str = Field(default="", max_length=120)
    summary: str = Field(min_length=1, max_length=300)
    detail: str = Field(default="", max_length=5_000)


class IntakeOut(ORMModel):
    id: int
    requester_name: str
    requester_email: str
    location: str
    summary: str
    detail: str
    status: str
    converted_task_id: int | None
    created_at: UtcDateTime


# ---------- activity ----------


class ActivityOut(BaseModel):
    id: int
    action: str
    actor: UserOut | None
    detail: str
    at: UtcDateTime


# ---------- keys ----------


class KeyIn(BaseModel):
    warehouse_id: int | None = None
    registry_no: int | None = Field(default=None, ge=1, le=9999)
    site: str = Field(default="", max_length=40)
    label: str = Field(min_length=1, max_length=160)
    code: str = Field(default="", max_length=80)
    copies: int = Field(default=1, ge=1, le=99)
    notes: str = Field(default="", max_length=2_000)


class KeyIssueOut(ORMModel):
    id: int
    holder: str
    issued_by: UserOut
    issued_at: UtcDateTime
    due_back: date | None
    returned_at: UtcDateTime | None


class KeyOut(ORMModel):
    id: int
    registry_no: int | None
    site: str
    warehouse: WarehouseOut | None
    label: str
    code: str
    copies: int
    notes: str
    open_issues: list[KeyIssueOut] = []


class KeyIssueIn(BaseModel):
    holder: str = Field(min_length=1, max_length=200)
    due_back: date | None = None


class TicketRowOut(ORMModel):
    id: int
    number: str
    dataset: str = ""  # TicketRow has no dataset column: routes fill it from the batch
    opened: LocalDateTime | None
    resolved_at: LocalDateTime | None
    closed_at: LocalDateTime | None
    caller: str
    department: str
    incident_type: str
    category: str
    subcategory: str
    description: str
    state: str
    priority: str
    assignment_group: str
    team: str
    assigned_to: str
    location: str
    kind: str
    topic: str
    application: str
    label_source: str

    @computed_field
    @property
    def family(self) -> str:
        return topic_family(self.topic)

    @computed_field
    @property
    def resolution_hours(self) -> float | None:
        """Opened → resolved (else closed), 1 decimal; None when missing or negative."""
        done = self.resolved_at or self.closed_at
        if self.opened is None or done is None:
            return None
        hours = (_wall_clock(done) - _wall_clock(self.opened)).total_seconds() / 3600
        return round(hours, 1) if hours >= 0 else None


class TicketRuleIn(BaseModel):
    kind: str = Field(pattern="^(topic|app)$")
    pattern: str = Field(min_length=1, max_length=400)
    label: str = Field(min_length=1, max_length=160)
    priority: int = Field(ge=0, le=10000, default=100)
    enabled: bool = True

    @field_validator("pattern")
    @classmethod
    def valid_regex(cls, v: str) -> str:
        import re as _re

        import regex

        try:
            _re.compile(v, _re.I)
            regex.compile(v, regex.I | regex.V0)  # what runs it (app.tickets.WrittenPattern)
        except (_re.error, regex.error) as exc:
            raise ValueError(f"This pattern can't be used: {exc}") from exc
        return v


class TicketRuleOut(ORMModel):
    id: int
    kind: str
    pattern: str
    label: str
    priority: int
    enabled: bool
    shipped: bool = False  # matches a shipped default by (kind, pattern): disable-only


class LeaveIn(BaseModel):
    leave_type: LeaveType
    start_date: date
    end_date: date
    day_part: DayPart = DayPart.full
    note: str = Field(default="", max_length=300)

    @field_validator("end_date")
    @classmethod
    def end_not_before_start(cls, v: date, info):
        start = info.data.get("start_date")
        if start and v < start:
            raise ValueError("end_date cannot be before start_date")
        return v

    @field_validator("day_part")
    @classmethod
    def half_day_single_day_only(cls, v: DayPart, info):
        start, end = info.data.get("start_date"), info.data.get("end_date")
        if v != DayPart.full and start and end and start != end:
            raise ValueError("Half-day (AM/PM) applies to a single day only")
        return v


class LeaveOut(ORMModel):
    id: int
    user: UserOut
    leave_type: LeaveType
    start_date: date
    end_date: date
    day_part: DayPart
    note: str
    days: float = 0
    created_at: UtcDateTime


# ---------- org (titles, teams, roles) ----------


class JobTitleIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)


class JobTitlePatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    sort: int | None = None


class JobTitleOut(ORMModel):
    id: int
    name: str
    sort: int


class OrgOrderIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=500)


class TeamIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)


class TeamPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    leader_id: int | None = None


class OrgRoleIn(BaseModel):
    team_id: int
    name: str = Field(min_length=1, max_length=80)
    lead_id: int | None = None


class OrgRolePatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    team_id: int | None = None
    lead_id: int | None = None


class RoleMembersIn(BaseModel):
    user_ids: list[int] = Field(default=[], max_length=500)


# ---------- access ----------


class GrantIn(BaseModel):
    level: str
    scope: str | None = None


class ProfileIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    copy_from: int | None = None


class ProfilePatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    grants: dict[str, GrantIn] | None = None


class ProfileAssignIn(BaseModel):
    profile_id: int


class OverrideFieldIn(BaseModel):
    level: str | None = None
    scope: str | None = None


class OverridesIn(BaseModel):
    overrides: dict[str, OverrideFieldIn] = {}


class ViewAsEndIn(BaseModel):
    target_id: int


# ---------- settings ----------


_DOMAIN = re.compile(
    r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{0,58}[a-z0-9])"
)
_WEB_ADDRESS = re.compile(r"https?://[A-Za-z0-9.-]+(?::\d{1,5})?(?:/[\w./~-]*)?", re.ASCII)


def _line(value: str) -> str:
    """One line of text: these values go into e-mail subjects and AI prompts."""
    if not value.isprintable():
        raise PydanticCustomError("one_line", "Use one line of text")
    return value


def _domains(values: list[str]) -> list[str]:
    tidy = [v.strip().lower().removeprefix("@") for v in values]
    for domain in tidy:
        if not _DOMAIN.fullmatch(domain):
            raise PydanticCustomError(
                "email_domain", "Enter email domains such as example.com, separated by commas"
            )
    return list(dict.fromkeys(tidy))


def _known_zone(value: str) -> str:
    if value not in available_timezones():
        raise PydanticCustomError("timezone", "Unknown time zone")
    return value


def _port_exists(address: str) -> bool:
    try:
        return urlsplit(address).port != 0
    except ValueError:  # above 65535
        return False


def _web_address(value: str) -> str:
    if value and not (_WEB_ADDRESS.fullmatch(value) and _port_exists(value)):
        raise PydanticCustomError(
            "web_address", "Enter an address such as https://helpdesk.example.com"
        )
    return value.rstrip("/")


def _text(most: int, least: int = 0) -> Any:
    limits = StringConstraints(strip_whitespace=True, min_length=least, max_length=most)
    return Annotated[str, limits, AfterValidator(_line)]


class DatasetLabels(BaseModel):
    model_config = {"extra": "forbid"}

    interaction: _text(60, 1)
    incident: _text(60, 1)


class SettingsPatch(BaseModel):
    """A partial object of app.app_settings.SETTINGS_KEYS; any other key is 422
    (extra="forbid"). `None` here only means "not given" -- routes/settings.py checks
    `model_dump(exclude_unset=True)`, since none of these settings may be null."""

    model_config = {"extra": "forbid"}

    org_name: _text(120, 1) | None = None
    short_name: _text(40, 1) | None = None
    division: _text(80) | None = None
    timezone: Annotated[str, AfterValidator(_known_zone)] | None = None
    fy_start_month: int | None = Field(default=None, ge=1, le=12)
    banner: _text(80) | None = None
    email_domains: Annotated[list[str], Field(max_length=50), AfterValidator(_domains)] | None = None
    ticket_system_url: Annotated[_text(200), AfterValidator(_web_address)] | None = None
    ticket_system_name: _text(60) | None = None
    dataset_labels: DatasetLabels | None = None
    storage_label: _text(60, 1) | None = None
    weekly_recipient: _text(80) | None = None
    weekly_label: _text(80, 1) | None = None
    approval_required: bool | None = None
    session_hours: int | None = Field(default=None, ge=1, le=168)
    default_profile_id: int | None = None
    modules_off: list[str] | None = None


class SetupIn(BaseModel):
    """The first administrator and their organisation (routes/setup.py)."""

    model_config = {"extra": "forbid"}

    code: str = Field(max_length=40)
    full_name: _text(120, 1)
    email: EmailStr
    password: NewPassword
    org_name: _text(120, 1)
    short_name: _text(40, 1)
    timezone: Annotated[str, AfterValidator(_known_zone)]


# ---------- lists edited in Admin ----------


def _one_space(value: Any) -> Any:
    return " ".join(value.split()) if isinstance(value, str) else value


# Runs of white space become one space, so that two names never differ only in what cannot be seen.
ListName = Annotated[_text(60, 1), BeforeValidator(_one_space)]
MAX_PLACE = 1000


class NetworkIn(BaseModel):
    model_config = {"extra": "forbid"}

    name: ListName
    colour: NetworkColour
    classification: _text(40) = ""


class NetworkPatch(BaseModel):
    """`None` here only means "not given": routes/reference.py refuses it."""

    model_config = {"extra": "forbid"}

    name: ListName | None = None
    colour: NetworkColour | None = None
    classification: _text(40) | None = None
    sort: int | None = Field(default=None, ge=0, le=MAX_PLACE)  # the place in the list, from 0


class NetworkOut(ORMModel):
    key: str
    name: str
    colour: str
    classification: str
    sort: int


SiteName = Annotated[_text(40, 1), BeforeValidator(_one_space)]


class SiteIn(BaseModel):
    model_config = {"extra": "forbid"}

    name: SiteName


class SitePatch(BaseModel):
    """`None` here only means "not given": routes/reference.py refuses it."""

    model_config = {"extra": "forbid"}

    name: SiteName | None = None
    sort: int | None = Field(default=None, ge=0, le=MAX_PLACE)  # the place in the list, from 0


class SiteOut(ORMModel):
    key: str
    name: str
    sort: int


class CategoryIn(BaseModel):
    model_config = {"extra": "forbid"}

    name: ListName


class CategoryPatch(SitePatch):
    name: ListName | None = None


class CategoryOut(SiteOut):
    pass
