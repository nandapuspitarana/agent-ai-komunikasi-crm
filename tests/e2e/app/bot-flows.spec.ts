import { test, expect } from '@playwright/test';
import { execFileSync } from 'child_process';
import * as path from 'path';
import { apiLogin, sql } from './helpers';

// Bot conversation flows shipped in userjourney/, walked end to end through the widget API and UI.
// - CS Support flow: loaded the way production loads it (scripts/docker/sync-knowledge.js at container start).
// - Sales journey (UserJourney-Agent.json): imported through the builder's import API by a partner, then activated.
// The walkers live in scripts/e2e/ so they can also be pointed at a deployed server.
const ROOT = path.join(__dirname, '..', '..', '..');
const BASE = process.env.E2E_BASE_URL || 'http://localhost:3901';
const CS_TENANT = 'e0000000-0000-4000-8000-0000000000e1';
const SALES_TENANT = 'e0000000-0000-4000-8000-0000000000e2';
const OUT = path.join(process.env.APP_E2E_OUT || path.join(require('os').tmpdir(), 'app-e2e-artifacts'), 'cs-flow-ui');

const run = (args: string[], env: Record<string, string> = {}) =>
  execFileSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env }, timeout: 600_000 });

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  execFileSync('bash', ['tests/e2e/app/run.sh', 'seed', 'tests/e2e/app/seed/50-csflow.sql'], { cwd: ROOT, stdio: 'pipe' });
  run(['scripts/docker/sync-knowledge.js'], { KB_TENANT_ID: CS_TENANT, KB_ACTIVATE_FLOW: 'force' });
});

test('CS Support flow: production loader activates it with every intent', async () => {
  const [name, count] = sql(`SELECT f.name, (SELECT COUNT(*) FROM "crm_agent_Intent" i WHERE i."flowId" = f.id)
    FROM "crm_agent_Tenant" t JOIN "crm_agent_Flow" f ON f.id = t."activeFlowId" WHERE t.id = '${CS_TENANT}'`).split('|');
  expect(name).toBe('CEO SUITE Customer Service & Support Flow');
  expect(Number(count)).toBe(64);
});

test('CS Support flow: every button path answers as the flow file says (API)', async () => {
  test.setTimeout(600_000);
  const out = run(['scripts/e2e/cs-flow-all-branches.mjs', BASE, CS_TENANT]);
  expect(out).toContain('unreachable: none');
  expect(out).toContain('ALL BRANCHES PASS');
});

test('CS Support flow: every button path in the real widget UI shows the clicked label', async () => {
  test.setTimeout(900_000);
  const out = run(['scripts/e2e/cs-flow-ui-all-branches.cjs', '.', BASE, CS_TENANT, OUT]);
  expect(out).toContain('ALL UI BRANCHES PASS');
});

test('sales journey: imported by a partner, every button answers with its intent', async ({ page }) => {
  test.setTimeout(600_000);
  await apiLogin(page, 'flow.partner@app-e2e.local');
  const req = page.context().request;
  sql(`UPDATE "crm_agent_Tenant" SET "activeFlowId" = NULL WHERE id = '${SALES_TENANT}';
       DELETE FROM "crm_agent_Intent" WHERE "flowId" IN (SELECT id FROM "crm_agent_Flow" WHERE "tenantId" = '${SALES_TENANT}');
       DELETE FROM "crm_agent_Flow" WHERE "tenantId" = '${SALES_TENANT}';`);
  const body = require(path.join(ROOT, 'userjourney', 'UserJourney-Agent.json'));
  const imp = await req.post('/api/agent/flow/import', { data: body });
  expect(imp.status()).toBe(200);
  const flowId = (await imp.json()).flow.id as string;
  expect((await req.put('/api/tenant', { data: { activeFlowId: flowId } })).status()).toBe(200);
  expect(Number(sql(`SELECT COUNT(*) FROM "crm_agent_Intent" WHERE "flowId" = '${flowId}'`))).toBe(body.data.intents.length);

  const out = run(['scripts/e2e/flow-all-buttons.mjs', BASE, SALES_TENANT, 'userjourney/UserJourney-Agent.json']);
  expect(out).toContain('ALL BUTTONS ANSWER WITH THEIR INTENT');
});
