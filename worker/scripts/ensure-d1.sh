#!/usr/bin/env bash
# Ensure the free D1 database exists and inject its id into wrangler.jsonc.
# Requires CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID in the environment.
set -euo pipefail
cd "$(dirname "$0")/.."

if ! npx wrangler d1 info chargewise >/dev/null 2>&1; then
  echo "Creating D1 database 'chargewise' (free tier)..."
  npx wrangler d1 create chargewise
fi

DB_ID="$(npx wrangler d1 info chargewise --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["uuid"])')"
echo "D1 database id resolved."
python3 - "$DB_ID" <<'PY'
import re, sys
path = "wrangler.jsonc"
text = open(path).read()
text = re.sub(r'"database_id": "[^"]*"', f'"database_id": "{sys.argv[1]}"', text, count=1)
open(path, "w").write(text)
PY
