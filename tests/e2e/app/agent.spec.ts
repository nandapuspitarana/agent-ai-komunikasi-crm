import { test, expect, type Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { TENANT, USERS, OUT_DIR, apiLogin, dictionary, sql, sqlInt } from './helpers';

// Agent list (/[lang]/agent), flow CRUD (/api/flows, /api/flows/[flowId]), active flow (Settings → Tenant),
// flow export / import (/api/agent/flow/[id]/export, /api/agent/flow/import) and role / tenant checks,
// for TENANT.build against seed/40-build.sql.

const T = TENANT.build;
const FLOW = {
  widget: 'd1f00000-0000-4000-8000-000000000001',
  builder: 'd1f00000-0000-4000-8000-000000000002',
  meta: 'd1f00000-0000-4000-8000-000000000003',
} as const;
const S = dictionary('en').settings;

function resetBuildSeed() {
  const file = fs.readFileSync(path.join(__dirname, 'seed', '40-build.sql'), 'utf8');
  sql(file.split(/\r?\n/).filter((l) => !l.trim().startsWith('--')).join('\n'));
}

const flowCount = () => sqlInt(`SELECT COUNT(*) FROM "crm_agent_Flow" WHERE "tenantId"='${T}'`);
const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Accepts every alert/confirm and records its text. */
function acceptDialogs(page: Page): string[] {
  const seen: string[] = [];
  page.on('dialog', (d) => {
    seen.push(d.message());
    void d.accept();
  });
  return seen;
}

/** Inserts a flow of TENANT.build with one text intent; returns its id. */
function insertFlow(name: string): string {
  const id = sql(
    `INSERT INTO "crm_agent_Flow" (id, "tenantId", name, description, config, metadata, "createdAt", "updatedAt")
     VALUES (gen_random_uuid()::text, '${T}', '${name}', 'Flow sementara', '{"name":"${name}"}', '{}', now(), now()) RETURNING id`
  ).split('\n')[0];
  sql(`INSERT INTO "crm_agent_Intent" (id, "flowId", name, "trainingPhrases", "responseType", response, metadata, "createdAt", "updatedAt")
       VALUES (gen_random_uuid()::text, '${id}', 'Sementara', ARRAY['sementara'], 'text', 'Jawaban sementara', '{}', now(), now())`);
  return id;
}

const builderField = (page: Page, label: string, tag: 'input' | 'textarea') =>
  page.locator('label', { hasText: new RegExp(`^${label}$`) }).locator(`xpath=following-sibling::${tag}[1]`);

test.beforeEach(async ({ page }) => {
  resetBuildSeed();
  await apiLogin(page, USERS.build.partner);
});

test('the agent list shows exactly the tenant flows with QnA count and status', async ({ page }) => {
  await page.goto('/en/agent');
  await expect(page.getByRole('heading', { name: 'AI Agents' })).toBeVisible();
  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(flowCount());
  expect(flowCount()).toBe(5);

  const builder = page.getByRole('row', { name: /Bot Builder Uji/ });
  await expect(builder).toContainText('Flow untuk uji builder');
  await expect(builder).toContainText('2 QnA');
  await expect(builder).toContainText('Active');
  const empty = page.getByRole('row', { name: /Bot Pustaka Uji/ });
  await expect(empty).toContainText('0 QnA');
  await expect(empty).toContainText('Draft');

  // Newest first (createdAt desc)
  await expect(rows.first()).toContainText('Bot Pustaka Uji');
  await expect(rows.last()).toContainText('Bot Widget Uji');

  // Edit opens the builder for that flow
  await builder.getByTitle('Edit Agent').click();
  await expect(page).toHaveURL(new RegExp(`/en/agent/builder\\?id=${FLOW.builder}`));
  await expect(builderField(page, 'Agent Name', 'input')).toHaveValue('Bot Builder Uji');
});

test('"Create New Agent" + Save creates a flow that appears in the list', async ({ page }) => {
  const dialogs = acceptDialogs(page);
  const name = `Agen Baru ${uid()}`;
  await page.goto('/en/agent');
  await page.getByRole('link', { name: 'Create New Agent' }).click();
  await expect(page).toHaveURL(/\/en\/agent\/builder$/);

  await builderField(page, 'Agent Name', 'input').fill(name);
  await builderField(page, 'Description', 'textarea').fill('Dibuat oleh uji E2E');
  const res = page.waitForResponse((r) => r.url().endsWith('/api/flows') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  expect((await res).status()).toBe(201);
  await expect.poll(() => dialogs).toContain('Flow saved successfully!');

  const row = sql(`SELECT id, description, config->>'name' FROM "crm_agent_Flow" WHERE "tenantId"='${T}' AND name='${name}'`);
  const [id, description, configName] = row.split('|');
  expect(id).toBeTruthy();
  expect(description).toBe('Dibuat oleh uji E2E');
  expect(configName).toBe(name);
  expect(flowCount()).toBe(6);

  await page.goto('/en/agent');
  const listed = page.getByRole('row', { name: new RegExp(name) });
  await expect(listed).toContainText('Dibuat oleh uji E2E');
  await expect(listed).toContainText('Draft');
});

test('renaming a flow and editing its description persists (DB and list)', async ({ page }) => {
  const dialogs = acceptDialogs(page);
  const name = `Bot Ganti Nama ${uid()}`;
  await page.goto(`/en/agent/builder?id=${FLOW.builder}`);
  const nameInput = builderField(page, 'Agent Name', 'input');
  await expect(nameInput).toHaveValue('Bot Builder Uji');

  await nameInput.fill(name);
  await builderField(page, 'Description', 'textarea').fill('Deskripsi baru');
  await expect(page.locator('p', { hasText: name }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect.poll(() => dialogs).toContain('Flow saved successfully!');

  expect(sql(`SELECT name, description, config->>'name' FROM "crm_agent_Flow" WHERE id='${FLOW.builder}'`)).toBe(`${name}|Deskripsi baru|${name}`);
  expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_Intent" WHERE "flowId"='${FLOW.builder}'`)).toBe(2);
  expect(flowCount()).toBe(5);

  await page.goto('/en/agent');
  await expect(page.getByRole('row', { name: new RegExp(name) })).toContainText('Deskripsi baru');
  await expect(page.getByRole('row', { name: /Bot Builder Uji/ })).toHaveCount(0);
});

test('Settings → Tenant sets the active flow that drives the widget', async ({ page, request }) => {
  const dialogs = acceptDialogs(page);
  await page.goto('/en/settings');
  await page.getByRole('button', { name: S.tabTenant }).click();
  const select = page.locator('select').filter({ has: page.locator('option', { hasText: 'Bot Builder Uji' }) });
  await expect(select).toHaveValue(FLOW.widget);

  await select.selectOption({ label: 'Bot Builder Uji' });
  const res = page.waitForResponse((r) => r.url().endsWith('/api/tenant') && r.request().method() === 'PUT');
  await page.getByRole('button', { name: 'Save Settings' }).click();
  expect((await res).status()).toBe(200);
  await expect.poll(() => dialogs).toContain('Tenant settings saved successfully!');
  expect(sql(`SELECT "activeFlowId" FROM "crm_agent_Tenant" WHERE id='${T}'`)).toBe(FLOW.builder);

  // The public widget now uses that flow
  const cfg = await (await request.get(`/api/widget/config?tenantId=${T}`)).json();
  expect(cfg).toMatchObject({ botName: 'Bot Builder Uji', welcomeMessage: 'Selamat datang di builder', welcomeMessageType: 'text' });

  await page.reload();
  await page.getByRole('button', { name: S.tabTenant }).click();
  await expect(page.locator('select').filter({ has: page.locator('option', { hasText: 'Bot Builder Uji' }) })).toHaveValue(FLOW.builder);
});

test('deleting a flow asks for confirmation: cancel keeps it, OK removes it and its intents', async ({ page }) => {
  const name = `Bot Hapus ${uid()}`;
  const id = insertFlow(name);
  await page.goto('/en/agent');
  const row = page.getByRole('row', { name: new RegExp(name) });
  await expect(row).toBeVisible();

  let asked = '';
  page.once('dialog', (d) => {
    asked = d.message();
    void d.dismiss();
  });
  await row.getByTitle('Delete Agent').click();
  await expect.poll(() => asked).toBe('Are you sure you want to delete this agent?');
  await expect(row).toBeVisible();
  expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_Flow" WHERE id='${id}'`)).toBe(1);

  page.once('dialog', (d) => void d.accept());
  const res = page.waitForResponse((r) => r.url().includes(`/api/flows?id=${id}`) && r.request().method() === 'DELETE');
  await row.getByTitle('Delete Agent').click();
  expect((await res).status()).toBe(200);
  await expect(row).toHaveCount(0);
  expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_Flow" WHERE id='${id}'`)).toBe(0);
  expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_Intent" WHERE "flowId"='${id}'`)).toBe(0);

  await page.reload();
  await expect(page.locator('tbody tr')).toHaveCount(5);
});

test('deleting the active flow clears Tenant.activeFlowId and the widget falls back to another flow', async ({ page, request }) => {
  await page.goto('/en/agent');
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('row', { name: /Bot Widget Uji/ }).getByTitle('Delete Agent').click();
  await expect(page.getByRole('row', { name: /Bot Widget Uji/ })).toHaveCount(0);
  expect(sql(`SELECT coalesce("activeFlowId", 'NULL') FROM "crm_agent_Tenant" WHERE id='${T}'`)).toBe('NULL');

  const cfg = await request.get(`/api/widget/config?tenantId=${T}`);
  expect(cfg.status()).toBe(200);
  expect((await cfg.json()).botName).not.toBe('Asisten Uji');
});

test('Export JSON downloads the flow with its intents; importing it creates an equivalent flow', async ({ page }) => {
  const dialogs = acceptDialogs(page);
  await page.goto(`/en/agent/builder?id=${FLOW.builder}`);
  await expect(builderField(page, 'Agent Name', 'input')).toHaveValue('Bot Builder Uji');

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export JSON' }).click()]);
  expect(download.suggestedFilename()).toBe('agent-export-bot-builder-uji.json');
  const file = path.join(OUT_DIR, `export-${uid()}.json`);
  await download.saveAs(file);
  const exported = JSON.parse(fs.readFileSync(file, 'utf8'));
  expect(exported).toMatchObject({ version: '1.0', type: 'agent_flow', data: { name: 'Bot Builder Uji', description: 'Flow untuk uji builder' } });
  expect(exported.data.config.defaultResponse).toBe('Fallback builder: AI tidak tersedia');
  expect(JSON.stringify(exported)).not.toContain(T); // no tenant id in the file
  const byName = Object.fromEntries(exported.data.intents.map((i: any) => [i.name, i]));
  expect(byName['Pilih Paket']).toMatchObject({ trainingPhrases: ['paket'], responseType: 'options', response: 'Silakan pilih paket:', options: 'Basic|Paket Basic, Premium' });
  expect(byName['Sapaan']).toMatchObject({ trainingPhrases: ['halo', 'hai'], responseType: 'text', response: 'Halo juga! Ada yang bisa dibantu?' });
  // A "Start / Main Menu" intent carrying the welcome message is added on export
  expect(byName['Start / Main Menu']).toMatchObject({ response: 'Selamat datang di builder' });

  // Import through the agent list
  await page.goto('/en/agent');
  await expect(page.locator('tbody tr')).toHaveCount(5);
  const res = page.waitForResponse('**/api/agent/flow/import');
  await page.locator('input[type=file][accept=".json"]').setInputFiles(file);
  expect((await res).status()).toBe(200);
  await expect.poll(() => dialogs).toContain('Agent imported successfully!');
  const imported = page.getByRole('row', { name: /Bot Builder Uji \(Imported\)/ });
  await expect(imported).toContainText('3 QnA');
  await expect(page.locator('tbody tr')).toHaveCount(6);

  const newId = sql(`SELECT id FROM "crm_agent_Flow" WHERE "tenantId"='${T}' AND name='Bot Builder Uji (Imported)'`);
  expect(sql(`SELECT description, config->>'welcomeMessage', config->>'defaultResponse' FROM "crm_agent_Flow" WHERE id='${newId}'`))
    .toBe('Flow untuk uji builder|Selamat datang di builder|Fallback builder: AI tidak tersedia');
  const intentRows = (id: string) =>
    sql(`SELECT name || '|' || "responseType" || '|' || response || '|' || coalesce(options,'') || '|' || array_to_string("trainingPhrases", ';')
         FROM "crm_agent_Intent" WHERE "flowId"='${id}' AND name <> 'Start / Main Menu' ORDER BY name`);
  expect(intentRows(newId)).toBe(intentRows(FLOW.builder));
});

test('importing a file that is not an agent export is rejected with a message', async ({ page }) => {
  const dialogs = acceptDialogs(page);
  const file = path.join(OUT_DIR, `not-an-export-${uid()}.json`);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ hello: 'world' }));
  await page.goto('/en/agent');
  await expect(page.locator('tbody tr')).toHaveCount(5);
  await page.locator('input[type=file][accept=".json"]').setInputFiles(file);
  await expect.poll(() => dialogs.join('\n')).toContain('Import failed: Invalid file format');
  expect(flowCount()).toBe(5);

  // Not JSON at all
  const broken = path.join(OUT_DIR, `broken-${uid()}.json`);
  fs.writeFileSync(broken, '{ not json');
  await page.locator('input[type=file][accept=".json"]').setInputFiles(broken);
  await expect.poll(() => dialogs.join('\n')).toContain('Failed to parse or import the JSON file');
  expect(flowCount()).toBe(5);
});

test('Export JSON on an unsaved agent asks to save first', async ({ page }) => {
  const dialogs = acceptDialogs(page);
  await page.goto('/en/agent/builder');
  await page.getByRole('button', { name: 'Export JSON' }).click();
  await expect.poll(() => dialogs).toContain('Please save the Agent first before exporting.');
});

test('another tenant cannot read, export, test or overwrite this tenant flows', async ({ page }) => {
  await page.context().clearCookies();
  await apiLogin(page, USERS.inbox.partner);
  const req = page.context().request;
  expect((await req.get(`/api/flows/${FLOW.builder}`)).status()).toBe(404);
  expect((await req.get(`/api/flows?id=${FLOW.builder}`)).status()).toBe(404);
  expect((await req.get(`/api/agent/flow/${FLOW.builder}/export`)).status()).toBe(404);
  expect((await req.post('/api/agent/test-chat', { data: { flowId: FLOW.builder, message: 'halo' } })).status()).toBe(404);
  expect((await req.post('/api/flows', { data: { id: FLOW.builder, name: 'Dibajak' } })).status()).toBe(404);
  expect((await req.delete(`/api/flows?id=${FLOW.builder}`)).status()).toBe(404);
  const list = await (await req.get('/api/flows')).json();
  expect(list.map((f: any) => f.tenantId)).not.toContain(T);
  expect(sql(`SELECT name FROM "crm_agent_Flow" WHERE id='${FLOW.builder}'`)).toBe('Bot Builder Uji');
});

test('an AGENT can list flows but cannot create, overwrite or delete them', async ({ page }) => {
  await page.context().clearCookies();
  await apiLogin(page, USERS.build.agent);
  const req = page.context().request;
  const list = await req.get('/api/flows');
  expect(list.status()).toBe(200);
  expect((await list.json()).length).toBe(5);
  expect((await req.post('/api/flows', { data: { name: 'Buatan Agen' } })).status()).toBe(403);
  expect((await req.post('/api/flows', { data: { id: FLOW.builder, name: 'Ubahan Agen' } })).status()).toBe(403);
  expect((await req.delete(`/api/flows?id=${FLOW.builder}`)).status()).toBe(403);
  expect((await req.delete(`/api/flows/${FLOW.builder}`)).status()).toBe(403);
  expect(flowCount()).toBe(5);
  expect(sql(`SELECT name FROM "crm_agent_Flow" WHERE id='${FLOW.builder}'`)).toBe('Bot Builder Uji');
});

test('an AGENT cannot create a flow through the import endpoint', async ({ page }) => {
  // Regression guard (was a bug): /api/agent/flow/import only checks that a user is signed in, not ROLES_MANAGE, so an AGENT can
  // create flows that POST /api/flows forbids them (src/app/api/agent/flow/import/route.ts:7-12).
  await page.context().clearCookies();
  await apiLogin(page, USERS.build.agent);
  const res = await page.context().request.post('/api/agent/flow/import', {
    data: { type: 'agent_flow', data: { name: 'Impor Agen', intents: [] } },
  });
  expect(flowCount()).toBe(5);
  expect(res.status()).toBe(403);
});

test('an AGENT cannot change the active flow of the tenant', async ({ page }) => {
  // Regression guard (was a bug): PUT /api/tenant has no role check, so an AGENT can switch Tenant.activeFlowId (and every other
  // tenant setting) (src/app/api/tenant/route.ts:53-100).
  await page.context().clearCookies();
  await apiLogin(page, USERS.build.agent);
  const res = await page.context().request.put('/api/tenant', { data: { activeFlowId: FLOW.meta } });
  expect(sql(`SELECT "activeFlowId" FROM "crm_agent_Tenant" WHERE id='${T}'`)).toBe(FLOW.widget);
  expect(res.status()).toBe(403);
});

test('/api/agent/flows lists the tenant flows with intents and /api/agent answers (mock engine) or rejects bad input', async ({ page, playwright }) => {
  const req = page.context().request;
  const flows = (await (await req.get('/api/agent/flows')).json()).flows;
  expect(flows.map((f: any) => f.name).sort()).toEqual(['Bot Builder Uji', 'Bot Metadata Uji', 'Bot Pengetahuan Uji', 'Bot Pustaka Uji', 'Bot Widget Uji']);
  const builder = flows.find((f: any) => f.id === FLOW.builder);
  expect(builder.intents.map((i: any) => i.name).sort()).toEqual(['Pilih Paket', 'Sapaan']);

  expect((await req.post('/api/agent', { data: {} })).status()).toBe(400);
  const ok = await req.post('/api/agent', { data: { prompt: 'tes engine' } });
  expect(ok.status()).toBe(200);
  expect((await ok.json()).data.reply).toContain('tes engine');

  const anon = await playwright.request.newContext({ baseURL: test.info().project.use.baseURL });
  expect((await anon.post('/api/agent', { data: { prompt: 'x' } })).status()).toBe(401);
  expect((await anon.get('/api/agent/flows')).status()).toBe(401);
  expect((await anon.get('/api/flows')).status()).toBe(401);
  await anon.dispose();
});

test('Import JSON inside the builder creates the flow and loads it', async ({ page }) => {
  const dialogs = acceptDialogs(page);
  const exported = await (await page.context().request.get(`/api/agent/flow/${FLOW.meta}/export`)).json();
  const file = path.join(OUT_DIR, `builder-import-${uid()}.json`);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(exported));

  await page.goto(`/en/agent/builder?id=${FLOW.builder}`);
  await expect(builderField(page, 'Agent Name', 'input')).toHaveValue('Bot Builder Uji');
  await page.locator('input[type=file][accept=".json"]').setInputFiles(file);
  await expect.poll(() => dialogs).toContain('Loaded flow: Bot Metadata Uji (Imported)');
  expect(dialogs).toContain('Import successful! Loading imported flow...');

  const newId = sql(`SELECT id FROM "crm_agent_Flow" WHERE "tenantId"='${T}' AND name='Bot Metadata Uji (Imported)'`);
  expect(newId).toBeTruthy();
  expect(sql(`SELECT metadata->>'sourceHash' FROM "crm_agent_Flow" WHERE id='${newId}'`)).toBe('sha-uji-123');
  expect(sql(`SELECT metadata->>'fixedReply' || '|' || (metadata->>'centre') FROM "crm_agent_Intent" WHERE "flowId"='${newId}' AND name='City Directory: Jakarta'`))
    .toBe('true|Jakarta Pusat');
  // The builder now shows the imported flow's intents
  await page.getByRole('button', { name: 'Intents & QnA' }).click();
  await expect(page.locator('h4', { hasText: 'City Directory: Jakarta' })).toBeVisible();
});
