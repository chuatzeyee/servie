"""The AI provider that every module uses: its setting, its limits, what it sends and what happens when
the service does not answer. The service is a stand-in on this computer."""

from __future__ import annotations

import json
import threading

import psycopg
import pytest

from ai_help import NOTICE, Groq, probe, said, service
from harness.stack import Organisation, api_address, owner


@pytest.fixture()
def groq(organisation):
    with service():
        yield Groq(organisation)


def job(groq, organisation, do, *args, **more):
    return {"do": do, "args": args, "script": groq.id, "org": organisation.id, **more}


# ---------- the setting ----------


def test_off_until_an_administrator_agrees_to_the_notice(client, admin_headers, engineer_headers, organisation):
    before = client.get("/api/ai", headers=admin_headers).json()["data"]
    assert before["on"] is False and before["available"] is True and before["calls"] == 0
    assert before["notice"]["provider"] == "Groq" and before["notice"]["sent"] and before["notice"]["version"] == NOTICE
    assert client.get("/api/ai", headers=engineer_headers).status_code == 403
    assert client.put("/api/ai", json={"on": True, "notice": NOTICE}, headers=engineer_headers).status_code == 403
    for notice in ("", "2020-01-01"):
        assert client.put("/api/ai", json={"on": True, "notice": notice}, headers=admin_headers).status_code == 409
    assert client.put("/api/ai", json={"on": True, "notice": NOTICE}, headers=admin_headers).json()["data"]["on"] is True
    logged = owner().execute("select action, detail from servie.audit_logs where org_id = %s and action like 'ai_%%'", (organisation.id,)).fetchall()
    assert [(a, json.loads(d)["notice"]) for a, d in logged] == [("ai_on", NOTICE)]
    # not among the settings that others read, nor to be set with them
    assert "ai" not in client.get("/api/settings", headers=admin_headers).json()["data"]
    assert client.patch("/api/settings", json={"ai": NOTICE}, headers=admin_headers).status_code == 422
    assert client.put("/api/ai", json={"on": False}, headers=admin_headers).json()["data"]["on"] is False


def test_an_older_notice_is_no_yes_to_this_one(client, admin_headers, organisation):
    owner().execute("insert into servie.app_settings (org_id, key, value) values (%s, 'ai', '\"2020-01-01\"')", (organisation.id,))
    assert client.get("/api/ai", headers=admin_headers).json()["data"]["on"] is False


# ---------- the limits, counted in the database before a call ----------


@pytest.fixture()
def limits():
    """The database's own functions with other limits, undone at the end."""
    first, second = Organisation(), Organisation()
    with psycopg.connect(owner().info.dsn, password=owner().info.password) as db:
        def reserve(org, tokens=100):
            db.execute("select set_config('servie.org_id', %s, true)", (org.id,))
            return db.execute("select call, refusal from servie.reserve_ai(%s)", (tokens,)).fetchone()

        def allow(**values):
            db.execute("select 1 from servie.ai_turn for update")
            db.execute("delete from servie.ai_calls")
            every = {"ai_calls_per_minute": 100, "ai_tokens_per_minute": 10000, "ai_calls_per_day": 100, "ai_tokens_per_day": 100000,
                     "ai_org_calls_per_day": 100, "ai_org_tokens_per_day": 100000, **values}
            db.execute("update servie.platform set " + ", ".join(f"{k} = {v}" for k, v in every.items()))

        yield db, reserve, allow, first, second
        db.rollback()


def test_each_organisation_has_a_part_of_the_day_and_the_service_has_an_end(limits):
    db, reserve, allow, first, second = limits
    allow(ai_org_calls_per_day=2, ai_calls_per_day=3)
    assert [reserve(first)[1] for _ in range(3)] == [None, None, "organisation"]
    assert [reserve(second)[1] for _ in range(2)] == [None, "service"]
    allow(ai_org_tokens_per_day=250)
    assert [reserve(first)[1] for _ in range(3)] == [None, None, "organisation"] and reserve(second)[1] is None
    allow(ai_tokens_per_day=250)
    assert [reserve(first)[1], reserve(second)[1], reserve(first)[1]] == [None, None, "service"]


def test_the_minute_is_the_whole_service_s_and_what_was_used_long_ago_is_free_again(limits):
    db, reserve, allow, first, second = limits
    allow(ai_tokens_per_minute=250)
    assert [reserve(first)[1], reserve(second)[1], reserve(first)[1]] == [None, None, "minute"]
    db.execute("update servie.ai_calls set made_at = made_at - interval '61 seconds'")
    assert reserve(first)[1] is None
    allow(ai_calls_per_day=1)
    assert [reserve(first)[1], reserve(first)[1]] == [None, "service"]
    db.execute("update servie.ai_calls set made_at = made_at - interval '25 hours'")
    assert reserve(first)[1] is None


def test_a_call_is_settled_once_by_its_own_organisation(limits):
    db, reserve, allow, first, second = limits
    allow()
    call, _ = reserve(first, 5000)
    tokens = lambda: db.execute("select tokens from servie.ai_calls where id = %s", (call,)).fetchone()[0]
    settle = lambda org, n, not_free=False: (db.execute("select set_config('servie.org_id', %s, true)", (org.id,)),
                                             db.execute("select servie.settle_ai(%s, %s, %s)", (call, n, not_free)))
    settle(second, 1, True)
    assert tokens() == 5000 and db.execute("select ai_on from servie.platform").fetchone() == (True,)
    settle(first, 1200)
    settle(first, 1)
    assert tokens() == 1200
    call, _ = reserve(first)
    settle(first, 10, True)
    assert db.execute("select ai_on, ai_stopped is not null from servie.platform").fetchone() == (False, True)
    assert reserve(second)[1] == "off"


def test_calls_at_the_same_moment_do_not_pass_the_limit_together(organisation):
    with service(alone=True):
        owner().execute("update servie.platform set ai_org_calls_per_day = 5")
        try:
            answers = []

            def one():
                with psycopg.connect(api_address(organisation.id), autocommit=True) as db:
                    answers.append(db.execute("select refusal from servie.reserve_ai(10)").fetchone()[0])

            threads = [threading.Thread(target=one) for _ in range(12)]
            [t.start() for t in threads]
            [t.join() for t in threads]
        finally:
            owner().execute("update servie.platform set ai_org_calls_per_day = 1000")
    assert sorted(answers, key=str) == [None] * 5 + ["organisation"] * 7


def test_the_limits_as_they_are_installed_stay_under_the_free_plan():
    row = dict(owner().execute("select column_name, column_default from information_schema.columns where table_schema = 'servie' "
                               "and table_name = 'platform' and column_name like 'ai_%_per_%'").fetchall())
    assert int(row["ai_calls_per_minute"]) < 10 and int(row["ai_tokens_per_minute"]) < 8000
    assert int(row["ai_calls_per_day"]) < 100 and int(row["ai_tokens_per_day"]) < 200000


# ---------- what it writes, and what takes over ----------

NOTES = "Ana Lim: I will send the list to bo@example.com\nThe printer is done.\nAction: call 6555 1234 by June 3"


def test_minutes_labels_and_a_summary(groq, organisation):
    groq.replies(
        said(json.dumps({"minutes": "# Minutes\n[person-3] sends the list.", "actions": ["[person-3]: send the list to [email-1]", " "]})),
        said(json.dumps({"labels": [
            {"id": 1, "kind": "Issue", "topic": " VPN ", "application": "VPN client"}, {"id": 1, "kind": "Issue", "topic": "Twice", "application": ""},
            {"id": 9, "kind": "Issue", "topic": "Not asked for", "application": ""}, {"id": 2, "kind": "Issue", "topic": "", "application": ""},
            {"id": 3, "kind": "Issue", "topic": "Call [person-1]", "application": ""}]})),
        said("## Findings"))
    tickets = [{"id": 1, "description": "VPN is down. Dear Joe Tan, " + "x" * 900}, {"id": 2, "description": "b"}, {"id": 3, "description": "c"}]
    minutes, labels, summary = probe(
        job(groq, organisation, "minutes", NOTES, "Weekly"), job(groq, organisation, "labels", tickets, ["VPN"]),
        job(groq, organisation, "summary", "Total: 3", "built in", "walk-ups"))
    assert minutes == {"by": "groq", "value": {"model": "groq", "cleaned": "# Minutes\nAna Lim sends the list.", "actions": ["Ana Lim: send the list to bo@example.com"]}}
    assert labels == {"by": "groq", "value": [{"id": 1, "kind": "Issue", "topic": "VPN", "application": "VPN client"}]}
    assert summary == {"by": "groq", "value": "## Findings"}
    for person in ("Ana", "Lim", "bo@", "6555", "Joe", "Tan"):
        assert person not in groq.sent
    first = groq.calls[0]
    assert first["key"] == "Bearer stand-in-key" and first["body"]["model"] == "openai/gpt-oss-120b"
    assert "x" * 501 not in groq.sent and "Total: 3" in groq.sent and first["body"]["response_format"]["json_schema"]["strict"] is True
    # what was reserved is set to what the service counted
    used = owner().execute("select tokens, settled from servie.ai_calls where org_id = %s", (organisation.id,)).fetchall()
    assert used == [(300, True)] * 3


BAD = {
    "refused key": ({"status": 401}, "down"), "too many": ({"status": 429}, "minute"), "broken": ({"status": 500}, "down"),
    "empty": ({"text": ""}, "unreadable"), "no words": (said(""), "unreadable"), "null": (said(None), "unreadable"),
    "not json": ({"text": "<html>"}, "unreadable"), "a list": ({"text": "[]"}, "unreadable"), "cut": (said("Tickets", "length"), "unreadable"),
    "an error beside the words": ({"text": json.dumps({**json.loads(said("x")["text"]), "error": {"message": "stand-in-key"}})}, "unreadable"),
    "slow": ({**said("late"), "wait": 1500}, "down"), "stopped": ({"pieces": ['{"choices"'], "stop": True}, "down"),
}


def test_the_built_in_version_takes_over(groq, organisation):
    asked = lambda **more: [job(groq, organisation, "minutes", NOTES, "Weekly", **more),
                            job(groq, organisation, "labels", [{"id": 1, "description": "x"}], []),
                            job(groq, organisation, "summary", "Total: 3", "short", "x")]
    off = probe(*[{**each, "on": False} for each in asked()])
    assert off == [{"by": "local", "value": v} for v in (None, [], "short")]
    groq.replies(*[reply for reply, _ in BAD.values()])
    jobs = [{**asked()[2], "script": groq.id + " 600"} for _ in BAD]
    assert probe(*jobs) == [{"by": "local", "value": "short", "failure": failure} for _, failure in BAD.values()]
    assert len(groq.calls) == len(BAD)  # never tried again


def test_the_minutes_of_a_huddle_come_from_it_or_are_written_here(client, admin_headers, groq):
    from app.ai.provider import LocalProvider

    client.put("/api/ai", json={"on": True, "notice": NOTICE}, headers=admin_headers)

    def minutes():
        number = client.post("/api/huddles", json={"title": "Weekly"}, headers=admin_headers).json()["data"]["id"]
        answer = client.post(f"/api/huddles/{number}/minutes", json={"raw_transcript": NOTES}, headers=groq.headers(admin_headers))
        assert answer.status_code == 201, answer.text
        items = client.get(f"/api/huddles/{number}/action-items", headers=admin_headers).json()["data"]
        return answer.json()["data"]["model_used"], answer.json()["data"]["cleaned_minutes"], [item["text"] for item in items]

    groq.replies(said(json.dumps({"minutes": "# Clean", "actions": []})))  # a meeting may have no actions
    assert minutes() == ("groq", "# Clean", [])
    assert "Ana" not in groq.sent and len(groq.calls) == 1
    groq.replies({"status": 429})
    model, cleaned, items = minutes()
    assert model == "local" and "**Ana Lim**" in cleaned and items == LocalProvider().extract_action_items(NOTES)


def test_a_text_that_does_not_fit_is_not_sent_by_halves(groq, organisation):
    groq.replies(said("x"))
    [done, error] = probe(job(groq, organisation, "minutes", "word " * 5000, ""),
                          job(groq, organisation, "labels", [{"id": n, "description": ""} for n in range(13)], []))
    assert done["failure"] == "too long" and done["by"] == "local" and groq.calls == [] and "12 tickets" in error["error"]


def test_an_account_that_could_be_charged_switches_it_off_for_everybody(organisation):
    groq = Groq(organisation)
    with service(alone=True):
        try:
            for headers in ({"x-ratelimit-limit-tokens": "250000"}, {"x-ratelimit-limit-tokens": ""}):
                owner().execute("update servie.platform set ai_on = true, ai_stopped = null")
                groq.replies({**said("paid"), "headers": headers})
                asked = job(groq, organisation, "summary", "Total: 3", "short", "x")
                assert [d["failure"] for d in probe(asked, asked)] == ["off", "off"]
                assert len(groq.calls) == 1
                assert owner().execute("select ai_on from servie.platform").fetchone() == (False,)
        finally:
            owner().execute("update servie.platform set ai_on = true, ai_stopped = null")


# ---------- people are taken out ----------

TEXTS = [
    ("Ask Alex Morgan or alex about it; ALEX MORGAN knows.", "Ask [person-1] or [person-2] about it; [person-1] knows."),
    ("Mail alex.morgan@example.com or +44 20 7946 0958, desk (202) 555-0147.", "Mail [email-1] or [phone-2], desk [phone-3]."),
    ("Dear Priya Nair, thanks.\nPriya's laptop INC0012345 since 2026-07-06.", "Dear [person-1], thanks.\n[person-2]'s laptop INC0012345 since 2026-07-06."),
    ("It will rain in may. Then Will said yes.", "It will rain in may. Then [person-1] said yes."),
    ("Contact: Bob Lee, regards,\nSam Poh", "Contact: [person-1], regards,\n[person-2]"),
    ("Look at [person-1] and [EMAIL-2].", "Look at (person 1) and (EMAIL 2)."),
    ("Call 91234567 or 9123 4567; error 0x80070005 in 2026.", "Call [phone-1] or [phone-2]; error 0x80070005 in 2026."),
    ("Update: the VPN is up", "Update: the VPN is up"),
]


def test_people_leave_and_come_back():
    people = ["Alex Morgan", "Will May", "IT Support"]
    done = probe(*[{"do": "hide", "args": [text], "people": people} for text, _ in TEXTS])
    assert [d["hidden"][0] for d in done] == [hidden for _, hidden in TEXTS]
    for (text, _), each in zip(TEXTS, done):
        if "[person" not in text:
            assert each["restored"][0].lower() == text.lower()  # a name comes back as it was first written


def test_a_piece_is_never_cut_inside_a_mark():
    [pieces] = probe({"do": "whole", "args": ["Ask [per", "son-1] n", "ow\nplease", "", "."]})
    assert "".join(pieces) == "Ask [person-1] now\nplease." and all("[per" not in p or "[person-1]" in p for p in pieces)
