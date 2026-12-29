"""The starter pack's ticket rules, topics and wording (see `app/pack.py`): what most corporate IT
teams see. An organisation tunes the rules in Admin afterwards.

Both packs share the topics that the classifier itself names, such as `SOFTWARE`
(app.tickets.SOFTWARE_TOPIC), and the families that app.ticket_taxonomy names.
"""

SOFTWARE = "Software or Application Issue"
FACILITIES = "Facilities or Building"
ALERTS = "Monitoring Alert"

# The two kinds of ticket that are not IT demand, by kind.
CONTEXT_TOPICS: dict[str, str] = {"alerts": ALERTS, "facilities": FACILITIES}

# Categories, in lower case, that say so. "alerts": the category is one of these, whatever the
# description says. "facilities": the category or subcategory contains one, and no rule matched.
CONTEXT_CATEGORY_WORDS: dict[str, tuple[str, ...]] = {
    "alerts": ("monitoring", "monitoring alert"),
    "facilities": ("facilities", "building issue"),
}

# (kind, pattern, label, priority): the lowest priority number wins, so specific before generic.
# "topic" finds the topic in the description, "app" the application.
DEFAULT_RULES: list[tuple[str, str, str, int]] = [
    ("topic", r"\bmonitoring alert\b|\b(sensor|host|probe)\b.{0,40}\b(down|unreachable)\b|"
              r"threshold (exceeded|breached|reached)", ALERTS, 8),
    ("topic", r"\bbadge\b|\b(staff|visitor|building) pass\b|door (lock|handle|access)|\belevator\b|"
              r"air.?con(dition\w*)?\b|light bulb|water leak|plumbing|toilet|furniture|office chair",
     FACILITIES, 9),
    ("topic", r"authenticator|\bmfa\b|\b2fa\b|(two|multi).?factor|one.?time (code|password|passcode)|"
              r"security key", "Authenticator or MFA", 10),
    ("topic", r"missing.{0,30}updat|cumulative update|windows update|\bpatch(ing|es|ed)?\b",
     "Updates or Patching", 12),
    ("topic", r"\busb (drive|stick)|thumb\s*drive|hard\s*(disk|drive)|\bhdd\b|\bssd\b|storage media|"
              r"bitlocker", "Storage Media or Hard Disk", 24),
    ("topic", r"offboard|\bleaver\b|last day (of|at) work|leaving the company", "Offboarding", 26),
    ("topic", r"onboard|new (joiner|starter|hire|employee)", "Onboarding", 27),
    ("topic", r"antivirus|anti-virus|virus (scan|definition)|malware|phishing",
     "Antivirus or Malware", 28),
    ("topic", r"\bvpn\b|remote access|work from home|\bwfh\b", "VPN or Remote Access", 30),
    ("topic", r"wi-?fi|wireless|\blan\b|network (port|point|slow|down)|no network|ethernet",
     "Network Connectivity", 31),
    ("topic", r"outlook|e-?mail|mailbox|shared calendar", "Email Issue", 32),
    ("topic", r"printer|printing|\bprint\b|toner|scanner|photocop", "Printer Issue", 33),
    ("topic", r"password|account.{0,30}(lock|expire|disabled)|(unlock|reset).{0,20}account|"
              r"new account", "Account or Password", 34),
    ("topic", r"shared? (drive|folder)|network drive|\bnas\b|file server", "Shared Drive Access", 35),
    ("topic", r"file transfer|\bs?ftp\b|transfer.{0,30}(file|data)|(file|data).{0,30}transfer|"
              r"large file", "File Transfer Issue", 36),
    ("topic", r"sharepoint|onedrive|\bteams\b|\bslack\b|intranet", "Collaboration Platform", 37),
    ("topic", r"log\s?in|log\s?on|sign.?in|certificat|smart\s*card", "Login or Certificate Issue", 38),
    ("topic", r"purchas|procure|quotation|new order", "Procurement", 39),
    ("topic", r"install|software|application|licen[cs]e|program", SOFTWARE, 40),
    ("topic", r"laptop|desktop|workstation|monitor|docking|keyboard|mouse|headset|webcam|hardware|"
              r"\bpc\b|battery|screen|cannot boot|\bbsod\b", "Hardware Issue", 41),
    ("topic", r"access (right|to)|permission|authoris|authoriz|"
              r"grant.{0,40}(access|right|control)", "Access Rights", 42),
    ("topic", r"phone|mobile|\bbyod\b|\bipad\b|tablet|hotspot", "Mobile or Phone", 43),
    ("topic", r"meeting room|video conferenc|projector|audio.?visual", "Meeting Room or AV", 48),
    ("topic", r"status of (my|the)? ?(ticket|request|order)|check.{0,30}status",
     "Ticket or Request Status", 49),
    ("topic", r"write.?off|inventory|\basset\b", "Inventory or Asset", 50),
    ("topic", r"connect.{0,40}network|network.{0,40}connect|internet", "Network Connectivity", 51),
    # ---- applications ----
    ("app", r"power automate", "Power Automate", 12),
    ("app", r"\bintune\b", "Intune", 13),
    ("app", r"vmware", "VMware", 14),
    ("app", r"sql server", "SQL Server", 15),
    ("app", r"tableau", "Tableau", 16),
    ("app", r"power\s*bi\b", "Power BI", 17),
    ("app", r"visual studio code|vs\s*code", "Visual Studio Code", 18),
    ("app", r"visual studio", "Visual Studio", 19),
    ("app", r"\bpython\b", "Python", 20),
    ("app", r"\bdocker\b", "Docker", 21),
    ("app", r"\bgitlab\b", "GitLab", 22),
    ("app", r"\bgithub\b", "GitHub", 23),
    ("app", r"\bjava\b", "Java", 24),
    ("app", r"acrobat|adobe (reader|standard|pro)", "Adobe Acrobat", 25),
    ("app", r"photoshop", "Adobe Photoshop", 26),
    ("app", r"\badobe\b", "Adobe", 27),
    ("app", r"7\s*-?zip", "7-Zip", 28),
    ("app", r"\bsap\b", "SAP", 29),
    ("app", r"servicenow", "ServiceNow", 30),
    ("app", r"\bsccm\b|software cent(er|re)", "SCCM/Software Center", 31),
    ("app", r"\bteams\b", "Microsoft Teams", 32),
    ("app", r"\bslack\b", "Slack", 33),
    ("app", r"sharepoint", "SharePoint", 34),
    ("app", r"onedrive", "OneDrive", 35),
    ("app", r"outlook", "Outlook", 36),
    ("app", r"onenote", "OneNote", 37),
    ("app", r"\bvisio\b", "Visio", 38),
    ("app", r"ms project|microsoft project", "Microsoft Project", 39),
    ("app", r"powerpoint", "PowerPoint", 40),
    ("app", r"\bexcel\b", "Excel", 41),
    ("app", r"(ms|microsoft) word|\bword (document|file)", "Word", 42),
    ("app", r"microsoft 365|\bm365\b|\bo365\b|office 365|(ms|microsoft) office", "Microsoft Office", 43),
    ("app", r"\bchrome\b", "Google Chrome", 44),
    ("app", r"firefox", "Firefox", 45),
    ("app", r"microsoft edge", "Microsoft Edge", 46),
    ("app", r"\bzoom\b", "Zoom", 47),
    ("app", r"cumulative update|windows update|microsoft update", "Windows Update", 48),
    ("app", r"\bwindows\b", "Windows", 49),
    ("app", r"crowdstrike", "CrowdStrike", 11),
    ("app", r"symantec", "Symantec Endpoint Protection", 10),
]

# (kind, pattern, label) of shipped rules since replaced: removed at start unless edited.
RETIRED_DEFAULTS: list[tuple[str, str, str]] = []

# Each topic's family. Any other topic is of app.ticket_taxonomy.OTHER_FAMILY.
TOPIC_FAMILIES: dict[str, tuple[str, ...]] = {
    "Accounts & Access": (
        "Account or Password", "Access Rights", "Authenticator or MFA", "Login or Certificate Issue",
    ),
    "Hardware & Devices": (
        "Hardware Issue", "Printer Issue", "Storage Media or Hard Disk", "Mobile or Phone",
        "Meeting Room or AV",
    ),
    "Software & Security": (SOFTWARE, "Updates or Patching", "Antivirus or Malware"),
    "Network & Remote": ("Network Connectivity", "VPN or Remote Access"),
    "Files & Collaboration": (
        "Email Issue", "Collaboration Platform", "Shared Drive Access", "File Transfer Issue",
    ),
    "Joiners & Leavers": ("Onboarding", "Offboarding"),
    "Requests & Admin": ("Procurement", "Ticket or Request Status", "Inventory or Asset"),
    "Facilities & Alerts": (FACILITIES, ALERTS),
    "Unclassified": ("General Issue", "General Enquiry", "Unclassified (no description)"),
}

# The family of a "(from category)" topic, by how the category begins, in lower case.
CATEGORY_FAMILIES: tuple[tuple[str, str], ...] = (
    ("account", "Accounts & Access"),
    ("access", "Accounts & Access"),
    ("application", "Software & Security"),
    ("software", "Software & Security"),
    ("operating system", "Software & Security"),
    ("security", "Software & Security"),
    ("hardware", "Hardware & Devices"),
    ("printer", "Hardware & Devices"),
    ("meeting room", "Hardware & Devices"),
    ("network", "Network & Remote"),
    ("infrastructure", "Network & Remote"),
    ("email", "Files & Collaboration"),
    ("furniture", "Facilities & Alerts"),
    ("building", "Facilities & Alerts"),
    ("facilities", "Facilities & Alerts"),
    ("monitoring", "Facilities & Alerts"),
)

# (pattern, team): the team of an assignment group, by the first pattern found in it. A group that
# none matches is the team, as written. The team may use the pattern's groups ("\\1").
GROUP_RULES: tuple[tuple[str, str], ...] = ()

# Wording about tickets. {team}, {recipient}, {interaction} and {incident} are the profile's own names
# (app.org_profile.ticket_words).
TICKET_WORDS: dict[str, str] = {
    "get_help": "raising a ticket with the {team} team",
    "example_article": "KB0000001",
    "no_answer": "Please raise a ticket with the {team} team.",
    "scope": "'incident' for {incident}, 'interaction' for {interaction}.",
    "interaction_source": "{interaction}",
    "incident_source": "{incident}",
    "uploads": "{interaction} and {incident}",
    "alerts_context": "Monitoring alerts, machine generated",
    "facilities_context": "Facilities and building",
    "alerts_reason": "monitoring alert",
    "facilities_reason": "facilities category",
    # on the report page, when the weekly report has a recipient; empty: it goes by its title
    "weekly_heading": "",
    "weekly_note": "",
}

# The weekly e-mail (app.weekly_email). As in TICKET_WORDS, and {total}, {n} and {pct} are numbers.
# "resolved" and "closing" may be empty: the e-mail then has no such line. "resolved" counts the
# groups whose team (GROUP_RULES) is spelled like the short name, so it needs both to match.
WEEKLY_EMAIL: dict[str, str] = {
    "opening": "Here is a summary of last week's service load for the {team} team. A one-page summary is attached.",
    "walkups": "{n} {interaction}",
    "incidents": "{n} {incident}",
    "access": "{pct}% of {interaction} were about accounts, passwords or MFA.",
    "own": "{incident}: {total}, of which {n} were IT requests. The others are monitoring alerts or facilities.",
    "resolved": "",
    "closing": "",
}
