# Endpoints

Written by `hosted/tools/emit_contract.py` from the self-hosted server. Which of them are ported so
far is not here but in `hosted/report.py`, so that nobody edits this file.

Access is a module and the least level that is enough. "Signed in" is anybody in the organisation:
what they see may still depend on their access. "Public" needs no sign-in.

## access

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/access/modules` | admin: manage |  |  |
| GET | `/api/access/profiles` | admin: manage |  |  |
| POST | `/api/access/profiles` | admin: manage |  |  |
| PATCH | `/api/access/profiles/{profile_id}` | admin: manage |  |  |
| DELETE | `/api/access/profiles/{profile_id}` | admin: manage |  |  |
| PUT | `/api/access/users/{user_id}/profile` | admin: manage |  |  |
| GET | `/api/access/users/{user_id}` | admin: manage |  |  |
| PUT | `/api/access/users/{user_id}/overrides` | admin: manage |  |  |
| POST | `/api/access/view-as/end` | admin: manage |  |  |
| POST | `/api/access/view-as/{user_id}` | admin: manage |  |  |
| GET | `/api/access/history` | admin: manage |  |  |

## activity

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/activity` | admin: manage |  |  |

## auth

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| POST | `/api/auth/register` | Public | 10/minute | Left out. People sign in with Google: there are no passwords |
| POST | `/api/auth/login` | Public | 20/minute | Left out. People sign in with Google: there are no passwords |

## chatbot

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/chatbot/status` | ask: view | 60/minute |  |
| POST | `/api/chatbot/kb` | ask: manage | 10/minute |  |
| POST | `/api/chatbot/ask` | ask: edit | 20/minute |  |
| POST | `/api/chatbot/ask/stream` | ask: edit | 20/minute |  |
| POST | `/api/chatbot/feedback` | ask: edit | 60/minute |  |
| GET | `/api/chatbot/insights` | ask: manage | 30/minute |  |

## dashboard

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/dashboard` | home: view |  |  |

## huddles

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/huddles` | huddles: view |  |  |
| POST | `/api/huddles` | huddles: manage |  |  |
| GET | `/api/huddles/{huddle_id}` | huddles: view |  |  |
| POST | `/api/huddles/{huddle_id}/items` | huddles: manage |  |  |
| POST | `/api/huddles/{huddle_id}/agenda/auto` | huddles: manage |  |  |
| POST | `/api/huddles/{huddle_id}/items/reorder` | huddles: manage |  |  |
| DELETE | `/api/huddles/{huddle_id}/items/{item_id}` | huddles: manage |  |  |
| POST | `/api/huddles/{huddle_id}/status` | huddles: manage |  |  |
| POST | `/api/huddles/{huddle_id}/minutes` | huddles: manage |  |  |
| GET | `/api/huddles/{huddle_id}/minutes` | huddles: view |  |  |
| GET | `/api/huddles/{huddle_id}/action-items` | huddles: view |  |  |
| POST | `/api/huddles/{huddle_id}/action-items` | huddles: manage |  |  |
| POST | `/api/huddles/action-items/{item_id}/to-task` | huddles: manage |  |  |

## intake

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| POST | `/api/intake` | Public | 5/minute |  |
| GET | `/api/intake` | requests: view |  |  |
| POST | `/api/intake/{request_id}/accept` | requests: edit |  |  |
| POST | `/api/intake/{request_id}/decline` | requests: edit |  |  |

## inventory

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/inventory/warehouses` | inventory: view |  |  |
| POST | `/api/inventory/warehouses` | inventory: manage |  |  |
| PATCH | `/api/inventory/warehouses/{warehouse_id}` | inventory: manage |  |  |
| DELETE | `/api/inventory/warehouses/{warehouse_id}` | inventory: manage |  |  |
| GET | `/api/inventory/templates` | inventory: view |  |  |
| POST | `/api/inventory/templates` | inventory: manage |  |  |
| PUT | `/api/inventory/templates/{template_id}` | inventory: manage |  |  |
| DELETE | `/api/inventory/templates/{template_id}` | inventory: manage |  |  |
| GET | `/api/inventory/assets` | inventory: view |  |  |
| GET | `/api/inventory/scan/{code:path}` | inventory: view |  |  |
| GET | `/api/inventory/assets/{asset_id}/movements` | inventory: view |  |  |
| POST | `/api/inventory/assets` | inventory: manage |  |  |
| POST | `/api/inventory/assets/from-template/{template_id}` | inventory: manage |  |  |
| PATCH | `/api/inventory/assets/{asset_id}` | inventory: manage |  |  |
| POST | `/api/inventory/assets/{asset_id}/stage` | stocktake: edit or inventory: manage |  |  |
| DELETE | `/api/inventory/assets/{asset_id}` | inventory: manage |  |  |
| GET | `/api/inventory/loans` | inventory: view |  |  |
| POST | `/api/inventory/loans` | inventory: manage |  |  |
| POST | `/api/inventory/loans/{loan_id}/return` | inventory: manage |  |  |

## keys

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/keys` | inventory: view |  |  |
| POST | `/api/keys` | inventory: manage |  |  |
| PUT | `/api/keys/{key_id}` | inventory: manage |  |  |
| DELETE | `/api/keys/{key_id}` | inventory: manage |  |  |
| POST | `/api/keys/{key_id}/issue` | inventory: manage |  |  |
| POST | `/api/keys/issues/{issue_id}/return` | inventory: manage |  |  |

## leave

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/leave` | leave: view |  |  |
| POST | `/api/leave` | leave: edit |  |  |
| PUT | `/api/leave/{entry_id}` | leave: edit |  |  |
| DELETE | `/api/leave/{entry_id}` | leave: edit |  |  |
| GET | `/api/leave/summary` | leave: view |  |  |
| GET | `/api/leave/board` | leave: view |  |  |

## main

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/health` | Public |  |  |

## notifications

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/notifications` | Signed in |  |  |
| POST | `/api/notifications/read-all` | Signed in |  |  |
| POST | `/api/notifications/{notification_id}/read` | Signed in |  |  |
| POST | `/api/notifications/sweep` | tasks: manage |  |  |

## org

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/org` | Signed in |  |  |
| POST | `/api/org/titles` | admin: manage |  |  |
| PATCH | `/api/org/titles/{title_id}` | admin: manage |  |  |
| DELETE | `/api/org/titles/{title_id}` | admin: manage |  |  |
| PUT | `/api/org/titles/order` | admin: manage |  |  |
| POST | `/api/org/teams` | admin: manage |  |  |
| PATCH | `/api/org/teams/{team_id}` | admin: manage |  |  |
| DELETE | `/api/org/teams/{team_id}` | admin: manage |  |  |
| POST | `/api/org/roles` | admin: manage |  |  |
| PATCH | `/api/org/roles/{role_id}` | admin: manage |  |  |
| DELETE | `/api/org/roles/{role_id}` | admin: manage |  |  |
| PUT | `/api/org/roles/{role_id}/members` | admin: manage |  |  |

## profile

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/profile` | Public | 240/minute |  |
| GET | `/api/profile/logo` | Public | 240/minute |  |
| PUT | `/api/profile/logo` | admin: manage | 20/minute |  |
| DELETE | `/api/profile/logo` | admin: manage | 20/minute |  |

## reference

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/reference` | Signed in |  |  |
| POST | `/api/reference/networks` | admin: manage |  |  |
| PATCH | `/api/reference/networks/{key}` | admin: manage |  |  |
| DELETE | `/api/reference/networks/{key}` | admin: manage |  |  |
| POST | `/api/reference/sites` | admin: manage |  |  |
| PATCH | `/api/reference/sites/{key}` | admin: manage |  |  |
| DELETE | `/api/reference/sites/{key}` | admin: manage |  |  |
| POST | `/api/reference/categories` | admin: manage |  |  |
| PATCH | `/api/reference/categories/{key}` | admin: manage |  |  |
| DELETE | `/api/reference/categories/{key}` | admin: manage |  |  |

## settings

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/settings` | admin: manage |  |  |
| PATCH | `/api/settings` | admin: manage |  |  |

## setup

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/setup` | Public | 240/minute | Left out. Registering an organisation takes the place of the setup code |
| POST | `/api/setup` | Public |  | Left out. Registering an organisation takes the place of the setup code |
| GET | `/api/setup/sample` | admin: manage |  |  |
| POST | `/api/setup/sample` | admin: manage |  |  |
| DELETE | `/api/setup/sample` | admin: manage |  |  |

## stocktake

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/stocktake/sessions` | stocktake: view |  |  |
| POST | `/api/stocktake/sessions` | stocktake: edit |  |  |
| POST | `/api/stocktake/sessions/{session_id}/sight` | stocktake: edit |  |  |
| GET | `/api/stocktake/sessions/{session_id}/variance` | stocktake: view |  |  |
| POST | `/api/stocktake/sessions/{session_id}/close` | stocktake: edit |  |  |

## tasks

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| POST | `/api/tasks` | tasks: edit |  |  |
| GET | `/api/tasks` | tasks: view |  |  |
| GET | `/api/tasks/tags` | tasks: view |  |  |
| GET | `/api/tasks/{task_id}` | tasks: view |  |  |
| PATCH | `/api/tasks/{task_id}` | tasks: edit |  |  |
| PATCH | `/api/tasks/{task_id}/status` | tasks: edit |  |  |
| DELETE | `/api/tasks/{task_id}` | tasks: edit |  |  |
| POST | `/api/tasks/{task_id}/comments` | tasks: edit |  |  |
| PUT | `/api/tasks/{task_id}/checklist` | tasks: edit |  |  |
| PUT | `/api/tasks/{task_id}/milestones` | tasks: edit |  |  |
| GET | `/api/tasks/{task_id}/dependencies` | tasks: view |  |  |
| POST | `/api/tasks/{task_id}/dependencies` | tasks: edit |  |  |
| DELETE | `/api/tasks/{task_id}/dependencies/{dependency_id}` | tasks: edit |  |  |
| GET | `/api/tasks/{task_id}/activity` | tasks: view |  |  |

## ticket_exclusions

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/tickets/exclusions` | tickets: view | 60/minute |  |
| GET | `/api/tickets/exclusions/topics` | tickets: view | 60/minute |  |
| PUT | `/api/tickets/exclusions` | tickets: manage | 30/minute |  |

## ticket_import

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/tickets/import/systems` | tickets: edit |  |  |
| POST | `/api/tickets/import/inspect` | tickets: edit |  |  |

## ticket_insight

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/tickets/insight` | tickets: view |  |  |
| POST | `/api/tickets/analyse` | tickets: edit |  |  |

## ticket_reports

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/tickets/report` | tickets: view |  |  |
| GET | `/api/tickets/mobile-summary` | tickets: view |  |  |
| GET | `/api/tickets/weekly-email` | tickets: view |  |  |

## ticket_rules

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/tickets/rules` | tickets: view |  |  |
| POST | `/api/tickets/rules` | tickets: manage |  |  |
| PUT | `/api/tickets/rules/{rule_id}` | tickets: manage |  |  |
| DELETE | `/api/tickets/rules/{rule_id}` | tickets: manage |  |  |
| GET | `/api/tickets/rules/hits` | tickets: view |  |  |
| POST | `/api/tickets/rules/preview` | tickets: manage |  |  |
| POST | `/api/tickets/rules/test` | tickets: edit |  |  |
| POST | `/api/tickets/reclassify` | tickets: manage |  |  |
| GET | `/api/tickets/quality` | tickets: view |  |  |
| GET | `/api/tickets/ai-classify/candidates` | tickets: manage |  |  |
| POST | `/api/tickets/ai-classify` | tickets: manage |  |  |

## tickets

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| POST | `/api/tickets/upload` | tickets: edit |  |  |
| GET | `/api/tickets/backfill` | tickets: view |  |  |
| DELETE | `/api/tickets/batches/{batch_id}` | tickets: manage |  |  |
| GET | `/api/tickets/sources` | tickets: view |  |  |
| POST | `/api/tickets/coverage/acks` | tickets: manage |  |  |
| DELETE | `/api/tickets/coverage/acks/{ack_id}` | tickets: manage |  |  |
| GET | `/api/tickets/rows` | tickets: view |  |  |
| GET | `/api/tickets/rows/{row_id}/explain` | tickets: view |  |  |
| GET | `/api/tickets/facets` | tickets: view |  |  |
| GET | `/api/tickets/download` | tickets: view |  |  |

## upload_keys

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/upload-keys` | admin: manage | 60/minute | Left out. No unattended uploads at first |
| POST | `/api/upload-keys` | admin: manage | 5/minute | Left out. No unattended uploads at first |
| GET | `/api/upload-keys/me` | Public | 30/minute | Left out. No unattended uploads at first |
| DELETE | `/api/upload-keys/{key_id}` | admin: manage | 30/minute | Left out. No unattended uploads at first |

## users

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/users/me` | Signed in |  |  |
| GET | `/api/users` | Signed in |  |  |
| POST | `/api/users/{user_id}/approve` | admin: manage |  |  |
| PATCH | `/api/users/{user_id}` | admin: manage |  |  |
| POST | `/api/users/{user_id}/reset-password` | admin: manage |  | Left out. People sign in with Google: there are no passwords |
| POST | `/api/users/me/change-password` | Signed in |  | Left out. People sign in with Google: there are no passwords |
| DELETE | `/api/users/{user_id}` | admin: manage |  |  |
| POST | `/api/users/{user_id}/disable` | admin: manage |  |  |

## workload

| Method | Path | Access | Limit | |
| --- | --- | --- | --- | --- |
| GET | `/api/workload` | workload: view |  |  |
