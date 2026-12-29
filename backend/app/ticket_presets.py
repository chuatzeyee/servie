"""The ticket systems offered when importing, and which of a file's columns each field comes from.

`aliases` are the column names a system's own export uses, read on the vendor's page in `source`
(27 December 2026). A column left out was not found there: automatic matching proposes it, and the
person importing confirms every match. Logos and brand rules: NOTICE.md.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field

# What a ticket can hold, as app.routes.tickets reads it; a test keeps the two in step.
FIELDS = (
    "number", "description", "opened", "resolved_at", "closed_at", "caller", "department", "incident_type",
    "category", "subcategory", "state", "priority", "assignment_group", "assigned_to", "location",
    "resolution_notes", "close_code",
)


@dataclass(frozen=True)
class Preset:
    key: str
    name: str
    logo: str | None = None  # a file in frontend/public/systems
    aliases: Mapping[str, tuple[str, ...]] = field(default_factory=dict)
    source: str = ""  # where the column names were read; needed when there are any


_ALL = (
    Preset(
        "servicenow", "ServiceNow", logo="servicenow.png",
        aliases={
            "number": ("Number",), "description": ("Description", "Short description"), "caller": ("Caller",),
            "category": ("Category",), "subcategory": ("Subcategory",), "state": ("State",), "priority": ("Priority",),
            "assignment_group": ("Assignment group",), "assigned_to": ("Assigned to",),
        },
        source="https://www.servicenow.com/docs/r/xanadu/it-service-management/incident-management/create-an-incident.html",
    ),
    Preset(
        "jira-service-management", "Jira Service Management", logo="jira-service-management.svg",
        aliases={
            "number": ("Issue key",), "description": ("Summary",), "opened": ("Created",),
            "caller": ("Reporter",), "incident_type": ("Issue Type",), "state": ("Status",), "priority": ("Priority",),
            "assigned_to": ("Assignee",), "close_code": ("Resolution",),
        },
        source="https://jira.atlassian.com/browse/JRACLOUD-61244",
    ),
    Preset(
        "zendesk", "Zendesk", logo="zendesk.svg",
        aliases={
            "number": ("ID",), "description": ("Subject",), "opened": ("Created at",), "resolved_at": ("Solved at",),
            "caller": ("Requester",), "department": ("Organization",), "incident_type": ("Ticket type",),
            "state": ("Status",), "priority": ("Priority",), "assignment_group": ("Group",), "assigned_to": ("Assignee",),
        },
        source="https://support.zendesk.com/hc/en-us/articles/4408886165402-Exporting-ticket-user-or-organization-data-from-your-account",
    ),
    Preset(
        "freshservice", "Freshservice", logo="freshservice.svg",
        aliases={
            "number": ("ID",), "description": ("Description",), "opened": ("Created Date",),
            "resolved_at": ("Resolved Date",), "closed_at": ("Closed Date",), "incident_type": ("Type",),
            "category": ("Service Category",), "state": ("Status",), "priority": ("Priority",),
        },
        source="https://support.freshservice.com/support/solutions/articles/50000004099-analytics-glossary",
    ),
    Preset(
        "freshdesk", "Freshdesk", logo="freshdesk.svg",
        aliases={
            "description": ("Subject",), "resolved_at": ("Resolved date",), "caller": ("Requester name",),
            "state": ("Status",), "priority": ("Priority",), "assignment_group": ("Group name",),
        },
        source="https://support.freshdesk.com/support/solutions/articles/50000000033-exporting-your-data-in-analytics",
    ),
    Preset(
        "servicedesk-plus", "ManageEngine ServiceDesk Plus", logo="servicedesk-plus.svg",
        aliases={
            "number": ("Request ID",), "description": ("Subject",), "opened": ("Created Time",),
            "caller": ("Requester",), "category": ("Category",), "subcategory": ("Subcategory",),
            "state": ("Request Status",), "priority": ("Priority",), "assignment_group": ("Group",),
        },
        source="https://pitstop.manageengine.com/portal/en/kb/articles/query-to-show-request-and-associated-task-details",
    ),
    Preset(
        "bmc-helix", "BMC Helix", logo="bmc-helix.svg",
        aliases={
            "number": ("Display Id",), "description": ("Summary",), "priority": ("Priority",),
            "assigned_to": ("Assignee name",),
        },
        source="https://docs.helixops.ai/bin/Service-Management/IT-Service-Management/BMC-Helix-ITSM/itsm263/Navigating-common-interfaces/Managing-your-work-by-using-Ticket-Console/",
    ),
    Preset(
        "ivanti", "Ivanti", logo="ivanti.png",
        aliases={
            "number": ("Incident",), "description": ("Summary",), "opened": ("Created On",), "caller": ("Customer",),
            "category": ("Category",), "state": ("Status",), "priority": ("Priority",), "assignment_group": ("Team",),
            "assigned_to": ("Owner",), "location": ("Location",),
        },
        source="https://docs.ivanti.com/neurons-for-itsm/admin-user-help/enu/latest/using-rapidreports",
    ),
    Preset(
        "solarwinds", "SolarWinds Service Desk", logo="solarwinds.svg",
        aliases={
            "number": ("Number",), "description": ("Description", "Title"), "opened": ("Created At",),
            "caller": ("Requester",), "department": ("Department",), "category": ("Category",),
            "subcategory": ("Subcategory",), "state": ("State",), "priority": ("Priority",),
            "assigned_to": ("Assigned To",), "location": ("Site",), "close_code": ("Resolution code",),
        },
        source="https://documentation.solarwinds.com/en/success_center/swsd/content/completeguidetoswsd/powerbi.htm",
    ),
    Preset(
        "glpi", "GLPI", logo="glpi.svg",
        aliases={
            "number": ("ID",), "description": ("Description", "Title"), "opened": ("Opening date",),
            "resolved_at": ("Resolution date",), "closed_at": ("Closing date",), "category": ("Category",),
            "state": ("Status",), "priority": ("Priority",),
        },
        source="https://github.com/glpi-project/glpi/blob/main/src/CommonITILObject.php",
    ),
    Preset(
        "zammad", "Zammad", logo="zammad.svg",
        aliases={
            "number": ("#",), "description": ("Title",), "opened": ("Created At",), "closed_at": ("Closed At",),
            "caller": ("Customer",), "department": ("Organization",), "state": ("State",), "priority": ("Priority",),
            "assignment_group": ("Group",), "assigned_to": ("Owner",),
        },
        source="https://github.com/zammad/zammad/blob/develop/lib/excel_sheet/ticket.rb",
    ),
    Preset(
        "osticket", "osTicket", logo="osticket.png",
        aliases={
            "number": ("Ticket Number",), "description": ("Subject",), "opened": ("Date Created",),
            "closed_at": ("Closed Date",), "caller": ("From",), "department": ("Department",),
            "category": ("Help Topic",), "state": ("Current Status",), "priority": ("Priority",),
            "assignment_group": ("Team Assigned",), "assigned_to": ("Agent Assigned",),
        },
        source="https://github.com/osTicket/osTicket/blob/develop/include/class.queue.php",
    ),
    Preset("other", "Another system"),
)
PRESETS: dict[str, Preset] = {p.key: p for p in _ALL}


def ticket_ref(system: str, number: str) -> str:
    """A ticket's name where those of every system stand side by side: two systems may both have a
    ticket 1. ServiceNow's numbers, and the sample data's, say by themselves whose they are."""
    if system == "other":
        return f"Ticket {number}"
    return number if system == "servicenow" or system not in PRESETS else f"{PRESETS[system].name} {number}"


# Automatic matching: common names in any system, no vendor's in particular. Only ever proposed.
_COMMON: dict[str, tuple[str, ...]] = {
    "number": ("number", "ticket number", "ticket id", "ticket no", "ticket", "request id", "case number",
               "incident number", "issue key", "key", "reference", "id", "#"),
    "description": ("description", "short description", "summary", "subject", "title"),
    "opened": ("opened", "opened at", "created", "created at", "created on", "created date", "created time",
               "creation date", "date created", "date opened"),
    "resolved_at": ("resolved", "resolved at", "resolved on", "resolved date", "resolved time", "resolution date",
                    "solved at", "date resolved"),
    "closed_at": ("closed", "closed at", "closed on", "closed date", "closed time", "closing date", "date closed"),
    "caller": ("caller", "requester", "requester name", "requested by", "customer", "reporter", "opened for"),
    "department": ("department", "organization", "organisation", "company"),
    "incident_type": ("incident type", "ticket type", "issue type", "request type", "type"),
    "category": ("category",),
    "subcategory": ("subcategory", "sub category"),
    "state": ("state", "status"),
    "priority": ("priority",),
    "assignment_group": ("assignment group", "assigned group", "group", "group name", "team"),
    "assigned_to": ("assigned to", "assignee", "agent", "technician", "owner"),
    "location": ("location", "site"),
    "resolution_notes": ("resolution notes", "close notes"),
    "close_code": ("resolution code", "close code"),
}


def _plain(name: str) -> str:
    return re.sub(r"[\s_-]+", " ", name).strip().lower()


def match_headers(system: str, headers: Iterable[str]) -> dict[str, str]:
    """The proposed column for each field: the system's own names first, then the common ones. A
    column is proposed once."""
    free = {_plain(h): h for h in reversed(list(headers))}  # reversed: the first of two alike stays
    found: dict[str, str] = {}
    for aliases in (PRESETS[system].aliases, _COMMON):
        for name in FIELDS:
            hit = next((a for a in map(_plain, aliases.get(name, ())) if a in free), None)
            if name not in found and hit is not None:
                found[name] = free.pop(hit)
    return found
