"""Shared Ticket Analyser test data: ServiceNow-shaped xlsx exports and upload helpers."""

import io

import openpyxl

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _make_xlsx(rows):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(
        ["Number", "Opened", "Caller", "Department String", "Incident Type", "Category",
         "Subcategory", "Description", "State", "Assignment group", "Assigned to"]
    )
    for r in rows:
        ws.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf


ROWS = [
    ["INC001", "01/06/2026 09:00:00", "Alice", "HR", "IT Systems", "Software", "Std",
     "Unable to install Tableau, error 1603", "Open", "IT", "Bob"],
    ["INC002", "02/06/2026 10:00:00", "Carol", "Finance", "Inquiry/Help", "", "",
     "How do I apply for a new security key?", "Closed", "IT", "Bob"],
    ["INC003", "03/06/2026 11:00:00", "Dan", "HR", "IT Systems", "", "",
     "Cannot connect to the VPN from home", "Open", "IT", ""],
]


def _make_interaction_xlsx():
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Page 1"
    ws.append(["Number", "Opened", "Short description", "Opened for", "State", "Type",
               "Assigned to", "Location", "Assignment group"])
    ws.append(["IMS001", "22/09/2026 09:00:00", "Account blocked, password expired", "Alice Tan",
               "Closed Complete", "Walk-up", "Xavier", "Main office Level 5", ""])
    ws.append(["IMS002", "22/09/2026 09:30:00", "MS Authenticator issue", "Bob Lee",
               "Closed Abandoned", "Walk-up", "", "North office Level 3", ""])
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf


def upload(client, headers, name="inc.xlsx", content=None):
    """POST an export (default: the ROWS incident fixture); returns the response."""
    body = _make_xlsx(ROWS) if content is None else content
    return client.post("/api/tickets/upload", headers=headers, files={"file": (name, body, XLSX)})
