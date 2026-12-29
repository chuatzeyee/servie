"""Runs a piece of the hosted edition's TypeScript on its own, with the Deno that check.sh uses."""

from __future__ import annotations

import json
import subprocess
from typing import Any

from harness.stack import HOSTED

IMAGE = "denoland/deno:2.1.4"
CALL = "\nconst given = JSON.parse(await new Response(Deno.stdin.readable).text());\nconsole.log(JSON.stringify(work(given)));\n"


def in_deno(module: str, given: Any, env: dict[str, str] | None = None) -> Any:
    """What the module's default function makes of `given`. The function's code is in /servie; what reads its
    settings (shared/env.ts) needs `env`."""
    settings = [word for name, value in (env or {}).items() for word in ("-e", f"{name}={value}")]
    rights = "--allow-read" + (" --allow-env --allow-sys --allow-net --config /servie/deno.json" if env else "")
    source = module.replace("export default", "const work =") + CALL
    done = subprocess.run(
        ["docker", "run", "--rm", "-i", "-e", "DENO_DIR=/deno/cli", "-e", "NO_COLOR=1", *settings, "-v", "servie-deno:/deno",
         "-v", f"{HOSTED / 'supabase/functions/servie'}:/servie:ro", "-v", f"{HOSTED / 'summary-picture'}:/summary-picture:ro",
         "--entrypoint", "sh", IMAGE, "-c", 'printf %s "$0" > /tmp/work.ts && exec deno run --no-lock ' + rights + ' /tmp/work.ts', source],
        input=json.dumps(given), capture_output=True, text=True, timeout=120, check=False)
    assert done.returncode == 0, done.stderr[-2000:]
    return json.loads(done.stdout)
