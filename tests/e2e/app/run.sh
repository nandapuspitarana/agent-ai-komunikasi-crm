#!/usr/bin/env bash
# App E2E (every dashboard feature), fully local. From the CRM repo root, in Git Bash:
#   bash tests/e2e/app/run.sh                 # up + seed + test + down
#   bash tests/e2e/app/run.sh up              # Postgres + schema + seed + stub proxy + next dev; blocks until killed
#   bash tests/e2e/app/run.sh seed [file...]  # re-apply seed/*.sql (or only the given files)
#   bash tests/e2e/app/run.sh test [args...]  # Playwright against the running server (args go to playwright)
#   bash tests/e2e/app/run.sh down            # stop servers on :3901/:8210, remove the container
# Touches ONLY 127.0.0.1:55440 / :3901 / :8210 (shared with the billing suite: never run both at once).
# `next dev` refuses to start while another dev server holds this checkout's .next/dev/lock: run `up`
# from a copy of the repo (git archive HEAD + node_modules junction) and `test` from here.
set -euo pipefail
cd "$(dirname "$0")/../../.."
HERE=tests/e2e/app
source "$HERE/env.sh"
mkdir -p "$APP_E2E_OUT"
PG=billing-e2e-pg

psql_db() { docker exec -i "$PG" psql -U postgres -d crm_app_e2e -v ON_ERROR_STOP=1 -q "$@"; }

seed() {
  local files=("$@")
  [ ${#files[@]} -eq 0 ] && files=("$HERE"/seed/*.sql)
  for f in "${files[@]}"; do echo "[seed] $f"; psql_db < "$f"; done
}

db() {
  if ! docker ps --format '{{.Names}}' | grep -qx "$PG"; then
    docker rm -f "$PG" >/dev/null 2>&1 || true
    docker run -d --name "$PG" -e POSTGRES_PASSWORD=e2epass -p 127.0.0.1:55440:5432 postgres:16-alpine >/dev/null
  fi
  for i in $(seq 1 60); do docker exec "$PG" psql -U postgres -tAc 'select 1' >/dev/null 2>&1 && break; sleep 1; done
  docker exec "$PG" psql -U postgres -tAc "SELECT 1 FROM pg_database WHERE datname='crm_app_e2e'" | grep -q 1 \
    || docker exec "$PG" psql -U postgres -c 'CREATE DATABASE crm_app_e2e' >/dev/null
  # prisma db push from an isolated cwd so no .env can be picked up
  local tmpp="$APP_E2E_OUT/prisma-push"; mkdir -p "$tmpp"; cp prisma/schema.prisma "$tmpp/schema.prisma"
  (cd "$tmpp" && "$OLDPWD/node_modules/.bin/prisma" db push --schema ./schema.prisma --skip-generate --accept-data-loss)
}

down() {
  for port in 3901 8210; do
    for pid in $(netstat -ano 2>/dev/null | awk -v p=":$port" '$2 ~ p"$" && $4 == "LISTENING" {print $5}' | sort -u); do
      taskkill //F //T //PID "$pid" >/dev/null 2>&1 || kill "$pid" 2>/dev/null || true
    done
  done
  docker rm -f "$PG" >/dev/null 2>&1 || true
}

up() {
  db
  seed
  node tests/e2e/admin-billing/stub-proxy.mjs > "$APP_E2E_OUT/stub.log" 2>&1 &
  node_modules/.bin/next dev -p 3901 -H 127.0.0.1 > "$APP_E2E_OUT/dev.log" 2>&1 &
  for i in $(seq 1 120); do curl -s -o /dev/null --max-time 5 http://127.0.0.1:3901/api/version && break; sleep 2; done
  echo "[up] next dev on http://localhost:3901 (log: $APP_E2E_OUT/dev.log)"
}

run_tests() { node_modules/.bin/playwright test -c playwright.app.config.ts "$@"; }

cmd="${1:-all}"; shift || true
case "$cmd" in
  up) up; wait ;;
  seed) seed "$@" ;;
  test) run_tests "$@" ;;
  down) down ;;
  all) trap down EXIT; up; run_tests "$@" ;;
  *) echo "usage: run.sh [up|seed|test|down|all]" >&2; exit 2 ;;
esac
