"""The starter values. An installation may add its own in `app/private/` (see `app/pack.py`)."""

from pathlib import Path

from app.starter_tickets import (  # noqa: F401 (read by app.pack)
    CATEGORY_FAMILIES,
    CONTEXT_CATEGORY_WORDS,
    CONTEXT_TOPICS,
    DEFAULT_RULES,
    GROUP_RULES,
    RETIRED_DEFAULTS,
    TICKET_WORDS,
    TOPIC_FAMILIES,
    WEEKLY_EMAIL,
)

WAREHOUSES: list[tuple[str, str, str, str]] = []

KEY_REGISTRY: list[tuple[int, str, str]] = []

JOB_TITLES: tuple[str, ...] = (
    "Head",
    "Team Lead",
    "Senior Engineer",
    "Engineer",
    "Technician",
)

TEAMS: tuple[str, ...] = ()

# Seeded once per database, then edited in Admin (app.seed.seed_networks): key, name, colour
# (app.models.NetworkColour), classification, in this order. The key never changes.
NETWORKS: list[tuple[str, str, str, str]] = [
    ("corporate", "Corporate", "amber", ""),
    ("guest", "Guest", "green", ""),
    ("lab", "Lab", "red", ""),
]

# Seeded once per database, then edited in Admin (app.seed.seed_sites): key, name, in this order.
SITES: list[tuple[str, str]] = [("main-office", "Main office")]

# Seeded once per database, then edited in Admin (app.seed.seed_categories): key, name, in this order.
# `other` and `request`, when listed, are what a task gets that nobody chose a category for.
TASK_CATEGORIES: list[tuple[str, str]] = [
    ("end-user-support", "End User Support"),
    ("projects", "Projects"),
    ("service-desk", "Service Desk"),
    ("procurement", "Procurement"),
    ("policy", "Policy and Compliance"),
    ("facilities", "Facilities"),
]

# The organisation profile until Admin changes it (app.org_profile). Keys are setting names, except
# the last eight, which Admin does not edit: the sign-in pages' names for the email field, a person's
# title and whoever approves an account ({team} is short_name), one thing that `storage_label` is about, a note under the form that adds one, a
# tooltip on its mark, what the refusal to lend one twice ends with, and whether an export is uploaded in one step, its columns known, rather than matched first.
ORG_DEFAULTS: dict = {
    "org_name": "Your organisation",
    "short_name": "IT",
    "division": "",
    "timezone": "UTC",
    "fy_start_month": 1,
    "banner": "",
    "email_domains": [],
    "ticket_system_url": "",
    "ticket_system_name": "",
    "dataset_labels": {"interaction": "Walk-ups", "incident": "Incidents"},
    "storage_label": "Storage Device Management",
    "weekly_recipient": "",
    "weekly_label": "Management Weekly Update",
    "email_label": "Work email",
    "title_label": "Position",
    "approver": "an administrator",
    "storage_item": "Storage device",
    "storage_note": "",
    "storage_title": "",
    "on_loan_note": "",
    "direct_upload": False,
}

# Whether setup and Admin offer sample data (app.sample_data).
SAMPLE_DATA = True

# The logo shown until one is uploaded, by theme ("dark", "light").
LOGOS: dict[str, Path] = {}

# Wording of the pages for anyone signed in (app.org_profile.page_words). The examples are the grey
# text in empty fields and the six questions IT help begins with, in the order of its topics:
# accounts, sign-in, laptops, email, moving files, software.
PAGE_WORDS: dict = {
    "access_contact": "an administrator",
    "speech_language": "",  # empty: the browser's
    "upload_key_setting": "",  # the setting the upload job reads its key from, when it has a name
    "example_asset": "LT-01024",
    "example_next_asset": "LT-01025",
    "example_key": "Block B 2-10 main door",
    "example_key_code": "K-0042",
    "example_key_holder": "Alex Morgan, visitor",
    "example_task": "Renew the antivirus contract",
    "example_blocker": "Waiting for the supplier's quote",
    "example_people": "Finance, Alex from Security",
    "example_excluded_topic": "Offboarding",
    "example_key_notes": "",
    "example_approval": "e.g. Budget owner",
    "loan_rule": "",  # after "No loans recorded."
    "free_note": "",  # after "Nothing open." for a person without tasks
    "lead_label": "Lead",  # who leads a role in a team
    # the colour of a category on a task's card, by key: green, amber or duty
    "category_tones": {"end-user-support": "green", "projects": "amber", "policy": "duty", "procurement": "duty"},
    "bookmark_note": "",  # beside the advice to save the Send to SVCLand bookmark again
    "questions": [
        "My account is locked after too many wrong passwords. What do I do?",
        "How do I set up an authenticator app on my new phone?",
        "My laptop is asking for a recovery key after a restart.",
        "How do I release a quarantined email?",
        "How do I send a large file to someone outside?",
        "How do I install an application on my laptop?",
    ],
}

# The same for the public request form, whose readers have not signed in (GET /api/profile).
REQUEST_EXAMPLES: dict[str, str] = {
    "example_location": "Main office, room 2-10",
    "example_request": "Set up 3 laptops for new joiners",
    "request_audience": "staff",  # of the division that the form is for
}

# How a temporary password begins, so that one is recognised as temporary.
PASSWORD_PREFIX = "temp-"

# ServiceNow's field for a ticket's type, where the instance has one of its own. Empty: not asked for.
INCIDENT_TYPE_FIELD = ""

# Whether Admin may let people with an allowed email address in without approval. Nothing proves that
# an address is its owner's, so only where other means keep strangers away from the site.
APPROVAL_OPTIONAL = False

# The knowledge bases of a ServiceNow export that the chatbot answers from, by sys_id, each with its
# name; STAFF_KNOWLEDGE_BASE is the name of one for IT support staff only. Empty: every article, only for staff who may
# see ticket details, unless the person importing the file says it is open to everyone.
KNOWLEDGE_BASES: dict[str, str] = {}
STAFF_KNOWLEDGE_BASE = "Support staff only"

# Removed from ticket text before it is stored, and before the chatbot reads it, in this order
# (app.kb.scrub): pattern, replacement.
PERSONAL_DATA: tuple[tuple[str, str], ...] = (
    (r"(?<![\w.])\+\d[\d ()-]{7,17}\d", "[phone]"),
    (r"(?<![\w-])\(?0?\d{2,4}\)?[ -]\d{3,4}[ -]\d{3,4}(?![\w-])", "[phone]"),
    # 2345 6789 and 23456789, but no year, date or time of day; 07700 900123; 555-0147; 9 to 11 digits together
    (r"(?<![\w-])(?<!\d\.)(?:(?!20)[2-9]\d{3}[ -]?\d{4}|\d{5}[ -]\d{5,6}|\d{3}-\d{4}|\d{9,11})(?![\w-])", "[phone]"),
)

# The domains in accounts written as DOMAIN\name (app.ticket_people), as patterns: by default any word in
# capitals that is not a part of a longer path, nor of the Windows registry.
ACCOUNT_DOMAINS: tuple[str, ...] = (r"(?-i:(?<![\\/:.\w-])(?!HK)[A-Z][A-Z0-9-]{1,14})", "corp")

# Words after "Dear" or "Thanks" that are no person (app.ticket_people), besides the usual ones.
NOT_PEOPLE: tuple[str, ...] = ()

# Words that are never part of an application's name in "install X" (app.tickets), besides the usual ones.
APP_STOP_WORDS: tuple[str, ...] = ()

# Topics that are no incidents or problems, left out of the figures until a manager says otherwise.
EXCLUDED_AT_FIRST: tuple[str, ...] = ()
