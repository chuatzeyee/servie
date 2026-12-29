-- Servie, migration 0005: what a new organisation starts with.
-- Written by hosted/tools/emit_seed.py from what a new self-hosted installation starts with.

create function servie.seed_organisation() returns void
language plpgsql
set search_path = ''
as $servie$
begin
  -- Into the organisation of this transaction, which org_id takes by default.
  insert into servie.access_profiles (name) values
    ('Head'),
    ('Team Leader'),
    ('Engineer'),
    ('Assistant');

  insert into servie.app_meta (key, value) values
    ('categories_seeded', '1'),
    ('job_titles_seeded', '1'),
    ('key_registry_seeded', '1'),
    ('networks_seeded', '1'),
    ('sites_seeded', '1'),
    ('teams_seeded', '1'),
    ('ticket_classifier_version', '2'),
    ('ticket_exclusions_seeded', '1'),
    ('warehouses_seeded', '1');

  insert into servie.app_settings (key, value) values
    ('default_profile_id', (select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Engineer')::text);

  insert into servie.job_titles (name, sort) values
    ('Head', 0),
    ('Team Lead', 1),
    ('Senior Engineer', 2),
    ('Engineer', 3),
    ('Technician', 4);

  insert into servie.networks (key, name, colour, classification, sort) values
    ('corporate', 'Corporate', 'amber', '', 0),
    ('guest', 'Guest', 'green', '', 1),
    ('lab', 'Lab', 'red', '', 2);

  insert into servie.profile_grants (profile_id, module, level, scope) values
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Head'), 'admin', 'manage', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Head'), 'ask', 'manage', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Head'), 'home', 'manage', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Head'), 'huddles', 'manage', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Head'), 'inventory', 'manage', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Head'), 'leave', 'manage', 'everyone'),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Head'), 'requests', 'manage', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Head'), 'stocktake', 'manage', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Head'), 'tasks', 'manage', 'everyone'),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Head'), 'tickets', 'manage', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Head'), 'workload', 'manage', 'everyone'),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Team Leader'), 'admin', 'hidden', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Team Leader'), 'ask', 'manage', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Team Leader'), 'home', 'manage', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Team Leader'), 'huddles', 'manage', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Team Leader'), 'inventory', 'manage', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Team Leader'), 'leave', 'edit', 'everyone'),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Team Leader'), 'requests', 'edit', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Team Leader'), 'stocktake', 'manage', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Team Leader'), 'tasks', 'manage', 'everyone'),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Team Leader'), 'tickets', 'manage', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Team Leader'), 'workload', 'manage', 'everyone'),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Engineer'), 'admin', 'hidden', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Engineer'), 'ask', 'edit', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Engineer'), 'home', 'edit', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Engineer'), 'huddles', 'edit', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Engineer'), 'inventory', 'edit', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Engineer'), 'leave', 'edit', 'everyone'),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Engineer'), 'requests', 'edit', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Engineer'), 'stocktake', 'hidden', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Engineer'), 'tasks', 'edit', 'everyone'),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Engineer'), 'tickets', 'edit', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Engineer'), 'workload', 'edit', 'everyone'),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Assistant'), 'admin', 'hidden', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Assistant'), 'ask', 'edit', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Assistant'), 'home', 'edit', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Assistant'), 'huddles', 'edit', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Assistant'), 'inventory', 'edit', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Assistant'), 'leave', 'edit', 'everyone'),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Assistant'), 'requests', 'view', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Assistant'), 'stocktake', 'edit', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Assistant'), 'tasks', 'edit', 'everyone'),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Assistant'), 'tickets', 'edit', null),
    ((select p.id from servie.access_profiles p where p.org_id = servie.current_org() and p.name = 'Assistant'), 'workload', 'edit', 'everyone');

  insert into servie.sites (key, name, sort) values
    ('main-office', 'Main office', 0);

  insert into servie.task_categories (key, label, sort) values
    ('end-user-support', 'End User Support', 0),
    ('facilities', 'Facilities', 5),
    ('policy', 'Policy and Compliance', 4),
    ('procurement', 'Procurement', 3),
    ('projects', 'Projects', 1),
    ('service-desk', 'Service Desk', 2);

  insert into servie.ticket_rules (kind, pattern, label, priority, enabled) values
    ('topic', '\bmonitoring alert\b|\b(sensor|host|probe)\b.{0,40}\b(down|unreachable)\b|threshold (exceeded|breached|reached)', 'Monitoring Alert', 8, true),
    ('topic', '\bbadge\b|\b(staff|visitor|building) pass\b|door (lock|handle|access)|\belevator\b|air.?con(dition\w*)?\b|light bulb|water leak|plumbing|toilet|furniture|office chair', 'Facilities or Building', 9, true),
    ('topic', 'authenticator|\bmfa\b|\b2fa\b|(two|multi).?factor|one.?time (code|password|passcode)|security key', 'Authenticator or MFA', 10, true),
    ('topic', 'missing.{0,30}updat|cumulative update|windows update|\bpatch(ing|es|ed)?\b', 'Updates or Patching', 12, true),
    ('topic', '\busb (drive|stick)|thumb\s*drive|hard\s*(disk|drive)|\bhdd\b|\bssd\b|storage media|bitlocker', 'Storage Media or Hard Disk', 24, true),
    ('topic', 'offboard|\bleaver\b|last day (of|at) work|leaving the company', 'Offboarding', 26, true),
    ('topic', 'onboard|new (joiner|starter|hire|employee)', 'Onboarding', 27, true),
    ('topic', 'antivirus|anti-virus|virus (scan|definition)|malware|phishing', 'Antivirus or Malware', 28, true),
    ('topic', '\bvpn\b|remote access|work from home|\bwfh\b', 'VPN or Remote Access', 30, true),
    ('topic', 'wi-?fi|wireless|\blan\b|network (port|point|slow|down)|no network|ethernet', 'Network Connectivity', 31, true),
    ('topic', 'outlook|e-?mail|mailbox|shared calendar', 'Email Issue', 32, true),
    ('topic', 'printer|printing|\bprint\b|toner|scanner|photocop', 'Printer Issue', 33, true),
    ('topic', 'password|account.{0,30}(lock|expire|disabled)|(unlock|reset).{0,20}account|new account', 'Account or Password', 34, true),
    ('topic', 'shared? (drive|folder)|network drive|\bnas\b|file server', 'Shared Drive Access', 35, true),
    ('topic', 'file transfer|\bs?ftp\b|transfer.{0,30}(file|data)|(file|data).{0,30}transfer|large file', 'File Transfer Issue', 36, true),
    ('topic', 'sharepoint|onedrive|\bteams\b|\bslack\b|intranet', 'Collaboration Platform', 37, true),
    ('topic', 'log\s?in|log\s?on|sign.?in|certificat|smart\s*card', 'Login or Certificate Issue', 38, true),
    ('topic', 'purchas|procure|quotation|new order', 'Procurement', 39, true),
    ('topic', 'install|software|application|licen[cs]e|program', 'Software or Application Issue', 40, true),
    ('topic', 'laptop|desktop|workstation|monitor|docking|keyboard|mouse|headset|webcam|hardware|\bpc\b|battery|screen|cannot boot|\bbsod\b', 'Hardware Issue', 41, true),
    ('topic', 'access (right|to)|permission|authoris|authoriz|grant.{0,40}(access|right|control)', 'Access Rights', 42, true),
    ('topic', 'phone|mobile|\bbyod\b|\bipad\b|tablet|hotspot', 'Mobile or Phone', 43, true),
    ('topic', 'meeting room|video conferenc|projector|audio.?visual', 'Meeting Room or AV', 48, true),
    ('topic', 'status of (my|the)? ?(ticket|request|order)|check.{0,30}status', 'Ticket or Request Status', 49, true),
    ('topic', 'write.?off|inventory|\basset\b', 'Inventory or Asset', 50, true),
    ('topic', 'connect.{0,40}network|network.{0,40}connect|internet', 'Network Connectivity', 51, true),
    ('app', 'power automate', 'Power Automate', 12, true),
    ('app', '\bintune\b', 'Intune', 13, true),
    ('app', 'vmware', 'VMware', 14, true),
    ('app', 'sql server', 'SQL Server', 15, true),
    ('app', 'tableau', 'Tableau', 16, true),
    ('app', 'power\s*bi\b', 'Power BI', 17, true),
    ('app', 'visual studio code|vs\s*code', 'Visual Studio Code', 18, true),
    ('app', 'visual studio', 'Visual Studio', 19, true),
    ('app', '\bpython\b', 'Python', 20, true),
    ('app', '\bdocker\b', 'Docker', 21, true),
    ('app', '\bgitlab\b', 'GitLab', 22, true),
    ('app', '\bgithub\b', 'GitHub', 23, true),
    ('app', '\bjava\b', 'Java', 24, true),
    ('app', 'acrobat|adobe (reader|standard|pro)', 'Adobe Acrobat', 25, true),
    ('app', 'photoshop', 'Adobe Photoshop', 26, true),
    ('app', '\badobe\b', 'Adobe', 27, true),
    ('app', '7\s*-?zip', '7-Zip', 28, true),
    ('app', '\bsap\b', 'SAP', 29, true),
    ('app', 'servicenow', 'ServiceNow', 30, true),
    ('app', '\bsccm\b|software cent(er|re)', 'SCCM/Software Center', 31, true),
    ('app', '\bteams\b', 'Microsoft Teams', 32, true),
    ('app', '\bslack\b', 'Slack', 33, true),
    ('app', 'sharepoint', 'SharePoint', 34, true),
    ('app', 'onedrive', 'OneDrive', 35, true),
    ('app', 'outlook', 'Outlook', 36, true),
    ('app', 'onenote', 'OneNote', 37, true),
    ('app', '\bvisio\b', 'Visio', 38, true),
    ('app', 'ms project|microsoft project', 'Microsoft Project', 39, true),
    ('app', 'powerpoint', 'PowerPoint', 40, true),
    ('app', '\bexcel\b', 'Excel', 41, true),
    ('app', '(ms|microsoft) word|\bword (document|file)', 'Word', 42, true),
    ('app', 'microsoft 365|\bm365\b|\bo365\b|office 365|(ms|microsoft) office', 'Microsoft Office', 43, true),
    ('app', '\bchrome\b', 'Google Chrome', 44, true),
    ('app', 'firefox', 'Firefox', 45, true),
    ('app', 'microsoft edge', 'Microsoft Edge', 46, true),
    ('app', '\bzoom\b', 'Zoom', 47, true),
    ('app', 'cumulative update|windows update|microsoft update', 'Windows Update', 48, true),
    ('app', '\bwindows\b', 'Windows', 49, true),
    ('app', 'crowdstrike', 'CrowdStrike', 11, true),
    ('app', 'symantec', 'Symantec Endpoint Protection', 10, true);
end
$servie$;
