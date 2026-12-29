"""The rows of the sample data (app.sample_data): invented people at example.com and a few of
everything that the modules switched on show, on dates counted from today."""
from __future__ import annotations

import random
import secrets
from datetime import datetime, time, timedelta
from typing import Any, TypeVar

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import clock
from app.access import DEFAULT_JOINER
from app.models import (
    AccessProfile,
    ActionItem,
    Asset,
    AssetMovement,
    AssetTemplate,
    AssetType,
    ChatQuestion,
    Huddle,
    HuddleItem,
    HuddleMinutes,
    HuddleStatus,
    IntakeRequest,
    ItemSource,
    KeyIssue,
    LeaveEntry,
    LeaveType,
    MovementKind,
    Network,
    Priority,
    StorageLoan,
    Site,
    Stage,
    StocktakeRecord,
    StocktakeSession,
    SurveyResult,
    Task,
    TaskCategory,
    TaskChecklistItem,
    TaskCollaborator,
    TaskComment,
    TaskDependency,
    TaskMilestone,
    TaskStatus,
    TaskTag,
    TicketBatch,
    TicketRow,
    User,
    UserStatus,
    Warehouse,
    WarehouseKey,
    utcnow,
)
from app.security import hash_password
from app.ticket_store import classify_rows

Row = TypeVar("Row")

PEOPLE = (
    ("Robin Sample", "Team Lead"), ("Alex Sample", "Engineer"), ("Kim Sample", "Engineer"), ("Sam Sample", "Technician"),
)
STAGES = (Stage.ready, Stage.deployed, Stage.imaging, Stage.new, Stage.repair, Stage.deployed)
TICKET_DAYS = 364
# description, category, how it was solved, how often
TICKETS = (
    ("Password expired, cannot sign in", "Account", "Reset the password and tested the sign-in.", 6),
    ("Authenticator app moved to a new phone", "Account", "Registered the new phone for MFA.", 5),
    ("Laptop battery drains within an hour", "Hardware", "Replaced the battery.", 3),
    ("Printer on level 2 shows a toner error", "Printer", "Replaced the toner.", 3),
    ("Cannot connect to the VPN from home", "Network", "Updated the VPN client.", 4),
    ("Wi-Fi drops in the meeting rooms", "Network", "Moved the access point.", 3),
    ("Outlook does not show the shared calendar", "Email", "Added the calendar again.", 3),
    ("Please install Tableau", "Software", "Installed from the software centre.", 3),
    ("New joiner needs a laptop and accounts", "Request", "Prepared the laptop and accounts.", 2),
    ("Access to the finance shared folder", "Access", "Added to the folder's group.", 2),
    ("Projector in the large room has no picture", "Meeting room", "Replaced the cable.", 1),
)
ALERT = ("Monitoring alert: disk threshold exceeded", "Monitoring", "Cleared old logs.")
DEPARTMENTS = ("Finance", "Design", "Research", "Operations")
GROUPS = ("Service Desk", "Field Support", "Infrastructure")
QUESTION = "How satisfied are you with the help you received?"


class _Builder:
    def __init__(self, db: Session, on: frozenset[str]):
        self.db = db
        self.on = on
        self.today = clock.today()
        self.now = utcnow()
        self.rows: list[Any] = []  # to be written down by app.sample_data; the rest go with these

    def put(self, row: Row) -> Row:
        self.db.add(row)
        self.db.flush()  # for its key
        self.rows.append(row)
        return row

    def day(self, offset: int):
        return self.today + timedelta(days=offset)

    def ago(self, days: float) -> datetime:
        return self.now - timedelta(days=days)


def build(db: Session, on: frozenset[str]) -> list[Any]:
    """Add the rows for the modules in `on`; the caller commits. Returns those to write down."""
    b = _Builder(db, on)
    people = _people(b)
    tasks = _tasks(b, people) if on & {"tasks", "workload"} else []
    if on & {"inventory", "stocktake"}:
        _inventory(b, people)
    if "huddles" in on:
        _huddles(b, people, tasks)
    if "leave" in on:
        _leave(b, people)
    if "requests" in on:
        _requests(b)
    if "tickets" in on:
        _tickets(b, people)
    if "ask" in on:
        _questions(b)
    return b.rows


def _people(b: _Builder) -> list[User]:
    """Active, so that they appear in lists, with a password that nobody has seen."""
    nobodys = hash_password(secrets.token_urlsafe(32))
    profile_id = b.db.scalar(select(AccessProfile.id).where(AccessProfile.name == DEFAULT_JOINER))
    return [
        b.put(User(
            email=f"{name.lower().replace(' ', '.')}@example.com", password_hash=nobodys, full_name=name,
            title=job, status=UserStatus.active, profile_id=profile_id,
        ))
        for name, job in PEOPLE
    ]


def _tasks(b: _Builder, people: list[User]) -> list[Task]:
    robin, alex, kim, sam = people
    listed = list(b.db.scalars(select(TaskCategory.key).order_by(TaskCategory.sort, TaskCategory.key)))

    def task(n: int, title: str, owner: User, status: TaskStatus, priority: Priority, start: int, end: int,
             **more: Any) -> Task:
        return b.put(Task(
            title=title, owner_id=owner.id, status=status, priority=priority, start_date=b.day(start),
            end_date=b.day(end), category=listed[n % len(listed)] if listed else "", **more,
        ))

    laptops = task(
        0, "Replace the oldest laptops", alex, TaskStatus.in_progress, Priority.high, -10, 12,
        description="Twelve laptops are out of warranty.", raise_at_huddle=True,
    )
    order = task(
        3, "Order the replacement laptops", robin, TaskStatus.in_progress, Priority.normal, -6, 5,
        approval_needed="Budget", approval_due=b.day(9),
    )
    wifi = task(
        1, "Improve Wi-Fi in the meeting rooms", kim, TaskStatus.blocked, Priority.urgent, -14, 2,
        blocked_on="Delivery of two access points", raise_at_huddle=True,
    )
    task(5, "Label the cables in the store room", sam, TaskStatus.backlog, Priority.low, 3, 20)
    task(2, "Update the guide for new joiners", kim, TaskStatus.in_progress, Priority.normal, -8, -1)
    task(4, "Review who has administrator access", robin, TaskStatus.done, Priority.normal, -20, -4)

    b.db.add_all([
        TaskTag(task_id=laptops.id, tag="hardware"), TaskTag(task_id=wifi.id, tag="network"),
        TaskChecklistItem(task_id=laptops.id, text="List the laptops", done=True, position=0),
        TaskChecklistItem(task_id=laptops.id, text="Copy each person's files", position=1),
        TaskMilestone(task_id=laptops.id, label="First six replaced", due_date=b.day(6)),
    ])
    b.put(TaskCollaborator(task_id=laptops.id, user_id=sam.id))
    b.put(TaskComment(task_id=wifi.id, author_id=robin.id, body="The supplier expects them next week.",
                      created_at=b.ago(1)))
    b.put(TaskDependency(task_id=laptops.id, depends_on_id=order.id))
    return [laptops, wifi]


def _network(b: _Builder) -> str:
    """The first of the organisation's own; a sample one only where there is none."""
    first = b.db.scalar(select(Network.key).order_by(Network.sort, Network.key).limit(1))
    return first or b.put(Network(key="sample", name="Sample network", colour="green")).key


def _inventory(b: _Builder, people: list[User]) -> None:
    robin, alex, _, sam = people
    network = _network(b)
    last = b.db.scalar(select(Site.sort).order_by(Site.sort.desc()).limit(1))
    site = b.put(Site(key="sample-office", name="Sample office", sort=0 if last is None else last + 1))
    room = b.put(Warehouse(name="Sample store room", building=site.name, room="1-01"))
    template = b.put(AssetTemplate(
        name="Sample laptop", network=network, asset_type=AssetType.laptop, model="Laptop 14", os="Windows 11",
    ))
    assets = [
        b.put(Asset(
            inventory_number=f"SAMPLE-{i:03}", serial_number=f"SN-SAMPLE-{i:03}", asset_type=AssetType.laptop,
            model=template.model, os=template.os, network=network, stage=stage, warehouse_id=room.id,
            template_id=template.id, assigned_to="Morgan Sample" if stage == Stage.deployed else "",
        ))
        for i, stage in enumerate(STAGES, start=1)
    ]
    drive = b.put(Asset(
        inventory_number="SAMPLE-101", asset_type=AssetType.storage, model="Encrypted drive 1 TB", network=network,
        stage=Stage.deployed, warehouse_id=room.id, is_storage_device=True, assigned_to="Morgan Sample",
    ))
    b.db.add_all(
        AssetMovement(asset_id=a.id, kind=MovementKind.created, actor_id=sam.id, to_value=a.stage.value)
        for a in (*assets, drive)
    )
    b.put(StorageLoan(asset_id=drive.id, borrower="Jules Sample", issued_by_id=sam.id, issued_at=b.ago(40),
                  returned_at=b.ago(33)))
    b.put(StorageLoan(asset_id=drive.id, borrower="Morgan Sample", issued_by_id=sam.id, issued_at=b.ago(3),
                  due_back=b.day(30)))
    key = b.put(WarehouseKey(warehouse_id=room.id, site=site.name, label="Sample store room", code="S-1", copies=2))
    # with no day to be back by: an overdue key is reported to the webhook (app.automations)
    b.put(KeyIssue(key_id=key.id, holder="Alex Sample", issued_by_id=robin.id, issued_at=b.ago(2)))
    if "stocktake" in b.on:
        taken = b.day(-30)
        session = b.put(StocktakeSession(
            warehouse_id=room.id, quarter=f"{taken.year}-Q{(taken.month - 1) // 3 + 1}", started_by_id=alex.id,
            started_at=b.ago(30), closed_at=b.ago(29.9),
        ))
        for asset in assets[:-1]:  # one not found
            b.put(StocktakeRecord(session_id=session.id, asset_id=asset.id, sighted_at=b.ago(29.95)))


def _huddles(b: _Builder, people: list[User], tasks: list[Task]) -> None:
    robin, alex, kim, _ = people
    last = b.put(Huddle(title="Sample huddle 1", scheduled_for=b.day(-7), status=HuddleStatus.ended,
                        created_by_id=robin.id, created_at=b.ago(8)))
    b.put(HuddleItem(huddle_id=last.id, title="Leave over the coming weeks"))
    b.put(HuddleMinutes(
        huddle_id=last.id, created_at=b.ago(7), raw_transcript="Two access points are on order. Kim follows up.",
        cleaned_minutes="Two access points are on order.\nKim follows up with the supplier.",
    ))
    b.put(ActionItem(huddle_id=last.id, text="Ask the supplier for a delivery date", assignee_id=kim.id))
    b.put(ActionItem(huddle_id=last.id, text="Share the list of laptops", assignee_id=alex.id))
    coming = b.put(Huddle(title="Sample huddle 2", scheduled_for=b.today, created_by_id=robin.id))
    for i, task in enumerate(tasks):
        b.put(HuddleItem(huddle_id=coming.id, position=i, source=ItemSource.shortlist, task_id=task.id,
                         title=task.title))
    b.put(HuddleItem(huddle_id=coming.id, position=len(tasks), title="Questions from the team"))


def _leave(b: _Builder, people: list[User]) -> None:
    _, alex, kim, sam = people
    for person, kind, start, end in (
        (alex, LeaveType.annual, -1, 1), (kim, LeaveType.planned, 6, 10), (sam, LeaveType.medical, -9, -8),
        (sam, LeaveType.annual, 13, 14),
    ):
        b.put(LeaveEntry(user_id=person.id, leave_type=kind, start_date=b.day(start), end_date=b.day(end)))


def _requests(b: _Builder) -> None:
    for name, summary, detail, state, days in (
        ("Morgan Sample", "Two laptops for new joiners", "They start on Monday.", "new", 0.1),
        ("Jules Sample", "A larger monitor", "For drawings.", "new", 1),
        ("Charlie Sample", "A second phone", "", "declined", 6),
    ):
        b.put(IntakeRequest(
            requester_name=name, requester_email=f"{name.lower().replace(' ', '.')}@example.com",
            location="Sample office", summary=summary, detail=detail, status=state, created_at=b.ago(days),
        ))


def _tickets(b: _Builder, people: list[User]) -> None:
    """A year of both kinds, up to yesterday, always the same apart from the dates."""
    dice = random.Random(12)
    batches = {
        dataset: b.put(TicketBatch(filename=f"sample-{dataset}s", dataset=dataset, system="sample",
                                   uploaded_by_id=people[0].id))
        for dataset in ("interaction", "incident")
    }
    rows: list[TicketRow] = []
    for back in range(TICKET_DAYS, 0, -1):
        day = b.day(-back)
        if day.weekday() >= 5:
            continue
        busier = 1 if back < TICKET_DAYS / 3 else 0
        for dataset, most in (("interaction", 2 + busier), ("incident", 2)):
            for _ in range(dice.randint(1, most)):
                number = f"SAMPLE-{len(rows) + 1:05}"
                rows.append(_ticket(b, dice, batches[dataset], number, day, dice.choice(people).full_name))
    b.db.add_all(rows)
    b.db.flush()
    for batch in batches.values():
        batch.row_count = sum(r.batch_id == batch.id for r in rows)
    classify_rows(b.db, rows)  # by the rules alone
    for ticket in rows[::8]:
        if ticket.closed_at:
            b.put(SurveyResult(
                instance=f"S-{ticket.number}", question=QUESTION, survey="IT service", ticket=ticket.number,
                taken_at=ticket.closed_at, value=dice.choice((3, 4, 4, 5, 5)), low=1, high=5,
            ))


def _ticket(b: _Builder, dice: random.Random, batch: TicketBatch, number: str, day, helper: str) -> TicketRow:
    walk_up = batch.dataset == "interaction"
    if not walk_up and dice.random() < 0.12:
        text, category, solved = ALERT
    else:
        text, category, solved, _ = dice.choices(TICKETS, weights=[t[3] for t in TICKETS])[0]
    opened = datetime.combine(day, time(9)) + timedelta(minutes=dice.randrange(8 * 60))
    hours = dice.uniform(0.1, 0.6) if walk_up else dice.choice((2, 5, 20, 26, 50, 70, 90, 140)) * dice.uniform(0.7, 1.2)
    done = opened + timedelta(hours=hours)
    finished = done.date() < b.today
    if walk_up:
        state = "Closed Complete" if dice.random() < 0.93 else "Closed Abandoned"
    else:
        state = "Closed" if finished else "In Progress"
    return TicketRow(
        batch_id=batch.id, number=number, opened=opened, resolved_at=done if finished else None,
        closed_at=done if finished else None, priority="" if walk_up else dice.choice(("2 - High", "3 - Moderate", "4 - Low")),
        caller=f"{dice.choice(('Morgan', 'Jules', 'Charlie', 'Noor'))} Sample", department=dice.choice(DEPARTMENTS),
        category=category, description=text, state=state, assignment_group=dice.choice(GROUPS), assigned_to=helper,
        location="Sample office", resolution_notes=solved if finished else "",
    )


def _questions(b: _Builder) -> None:
    for text, matched, rating, days in (
        ("How do I reset my password?", True, 1, 2), ("The VPN does not connect", True, 1, 4),
        ("Can I borrow a projector?", False, 0, 5), ("How do I scan to e-mail?", False, -1, 9),
    ):
        b.put(ChatQuestion(question=text, matched=matched, rating=rating, created_at=b.ago(days)))
