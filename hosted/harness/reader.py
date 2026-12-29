"""Where a test uploads a spreadsheet: the browser's own code (hosted/reader) reads it here in Node and sends
its rows to the function, and its answer is the test's."""

from __future__ import annotations

import base64
import json
import subprocess
from functools import lru_cache
from io import BytesIO

import httpx
from python_multipart.multipart import parse_form

from harness.stack import FUNCTION, HOSTED

TAKE_A_FILE = ("/api/tickets/upload", "/api/tickets/import/inspect")


@lru_cache(maxsize=1)
def _node() -> subprocess.Popen:
    return subprocess.Popen(["node", str(HOSTED / "reader/tests/page.ts")], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8")


def send(request: httpx.Request) -> httpx.Response:
    fields, files = {}, []
    parse_form({"Content-Type": request.headers["content-type"].encode()}, BytesIO(request.read()),
               lambda f: fields.__setitem__(f.field_name.decode(), (f.value or b"").decode("utf-8", "surrogatepass")),
               lambda f: (f.file_object.seek(0), files.append((f.file_name.decode(), f.file_object.read()))))
    [(name, blob)] = files
    kept = {k: v for k, v in request.headers.items() if k == "authorization" or k.startswith("x-")}
    node = _node()
    node.stdin.write(json.dumps({"url": FUNCTION, "headers": kept, "inspect": request.url.path.endswith("inspect"),
                                 "name": name, "file": base64.b64encode(blob).decode(), "sent": fields}) + "\n")
    node.stdin.flush()
    answer = json.loads(node.stdout.readline())
    return httpx.Response(answer["status"], json=answer["body"], request=request)
