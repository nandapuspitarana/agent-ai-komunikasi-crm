# Source this (Git Bash) before ANY Prisma / Next / Playwright command of the app E2E suite.
# Same local-only setup as the billing suite (local Postgres container, stub proxy, no real
# Supabase / LLM / mail), but its own database so the two seeds never mix.
source "$(dirname "${BASH_SOURCE[0]}")/../admin-billing/env.sh" || return 1 2>/dev/null || exit 1
export DATABASE_URL='postgresql://postgres:e2epass@127.0.0.1:55440/crm_app_e2e?schema=crm'
# Artifacts outside the repo. Give each concurrent Playwright run its own APP_E2E_OUT:
# Playwright empties its output folder when a run starts.
export APP_E2E_OUT="${APP_E2E_OUT:-${TMPDIR:-${TEMP:-/tmp}}/app-e2e-artifacts}"

node -e 'const u=new URL(process.env.DATABASE_URL);if(u.hostname!=="127.0.0.1"||u.port!=="55440"||u.pathname!=="/crm_app_e2e"){console.error("BLOCKED: DATABASE_URL "+u.hostname+":"+u.port+u.pathname);process.exit(1)}' || return 1 2>/dev/null || exit 1
