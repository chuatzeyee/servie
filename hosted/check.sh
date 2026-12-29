#!/bin/sh
# Type-checks the function with a pinned Deno. Needs Docker, nothing else.
cd "$(dirname "$0")" || exit 1
docker volume create servie-deno >/dev/null
exec docker run --rm -e DENO_DIR=/deno/cli -e NO_COLOR=1 -v servie-deno:/deno -v "$PWD/supabase/functions:/functions:ro" \
  -w /functions/servie denoland/deno:2.1.4 deno check --no-lock --allow-import index.ts "$@"
