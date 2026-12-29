"""Files that the browser reads in the hosted edition: the tests send them as to the self-hosted server,
and this does what the page does (hosted/knowledge-reader)."""

from __future__ import annotations

import json
import re
import subprocess

from harness.stack import HOSTED


def _listed_only(xml: str, known: dict[str, str]) -> str:
    """The self-hosted server's pack may name the knowledge bases that count, and those are open to
    everyone. The hosted edition has no pack: whoever imports picks them in ServiceNow, and says so."""
    return re.sub(r"<kb_knowledge>.*?</kb_knowledge>", lambda m: m[0] if any(f">{key}<" in m[0] for key in known) else "", xml, flags=re.S)


def knowledge(send, sent: dict):
    """Each part in turn, and the last answer."""
    from app import clock, pack

    name, content, *_ = sent["files"]["file"]
    if not name.lower().endswith(".xml"):
        return send(**sent)
    known = pack.value("KNOWLEDGE_BASES")
    text = _listed_only(content.decode("utf-8", errors="replace"), known) if known else content.decode("utf-8", errors="replace")
    read = subprocess.run(["node", str(HOSTED / "knowledge-reader/read.mjs"), clock.today().isoformat()], input=text.encode(), capture_output=True, check=True)
    data = {**(sent.get("data") or {}), **({"open_to_all": "true"} if known else {})}
    answer = None
    for part in json.loads(read.stdout):
        answer = send(**{**sent, "data": data, "files": {"file": ("knowledge.json", json.dumps(part).encode(), "application/json")}})
        if answer.status_code != 201:
            break
    return answer


READERS = {"/api/chatbot/kb": knowledge}
