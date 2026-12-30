# Servie

Servie is a web application for IT service teams, at <https://chuatzeyee.github.io/servie/>. You and your teammates sign in with Google, and you get:

- **Tickets**: import an export from the ticket system you already have, then explore it, see trends and make reports
- **Tasks**: a board, a timeline, a table and each person's workload
- **Inventory and stocktake**: assets, storage rooms, keys and loans
- **Huddles, leave and requests**
- **IT help**: a chatbot that answers from your knowledge articles

Servie does not create or change tickets in your ticket system. It works with what you import.

## Who can use it

Servie is for organisations in Singapore. For now, you need an invitation to register yours. It is free, it is run by one person, and it has [limits](hosted/README.md#limits). You can read the terms, the privacy notice and the data processing agreement on the site.

If you need a promise of availability, or want your data on your own server, use [SVCLand](https://github.com/chuatzeyee/svcland). It is the same application, and you run it yourself with Docker.

## How it is made

| Folder | What |
| --- | --- |
| `frontend/src/app/` | The screens, in Angular. SVCLand has the same ones |
| `frontend/src/servie/` | What is Servie's own: the look, signing in, organisations, the terms |
| `hosted/` | The API as one Supabase Edge Function, its database and its tests |
| `backend/` | SVCLand's server in Python. Servie does not run it: its tests say what the function has to answer |

When you import a file, your browser reads it. Every row in the database belongs to one organisation, and the database itself keeps organisations apart (row security). [hosted/README.md](hosted/README.md) explains the function, and how you can run all of it on your own computer with Docker.

## Run the tests

You need Docker, Python 3.10 or later and Node.js 24:

```sh
python3 -m venv hosted/.venv
hosted/.venv/bin/pip install -r hosted/requirements.txt
npm ci --prefix hosted/reader
hosted/.venv/bin/python hosted/stack.py up
hosted/check.sh
hosted/.venv/bin/python hosted/prove.py -n 4
hosted/.venv/bin/python hosted/prove.py own -n 4
hosted/.venv/bin/python hosted/stack.py down
```

For the screens, you need Node.js 24 and Chrome:

```sh
cd frontend
npm ci
npm ci --prefix ../hosted/reader
npx ng test --configuration servie --watch=false --browsers=ChromeHeadless
```

## Licence

[MIT](LICENSE). Fonts, icons and the names of other products are in [NOTICE.md](NOTICE.md). The licence covers the code. It does not cover the name Servie or its mark.
