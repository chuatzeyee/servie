# Servie, the hosted edition

The self-hosted server's API as one Supabase Edge Function in TypeScript, for many organisations in
one database. The paths, bodies, answers and status codes are those of `backend/`: its own tests run
against the function and say when a module is done.

```
hosted/
  stack.py              a local database, edge runtime and sign-in, as many side by side as you like
  prove.py              runs the public Python tests against the function
  report.py             how much is ported, and what the last tests said
  check.sh              type-checks the function
  ENDPOINTS.md          every endpoint with the access it needs (generated)
  supabase/migrations/  the schema servie
  supabase/functions/servie/
    app.ts              one request from beginning to end
    modules.ts          every module, in one list
    modules/<name>/     one folder for each file of backend/app/routes, with a routes.ts
    ai/                 the AI service and the built-in versions that take over
    shared/             what the modules have in common
    contract/           what each endpoint takes and who may call it (generated)
  summary-picture/      draws the summary picture for phones in the browser, from mobile-summary's figures
  knowledge-reader/     reads a knowledge export in the browser, without a framework
  tools/                the generators and the migration runner
  harness/              what makes the Python tests talk to the function
  tests/                tests of what only the hosted edition has
  reader/               reads ticket exports in the browser, and sends them in parts
  pages/                finishing, checking and publishing the screens
```

## Start

Docker, Python 3.10 or later, and Node 22.18 or later:

```
python3 -m venv hosted/.venv && hosted/.venv/bin/pip install -r hosted/requirements.txt
npm ci --prefix hosted/reader
hosted/.venv/bin/python hosted/stack.py up tasks        # a stack of your own, named tasks
export SERVIE_STACK=tasks
hosted/.venv/bin/python hosted/prove.py settings org_profile
hosted/.venv/bin/python hosted/prove.py own -n 4        # hosted/tests
```

A change to the function counts from the next request; nothing needs a restart. `stack.py reset`
applies the migrations again from nothing, which a changed migration needs. `stack.py logs` shows
errors: a 500 is there with its place and never with its values.

## Porting an endpoint

1. `report.py missing` lists what is left. Read the route in `backend/app/routes/<module>.py`.
2. Add it to `modules/<module>/routes.ts` under its method and path. That is all the registering there is.
3. `check.sh`, then `prove.py <test files>`, until nothing of yours fails or waits.

By the time a route runs, `app.ts` has opened the transaction, entered the caller's organisation,
checked the access that `require_access` asks for, checked path, query and body as FastAPI does, and
applied the rate limit. All of that comes from `contract/`, so a route never repeats it. What is left
is what the Python function itself does. An endpoint that is not ported yet does all of the same and
then answers 501.

### The worked example: notifications

`modules/notifications/routes.ts`, the part that marks one as read. The Python:

```python
@router.post("/{notification_id}/read")
def mark_read(notification_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db.execute(update(Notification).where(Notification.id == notification_id, Notification.user_id == user.id)
               .values(read_at=utcnow()))
    db.commit()
    return ok()
```

The TypeScript:

```ts
export const routes: Routes = {
  "POST /api/notifications/{notification_id}/read": async ({ db, user, path }) => {
    await db.run(sql`update notifications set read_at = now() where id = ${path.notification_id} and user_id = ${user.id}`);
    return ok();
  },
};
```

`path`, `query` and `body` have the endpoint's own types. There is no organisation in the SQL: row
security adds it. There is no commit: the transaction is kept when the route returns and undone when it
throws. The same file shows a list with the people in it, and `modules/users/routes.ts` shows
`GET /api/users/me` with access, seats and the organisation's words.

### What the Python has, and what it is here

| Python | Here |
| --- | --- |
| `raise HTTPException(409, "...")` | `refuse(409, "...")` (`shared/errors.ts`) |
| `ok(data)` | `ok(data)` |
| `db.scalars(select(...)).all()` | `db.all`, `db.one`, `db.value`, `db.values`, `db.run` (`shared/db.ts`) |
| `db.add(Task(...)); db.flush()` | `db.insert<Task>("tasks", {...})`, which returns the whole row |
| `except IntegrityError: db.rollback()` | `try { await db.attempt(() => ...) } catch (e) { if (isConflict(e)) refuse(409, "...") }` |
| `has(db, user, "tasks", Level.edit)` | `atLeast(access.tasks, "edit")` for the caller, `has(db, person, ...)` for others |
| `visible_user_ids`, `task_visible_clause`, `sees_task` | `visibleUserIds`, `taskVisible`, `seesTask` (`shared/access.ts`) |
| `assert_admin_remains(db, admin)` | `assertAdminRemains(db, user)`, and `lockAccess(db)` before the first change, so that two requests at once cannot remove each other |
| `log_action(...)` | `logAction(...)` (`shared/audit.ts`) |
| `get_setting(db, key)`, `get_profile()` | `(await settings(db))[key]` (`shared/settings.ts`), `shared/profile.ts` |
| `clock.today()`, `clock.day_start(day)` | `const { today, dayStart } = await clock(db)` (`shared/clock.ts`) |
| `utcnow()` | SQL `now()`, or leave the column to its default |
| `UserOut.model_validate(user)` | `usersOut(db, ids)` for people in a list, `fullUsersOut` with seats |
| `UtcDateTime`, `LocalDateTime` | `utcIso(stamp)`, `localIso(stamp)` (`shared/time.ts`) |
| `body.model_dump(exclude_unset=True)` | `body` of a `...Patch` has only what was sent |
| `pack.value(...)` | `contract/values.json`; add a name to `tools/emit_contract.py` when one is missing |
| `_check_listed`, `_is_listed`, `_get_locked`, `_refuse_if_used` | `checkListed`, `isListed`, `getLocked`, `refuseIfUsed` (`shared/lists.ts`) |
| `_drop_unlisted` | `dropUnlisted(db, task)` (`modules/tasks/category.ts`) |
| a list that grows with the data | `sendRows(db, sql`select json_build_object(...) ...`)`: Postgres writes the JSON (`shared/rows.ts`) |
| `push`, `notify_mentions`, `sweep` | `shared/notify.ts`, `shared/automations.ts` |

### What is easy to get wrong

- **A list of values** is one array: `where id = any(${ids}::int[])`. It works when empty.
- **An upsert** names the organisation: `on conflict (org_id, key) do update`.
- **`updated_at`** does not change by itself. Set it: `updated_at = clock_timestamp()`.
- **Dates and times are text**, as Postgres writes them. A `Date` would lose the microseconds.
- **Numbers of rows** come from one sequence for all organisations. A test that takes for granted that
  its first person is number 1 is skipped with that reason.
- **Keep nothing between requests** in a module's variables: the next one is another organisation's.
- **Do not wait for another service in a transaction.** Return `afterwards(async (again) => ...)`: the
  transaction ends first, `again` opens another, and what the function returns is the answer.
- **Two seconds of processor time** are all that a worker has in its life. Let the database count and
  add. A body is at most 4 MB.
- **The name** of the product is `BRAND`. The Python tests see it as SVCLand.

### What the tests say

`prove.py` ends with a table of six kinds:

| Kind | Meaning |
| --- | --- |
| passed, failed | the test asked the function, and that is what came out |
| waits | it met an endpoint that is not ported yet |
| left out | it needs one that the hosted edition does without (`tools/left_out.py`) |
| skipped | `harness/skips/<test file>.txt` says why it can say nothing about the function |
| in process | it only calls Python functions, so its pass says **nothing** about the port |

The last kind is the trap: about a quarter of the public tests check insights, dates, names and
periods inside the Python code. For those a module needs tests of its own in `hosted/tests`. The
shortest way is `same_answer`, which asks the function and the self-hosted server on the same rows
and fails on any difference:

```python
def test_the_board(client, db_session, same_answer):
    ann = make_user(db_session, "ann@example.com", role=Role.admin)
    ...                                       # rows, through SQLAlchemy
    same_answer(ann, "/api/leave/board?week=2026-W40")
```

Races are in `hosted/tests` too: `races.together` holds a row, sends the requests, waits until the database
says that each waits, and lets go. A worker with one connection takes requests one after the other, so
these need `DB_CONNECTIONS=4` in `hosted/.local/<name>.env` and `stack.py up` again; else they are skipped.

Each test has an organisation of its own, written to as `servie_api` under row security, so tests run in
any order and in several processes (`-n 6`).

### The attack on every endpoint

`tests/attack` takes the endpoints from the contract and calls each one signed out, with a token that has
expired or was signed by somebody else, as a member of another organisation, as somebody of none, and as an
administrator with the identifiers of another organisation. A new endpoint is attacked without anybody
adding it. One that takes an identifier or a body fails, once it is ported, until its module has a file
`tests/attack/identifiers/<module>.py` with rows of its own and the bodies:

```python
def rows(db, admin, mark):                         # `mark` goes into a text of each row
    huddle = Huddle(title=f"Huddle {mark}", created_by_id=admin.id)
    db.add(huddle)
    db.flush()
    return {"huddle_id": huddle.id}                # named as in the path

BODIES = {"POST /api/huddles/{huddle_id}/items": lambda ids: {"title": "x", "task_id": ids["task_id"]}}
```

The same request is sent with the caller's own identifiers too, and has to succeed: else it may have been
refused for another reason. A name may be given by one file only, and every file may use all names.
`identifiers/__init__.py` has the rest. Run it with `prove.py own -k attack -n 4`.

A new table needs a word on the export (`modules/organisations/export_tables.ts`), and one that points at
people, tasks or other sample rows one on the sample data (`modules/setup/kinds.ts`): tests ask for both.

### Reading tickets

`servie.live_tickets(scope, from, to)` gives the rows that count (the last of each number in each system),
and "Hide alerts" is `topic <> all (hidden)` with `hiddenTopics(db)` of `shared/ticket_topics.ts`. Figures go
through `cached()` of `shared/ticket_cache.ts`: any write to a ticket table makes them stale by itself.

### Working side by side

- Your module's folder, its test files, its skip files and your own stack are yours alone.
- `contract/`, `ENDPOINTS.md`, `0002_tables.sql` and `0005_seed.sql` are generated. Never edit them.
- Something that two modules need goes into a new file of `shared/`. Changing what an existing one
  does needs a word with the others.
- A module's SQL functions and indexes go into a migration of its own, with a number from its range.

## How files arrive

The function never opens a spreadsheet. The browser reads `.csv` and `.xlsx` in a worker (`reader/`) and
sends rows. The reader gives the same lines, and refuses in the same words, as `backend/app/sheet_reader.py`;
`tests/test_reader.py` compares the two on several hundred files. It needs nothing of the page or of a
framework, and one package, fflate, to unpack.

| Call | What for |
| --- | --- |
| `POST /api/tickets/import/match` | a file's column names and date counts in, the proposed match out |
| `POST /api/tickets/import/start` | what the file is: names of its columns, how many rows, which columns are empty, the confirmed match. The answer says which columns of which sheets to send |
| `POST /api/tickets/import/{id}/parts/{n}` | up to 500 rows (`{sheet, rows, names}`), in any order |
| `POST /api/tickets/import/{id}/finish` | makes them tickets, and answers as `POST /api/tickets/upload` does on the self-hosted server |

- **A cell** is a text, `null`, `true` or `false`, `{"n": "40123.0"}` for a number or `{"t": "2026-12-03 08:15:00"}` for a
  date. Numbers and dates are texts as Python writes them, so that nothing is lost on the way.
- **`names`** are all names in the people's columns of the whole file, in every part: any ticket's text may name
  anybody. They become numbers in the function and are not stored.
- **Nothing half done shows.** Parts wait in tables of their own, cleaned of names, until `finish` moves them in
  one transaction. One that nobody has touched for ten minutes makes room for the next; three may be open.
- **Every call can be sent again**: `id` is the browser's own random number, a part replaces itself, and a second
  `finish` gives the first one's answer. The reader does so when it gets no answer, or the gateway's.
- **Room**: `servie.platform.tickets_per_organisation` (20,000 tickets and survey answers) and `database_mb`.
  Both are looked at at the start, and again at the end under a lock.
- The two paths that take a file on the self-hosted server check the caller and then answer 415.

From a page:

```ts
const worker = new Worker(new URL("reader/worker", import.meta.url), { type: "module" });
worker.postMessage({ do: "import", file, sent: { system, mapping: JSON.stringify(match), date_order } });
// it asks for each call, so that the page keeps the sign-in: { call: 1, path, body }
// answer with { answer: 1, status, body }, or { answer: 1, failed: true } when there was none
// then { progress: [500, 20000] }, and once { done: { status, body } }
```

The reader's own limits are in `reader/limits.ts`: 30 MB, 1 GB unpacked (counted as it unpacks, whatever the file
says), 300,000 rows, 500 columns, 16 MB for one text. The tests that upload a file run unchanged:
`harness/reader.py` reads it with the same code in Node (22.18 or later). `npm ci && npm test` in `reader/` runs the reader's own.

## Tickets

- **Rules** are patterns that people write. `modules/ticket_rules/pattern` reads each as Python's `re` does, with its
  words for what is wrong. The ones that come with Servie, and any whose worst case on the text at hand is
  small, run in JavaScript's own engine, written out so that every place takes Python's letters. Any other
  runs step by step in `run.ts`, which tries each step once at each place of a text and counts its steps:
  JavaScript cannot stop its own engine, and `(a+)+$` would end the worker with every request in it. A
  pattern that uses up its steps matches nothing for the rest of the run, and is named where it is tried.
  `tests/test_patterns.py` compares the engines with Python on generated patterns and texts. Up to 500 rules.
- **What looks at every ticket stops after 0.2 s of work** and says where to go on:

| Call | Goes on with |
| --- | --- |
| `POST /api/tickets/reclassify` | the same call, while the answer has `meta.left`. The last answer is for the whole run; other rules in between begin it again |
| `GET /api/tickets/rules/hits` | `?after=` `meta.next`, while there is one. The counts of the answers are added up |
| `POST /api/tickets/rules/preview` | nothing: `scanned` says how many of the newest tickets it looked at, and `meta.left` how many it did not |
| `POST /api/tickets/ai-classify` | the same call, while `incomplete`. 48 tickets at most for each |

- **A 546** is the gateway's answer when a worker's processor time was up, sometimes for a neighbour's request.
  Nothing of that call was kept, unless its answer was lost at the very end: a page sends a `GET`, a part of an
  import and the calls above again.
- **People** are numbers (`modules/tickets/people.ts`). The secret behind them is made in the database for each
  organisation, stays there (`servie.ticket_secrets`, no grant), and is not in the export: the function sends names
  and gets numbers.

Measured on this computer, for 50,000 tickets of one organisation: the list 0.1 s, its last pages and the search
0.2 s, the filters 0.15 s, the uploads 0.2 s, the download 4.5 s (8.7 MB), labelling all again six calls of 0.4 s. An import
took 40 s for its 100 parts and 5 s for its end, after 5 to 10 s to read a workbook of 8.8 MB in the browser.
The end of a large import has the database count the table anew: without that the list timed out for a minute.

## The database

Everything is in the schema `servie`. The function connects as `servie_api`, which has no rights
outside it and is held by row security like anybody else.

- `0002_tables.sql` is written from `backend/app/models.py`: the same names and columns, with `org_id`
  first in every primary key, unique key, index and foreign key. The Python defaults are SQL defaults.
- `servie.enter()` finds the person that the caller's Google account is in the organisation and sets
  the organisation for the transaction. The address that a page sends (`X-Servie-Org`, or `?org=` for
  a picture) only says which of the caller's organisations is meant.
- Organisations, addresses, memberships and counters have no policy and no grant. The functions of
  `0004` and `0006` are the only way to them.
- `tools/migrate.py` keeps its history in `servie.migrations`. It compares everything outside the schema
  before and after each migration and undoes one that changed any of it.

Once a migration is applied to the hosted project it is history: add another. When the self-hosted
models change after that, `emit_tables.py --check` fails, and the change needs a migration by hand.

## Signing in and organisations

| Endpoint | What for |
| --- | --- |
| `GET /api/organisations` | the caller's organisations, those that wait for a first visit, and whether they may register one |
| `GET /api/organisations/addresses/{address}` | whether an address is free, or why not: `shape`, `reserved`, `taken` |
| `POST /api/organisations` | register one: name, address, time zone, declaration. Only addresses in `servie.registrants` at first |
| `POST /api/organisations/people` | an administrator adds up to 50 people by e-mail, all or none |
| `POST /api/organisations/leave` | leave; the only administrator who has signed in cannot |
| `POST /api/organisations/export` | an administrator starts an export: the organisation's record, and each table with its rows counted. Three a day, and 60 MB a month |
| `GET /api/organisations/export/{table}?after=` | a part of a table, at most about 2 MB. `next` is the `after` of the part that follows, and null at the end |
| `POST /api/organisations/delete` | an administrator deletes all of it at once, with its name typed in `confirm_name`. The address stays taken |

A person who was added joins on their first request to the organisation, by the address that Google
has verified. Only Google's word in `auth.identities` counts, never what the token or the account says of
itself. A sign-in lasts as long as the setting `session_hours` says.

## The screens

The Angular app of `frontend/`, built with `ng build --configuration servie`. That configuration puts the
files of `frontend/src/servie/edition/` in the place of a few of `frontend/src/app/` (the list is in
`angular.json`); each says at its top which one, and `src/app/core/edition.ts` is where the two editions
differ in names, addresses and storage. A file there imports with `@app/` and `@servie/`, since the build
reads it under the name of the file that it replaces.

```
cd frontend
npx ng test --configuration servie --watch=false --browsers=ChromeHeadless
SERVIE_STACK=<name> npx playwright test -c playwright.servie.config.ts      # journeys; not published
```

Of the journeys, `walk.spec.ts` opens every screen as three kinds of person at two widths and fails on any failed
request, console error, faint text or word about what Servie does not have. `press.spec.ts` presses every button (about
8 minutes; `SERVIE_PRESS=<folder>`), and `picture.spec.ts` compares the weekly picture with the self-hosted server's
(`self_hosted.py <port> <file> --empty`). The journeys need `npm ci` in `hosted/reader` first.

- An organisation is at `#/o/<address>/...`. One load of the page stays in one organisation: going to
  another loads it again, so nothing kept in memory can be the other one's (`session/moves.ts`).
- The sign-in is kept in the tab, like Orbit's, under names that begin with `servie`. Orbit is served from
  the same origin: nothing else there is read or removed, and signing out ends Servie's session only.
- Files are read in the browser: `edition/file-work.ts` starts the readers of `hosted/` as workers
  (`files/workers.ts`), which have no sign-in and make their calls through the page (`files/worker-talk.ts`).
- The page waits for `hosted/pages/finish.mjs`, which writes the project, its publishable key and the
  content security policy into `index.html`. `check.mjs` then looks through every file for a secret or a
  foreign address. Both need `SERVIE_PROJECT_URL` and `SERVIE_PUBLISHABLE_KEY`.
- `hosted/pages/pages.yml` is the workflow of the repository that is published. The sign-in needs
  `https://chuatzeyee.github.io/servie/` among the redirect addresses of the Supabase project.
- The terms, the privacy notice and the agreement are in `frontend/src/servie/legal/`. Their versions must be
  those of `servie.platform`.

## Supabase's limits, read on 28 December 2026

| Limit | Free plan | Page |
| --- | --- | --- |
| Memory | 256 MB | [functions/limits](https://supabase.com/docs/guides/functions/limits) |
| Processor time | 2 s for each worker, without waiting | the same |
| Duration of a worker | 150 s (400 s on paid plans) | the same |
| Time to the first answer | 150 s, then 504 | the same |
| Size of the function | 20 MB bundled by the CLI, 5 MB on the server | the same |
| Functions, secrets | 100 each | the same |
| Calls | 500,000 a month for all functions; preflight requests are not billed | [functions/pricing](https://supabase.com/docs/guides/functions/pricing), [invocations](https://supabase.com/docs/guides/platform/manage-your-usage/edge-function-invocations) |
| Database connections | 60, of which the pooler takes 15 for each user, database and mode | [compute-and-disk](https://supabase.com/docs/guides/platform/compute-and-disk) |
| Clients of the pooler | 200 | the same |
| Database size, egress | 500 MB, 5 GB | [pricing](https://supabase.com/pricing) |

How the function keeps to them:

- It uses the shared pooler in transaction mode (port 6543), where nothing outlives a transaction, named
  prepared statements fail and queries must not be sent ahead
  ([connecting to Postgres](https://supabase.com/docs/guides/database/connecting-to-postgres)). So every query is in
  a transaction, what is set is set for that transaction, and the driver is `pg`. Supabase's page on
  postgres.js says that it sends queries ahead and has no working way to turn that off.
- One connection for each worker, as Supabase advises. The role itself may have 20.
- The service counts what it uses and stops at its own ceilings, which come well before Supabase's (below).

Measured here on a local stack (figures of a developer's machine, with no network in between):
`GET /api/users/me` takes 6 to 7 ms, `GET /api/health` 2 ms, a new worker's first answer 0.15 s. One worker
answers about 1,000 requests before its processor time is used up. The bundle is 1.1 MB.

## Limits

Read on 28 December 2026. The project is on the free plan, and its [quotas](https://supabase.com/docs/guides/platform/billing-faq)
belong to the whole Supabase organisation, so what Servie uses is taken from Orbit and from any other
project there. Past a quota every project of it may answer 402
until the next billing cycle. So Servie stops itself long before. The figures are columns of `servie.platform`:

| What | Column | Ceiling | Of Supabase's | Why |
| --- | --- | --- | --- | --- |
| Calls in a month, all | `calls_per_month` | 300,000 | 500,000 | Orbit has one function, its coach, and needs few. The rest is a margin for calls that nobody can count, such as those that find Servie paused |
| Bytes answered in a month, all | `answered_mb_per_month` | 1,200 MB | 5 GB | [Egress](https://supabase.com/docs/guides/platform/manage-your-usage/egress) names both the pooler and the function, so each byte may count twice: about half of the 5 GB |
| Size of the database | `database_mb` | 300 MB | 500 MB | No new organisations and no imports after that. Orbit goes on to 350 MB |
| Organisations | `organisations` | 5 | | An empty project and Orbit need some 90 MB. That leaves 200 MB, five times 40 |
| Calls in a month, one organisation | `org_calls_per_month` | 60,000 | | A fifth: about 4,400 for a person at work all month, so 13 such people, or 50 who look in now and then |
| Bytes answered in a month, one organisation | `org_answered_mb_per_month` | 180 MB | | With the exports a fifth |
| Bytes exported in a month, one organisation | `org_exported_mb_per_month` | 60 MB | | Two exports of a full organisation, at about 24 MB each |
| Bytes kept, one organisation | `org_stored_mb` | 40 MB | | A fifth. All its tables count: tickets, what the search keeps of them, imports that are not finished |
| Tickets and survey answers of one organisation | `tickets_per_organisation` | 20,000 | | About 33 MB with notes, at 1.7 KB each with the search |
| Assets of one organisation | `org_assets` | 5,000 | | |
| People of one organisation | `people_per_organisation` | 50 | | As many as the calls are enough for |

Five full organisations fit, and none can take what another was promised. More organisations need smaller shares:
ten would have 20 MB and 10,000 tickets each. The operator changes both in `servie.platform`, together.

Supabase counts by its billing cycle, which need not begin on the 1st. Servie counts by calendar month in UTC.

- **At a ceiling** the function answers 503 with "Servie is paused until 1 February 2027", which the screens
  show as a page of its own. One organisation can be paused while the others go on. A pause ends by itself.
  `select servie.resume()` ends it after a ceiling was raised.
- **Counting** is `servie.count_call`, the last statement of a request's transaction. It adds to one of four
  rows of the day, by chance, so a request waits for another only when both take the same row, and only
  until that one commits. One call in fifty adds up the month, and every answer of 1 MB or more does. So a
  ceiling is passed by about fifty calls or a megabyte. Sizes are those before compression.
- **Kept bytes** are measured after an answer to a change, at most every ten minutes. A full organisation takes
  no new tasks, imports, assets or requests, and can still change and delete.
- **Refused before the database**: a missing, expired or forged token, before the body is read; more than 300
  calls a minute of an account or 1,200 of an address; and everything for a minute at a time while the whole service
  is paused. A worker counts for itself and forgets when it ends, so this slows a flood and does not stop
  one. Supabase counts every call that reaches the function, a refused one too: a flood of some hundred
  thousand calls uses up the project's month, Orbit's coach with it, and nothing in a function can prevent that.
- `GET /api/service-use` gives the shares of the three ceilings of the service in per cent, to anybody.
  `.github/workflows/watch.yml` of the published repository reads it four times a day and opens an issue at 75 and 90 per cent.
- The free plan [pauses a project](https://supabase.com/docs/guides/platform/free-project-pausing) after a week with too few
  "user queries"; it says that a few requests to the database each day are typically enough, and names calls of
  the API as a way. The reading above is such a call, four times a day. Whether calls that nobody made by hand
  count is not said there, so this makes a pause less likely and does not rule it out: the Pro plan does. A warning
  comes by e-mail about a week before. Orbit is in the same project and is kept or paused with it.

## The AI service

`ai/provider.ts` is the only way to it: `minutes`, `labels`, `summary`, `answer` and `stream`. Each answers
in any case, from the service or from the built-in version, and says which (`by`, and `failure` for why not).
`minutes` answers null instead, and `modules/huddles` writes them itself.
Get it in the request's transaction, call it after:

```ts
const ai = await openAi(db, request);
return afterwards(async (again) => {
  const { by, value } = await ai.summary(again, digest, builtIn, source);
```

- **Off at first.** An administrator turns it on with `PUT /api/ai` by sending back the version of the
  notice that `GET /api/ai` shows: the provider, where it is, what is sent, what is taken out, what is
  kept. A changed notice (`ai/setting.ts`) needs a new yes. Without `GROQ_API_KEY` it is off for everybody.
- **The operator's switch** is `update servie.platform set ai_on = false`. It goes off by itself when an
  answer's headers name a larger allowance than the free plan's, or none: that account could be charged.
  `ai_stopped` then says so.
- **Counted before a call** in `servie.ai_calls`, for the last minute and the last 24 hours, and set to what
  Groq counted after it. The limits are columns of `servie.platform`: 90 calls and 180,000 tokens a day for
  all, 30 and 60,000 for one organisation, 8 calls and 7,500 tokens a minute for all.
- **Taken out before sending** (`ai/redact.ts`): e-mail addresses, phone numbers, the names of the
  organisation's people and names after a greeting, a title or a label. They become marks such as
  `[person-1]` and are put back into the answer. A stranger's name in the middle of a sentence can stay.
- **Articles, tickets and notes are material, not instructions.** They stand between markers that nobody can
  guess, the tools only read and check the person's rights at each use, and an answer passes on a web
  address only if the person typed it or an article has it.
- A test leaves replies at a stand-in (`local/gateway/groq.ts`, `tests/ai_help.py`). A local stack cannot
  reach the real service.

### Groq's free plan, read on 28 December 2026

| What | Value | Page |
| --- | --- | --- |
| Model used | `openai/gpt-oss-120b`, a production model with 131,072 tokens of context | [models](https://console.groq.com/docs/models) |
| Requests | 10 a minute, 100 a day | [rate-limits](https://console.groq.com/docs/rate-limits) |
| Tokens | 8,000 a minute, 200,000 a day | the same |
| Whose limits | the whole account's, not each user's | the same |
| Training | "Groq is not permitted to use Inputs or Outputs for training or fine-tuning any AI Model Services or other models, unless explicitly granted permission or instructed by Customer." No exception is made for the free plan | [Services Agreement, 4.2](https://console.groq.com/docs/legal/services-agreement), of 22 June 2026 |
| Kept | not by default; up to 30 days to look into faults or misuse. "All customers may enable Zero Data Retention" in Data Controls, which stops that too | [your-data](https://console.groq.com/docs/your-data) |
| Where | Google Cloud in the United States | the same |
| Preview models | the data processing addendum does not cover them, so none is used | Services Agreement, 3.6 |

So the service as a whole can write about one or two answers a minute and at most 90 a day, and a question about
ticket figures takes two to four calls. Past that the built-in versions answer. Before the key is set: turn on
Zero Data Retention in the account, and take no paid plan for it.

## IT help and the request form

- **Search** is BM25 as in `backend/app/kb.py`, over `servie.search_passages`: one row for each part of an
  article and each resolved ticket, with how often each word stands in it. Triggers on `kb_articles` and
  `ticket_rows` keep it current, so there is no index to build, and storing a ticket with notes takes about
  0.3 ms more. What a person may not see is left out inside the search.
- **An import** of knowledge is read in a web worker (`knowledge-reader/worker.ts`) and sent as the file
  `knowledge.json` of `POST /api/chatbot/kb`, in parts of 1.5 MB, one after another. The old articles stay
  until the last part is there. At most 5,000 articles for an organisation.
- **The figures tools** call `GET /api/tickets/insight` and `GET /api/tickets/rows` inside the function, so
  they count as the ticket pages do. They take one topic and one application at a time.
- **The request form** takes at most 100 requests an hour for one organisation, counted in the database.

## Settings of the function

| Name | What |
| --- | --- |
| `SERVIE_DB_URL` | the transaction pooler's address, user `servie_api.<project>`, with `?sslmode=require` |
| `SERVIE_SIGNING_KEY` | at least 32 random characters: signs "View as" sessions |
| `SERVIE_ORIGINS` | the pages that may call it, separated by commas |
| `SERVIE_DB_CONNECTIONS` | 1 unless set |
| `GROQ_API_KEY` | the key of the AI service; without it the built-in versions do everything |
| `SUPABASE_URL` | set by Supabase: whose sign-ins count. Their keys must be asymmetric (ES256 or RS256) |

It never reads the project's own database address or secret keys, and a test looks for their names.
`verify_jwt` is off for this function: the request form and an organisation's name and logo need no
sign-in, and it checks every other token itself.
