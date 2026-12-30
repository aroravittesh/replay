#!/bin/bash
# Starts Aurex with its own throwaway database, so Replay can click anything.
# Usage, from the replay folder: bash sites/aurex/start.sh      Stop: Ctrl+C
set -euo pipefail
cd "$(dirname "$0")/../.."
AUREX="${AUREX_DIR:-$HOME/wealthscope}"

stop() { echo "STOPPED: $1" >&2; exit 1; }
db() { docker compose exec -T db psql -q -v ON_ERROR_STOP=1 -U replay "$@"; }

[ -d "$AUREX/backend" ] || stop "Aurex isn't in $AUREX. Run: AUREX_DIR=/path/to/it bash sites/aurex/start.sh"
[ -d "$AUREX/Frontend/node_modules" ] || stop "Run this first: (cd \"$AUREX/Frontend\" && npm install)"
grep -q '^AUREX_PASSWORD=' .env || stop "AUREX_USERNAME and AUREX_PASSWORD aren't in .env yet"

# If Aurex is already running, it may be using the real database. Never test that copy
for port in 8080 4200; do
  if lsof -nP -iTCP:$port -sTCP:LISTEN >/dev/null 2>&1; then
    stop "Something is already using port $port. Close it first, because it may be Aurex on its real database."
  fi
done

docker compose up -d --wait
if [ "$(db -d postgres -tAc "SELECT count(*) FROM pg_database WHERE datname = 'aurex_test'")" = 0 ]; then
  db -d postgres -c "CREATE DATABASE aurex_test"
  db -d aurex_test < "$AUREX/backend/migrations/schema.sql"
fi

# These win over Aurex's own .env file, so the real database is never used
export APP_PORT=8080 DB_HOST=localhost DB_PORT=5433 DB_USER=replay DB_PASSWORD=replay \
  DB_NAME=aurex_test DB_SSLMODE=disable JWT_SECRET=local-test-only \
  ALPHA_VANTAGE_API_KEY="" AI_SERVICE_URL=http://localhost:1

trap 'trap - EXIT; kill 0' EXIT INT TERM
(cd "$AUREX/backend" && exec go run ./cmd/server) &

for i in $(seq 90); do
  curl -sf http://localhost:8080/api/health >/dev/null && break
  [ "$i" = 90 ] && stop "Aurex's backend didn't start. Its error should be above."
  sleep 1
done

# Create the test user. It already exists after the first time, and that's fine
node --env-file=.env -e '
  fetch("http://localhost:8080/api/auth/register", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: process.env.AUREX_USERNAME, password: process.env.AUREX_PASSWORD, risk_preference: "MEDIUM" }),
  }).then((r) => r.text())'
[ "$(db -d aurex_test -tAc "SELECT count(*) FROM users")" -gt 0 ] || stop "The test user didn't reach the test database, so this may not be the right backend."
db -d aurex_test < sites/aurex/reset.sql

echo "Test database ready. Starting the website, which takes a moment..."
cd "$AUREX/Frontend" && NG_CLI_ANALYTICS=false npx ng serve --port 4200
