import { test, expect, type Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { TENANT, USERS, OUT_DIR, apiLogin, dictionary, sql, sqlInt } from './helpers';

// Knowledge base: the tenant page /[lang]/knowledge (lists and uploads through the AI proxy, /api/agent/documents/**)
// and the per-agent "Base Knowledge" tab of the builder (/api/flows/[flowId]/knowledge/**, library link
// /api/agent/documents/link). The proxy stub answers 404 to every documents call, so ingestion always fails here.
// Seed: flow "Bot Pengetahuan Uji" (d1f…04) has a ready, a pending and a failed document; "Bot Pustaka Uji"
// (d1f…05) has none.

const T = TENANT.build;
const FLOW_KB = 'd1f00000-0000-4000-8000-000000000004';
const FLOW_LIB = 'd1f00000-0000-4000-8000-000000000005';
const AB = dictionary('en').agentBuilder;

function resetBuildSeed() {
  const file = fs.readFileSync(path.join(__dirname, 'seed', '40-build.sql'), 'utf8');
  sql(file.split(/\r?\n/).filter((l) => !l.trim().startsWith('--')).join('\n'));
}

const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const docCount = (where: string) => sqlInt(`SELECT COUNT(*) FROM "crm_agent_KnowledgeDocument" WHERE "tenantId"='${T}' AND ${where}`);

function txtFile(name: string): string {
  const dir = path.join(OUT_DIR, 'knowledge-files');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, 'Jam operasional kantor: Senin-Jumat 08.00-17.00.\n');
  return file;
}

async function openKnowledgeTab(page: Page, flowId: string, agentName: string) {
  await page.goto(`/en/agent/builder?id=${flowId}`);
  await expect(page.locator('label', { hasText: /^Agent Name$/ }).locator('xpath=following-sibling::input[1]')).toHaveValue(agentName);
  await page.getByRole('button', { name: 'Base Knowledge' }).click();
  await expect(page.getByRole('heading', { name: AB.knowledgeBase })).toBeVisible();
}

const docRow = (page: Page, name: string) => page.getByRole('row').filter({ hasText: name });
const modal = (page: Page) => page.locator('div.fixed.inset-0');

test.beforeEach(async ({ page }) => {
  resetBuildSeed();
  await apiLogin(page, USERS.build.partner);
});

test('the agent knowledge tab lists the documents with Ready / Processing / Failed status', async ({ page }) => {
  await openKnowledgeTab(page, FLOW_KB, 'Bot Pengetahuan Uji');
  await expect(page.locator('tbody tr')).toHaveCount(3);
  await expect(docRow(page, 'Dokumen Siap Uji')).toContainText(AB.ready);
  await expect(docRow(page, 'Dokumen Siap Uji')).toContainText('siap.txt');
  await expect(docRow(page, 'Dokumen Siap Uji').locator('td').nth(2)).toHaveText('5');
  await expect(docRow(page, 'Dokumen Proses Uji')).toContainText(AB.processing);
  await expect(docRow(page, 'Dokumen Gagal Uji')).toContainText(AB.failed);
  await expect(docRow(page, 'Dokumen Gagal Uji').getByTitle('Proxy error: 500')).toBeVisible();

  // An agent without documents shows the empty state
  await openKnowledgeTab(page, FLOW_LIB, 'Bot Pustaka Uji');
  await expect(page.getByText(AB.noDocuments)).toBeVisible();
});

test('a new, unsaved agent asks to be saved before documents can be added', async ({ page }) => {
  await page.goto('/en/agent/builder');
  await page.getByRole('button', { name: 'Base Knowledge' }).click();
  await expect(page.getByRole('heading', { name: AB.saveAgentFirst })).toBeVisible();
  await expect(page.getByRole('button', { name: AB.uploadDocument })).toHaveCount(0);
});

test('uploading a .txt to an agent while the AI engine rejects it stores the document as Failed', async ({ page }) => {
  const name = `Jam Operasional ${uid()}`;
  await openKnowledgeTab(page, FLOW_LIB, 'Bot Pustaka Uji');
  await page.getByRole('button', { name: AB.uploadDocument }).click();
  await expect(modal(page).getByRole('heading', { name: AB.uploadSpecific })).toBeVisible();
  await modal(page).getByRole('button', { name: 'Teks Biasa' }).click();
  await modal(page).locator('input[type=file]').setInputFiles(txtFile('jam-operasional.txt'));
  await expect(modal(page).getByText('jam-operasional.txt')).toBeVisible();
  const nameField = modal(page).locator('form input[type=text]').first();
  await expect(nameField).toHaveValue('jam-operasional');
  await nameField.fill(name);

  const res = page.waitForResponse((r) => r.url().endsWith(`/api/flows/${FLOW_LIB}/knowledge`) && r.request().method() === 'POST');
  await modal(page).getByRole('button', { name: AB.uploadDocument }).click();
  const body = await (await res).json();
  expect(body).toMatchObject({ status: 'failed', metaName: name });
  expect(body.warning).toMatch(/Proxy error/);

  await expect(modal(page)).toHaveCount(0);
  await expect(docRow(page, name)).toContainText(AB.failed);
  await expect(docRow(page, name)).toContainText('jam-operasional.txt');
  expect(sql(`SELECT status, "errorMsg", "fileType", "flowId", coalesce("proxyDocId",'NULL') FROM "crm_agent_KnowledgeDocument" WHERE "metaName"='${name}'`))
    .toBe(`failed|Proxy error: 404|txt|${FLOW_LIB}|NULL`);
});

test('deleting a document from an agent asks first: cancel keeps it, OK removes it', async ({ page }) => {
  await openKnowledgeTab(page, FLOW_KB, 'Bot Pengetahuan Uji');
  const row = docRow(page, 'Dokumen Gagal Uji');

  let asked = '';
  page.once('dialog', (d) => {
    asked = d.message();
    void d.dismiss();
  });
  await row.getByRole('button').click();
  await expect.poll(() => asked).toBe('Hapus dokumen "Dokumen Gagal Uji" dari agent ini?');
  await expect(row).toBeVisible();
  expect(docCount(`"metaName"='Dokumen Gagal Uji'`)).toBe(1);

  page.once('dialog', (d) => void d.accept());
  const res = page.waitForResponse((r) => r.url().includes('/knowledge/d1d00000-0000-4000-8000-000000000043') && r.request().method() === 'DELETE');
  await row.getByRole('button').click();
  expect((await res).status()).toBe(200);
  await expect(row).toHaveCount(0);
  await expect(page.locator('tbody tr')).toHaveCount(2);
  expect(docCount(`"metaName"='Dokumen Gagal Uji'`)).toBe(0);
});

test('a library document can be linked to another agent and unlinked again', async ({ page }) => {
  await openKnowledgeTab(page, FLOW_LIB, 'Bot Pustaka Uji');
  await page.getByRole('button', { name: AB.chooseFromLibrary }).click();
  const lib = modal(page);
  await expect(lib.getByRole('heading', { name: AB.documentLibrary })).toBeVisible();
  // Only ready documents are offered
  const card = lib.locator('div.rounded-xl').filter({ has: page.locator('h4', { hasText: 'Dokumen Siap Uji' }) });
  await expect(card).toContainText('5 chunks');
  await expect(lib.getByText('Dokumen Proses Uji')).toHaveCount(0);
  await expect(lib.getByText('Dokumen Gagal Uji')).toHaveCount(0);

  const res = page.waitForResponse('**/api/agent/documents/link');
  await card.getByRole('button', { name: AB.selectDocument }).click();
  expect((await res).status()).toBe(200);
  await expect(lib).toHaveCount(0);
  await expect(docRow(page, 'Dokumen Siap Uji')).toContainText(AB.ready);
  expect(docCount(`"flowId"='${FLOW_LIB}' AND "proxyDocId"='d1-proxy-doc-ready-1' AND status='ready'`)).toBe(1);

  // Already linked: the library shows it as added
  await page.getByRole('button', { name: AB.chooseFromLibrary }).click();
  await expect(modal(page).getByRole('button', { name: AB.alreadyAdded })).toBeDisabled();
  await modal(page).getByRole('button', { name: dictionary('en').common.close }).click();

  // Linking twice through the API is refused
  const again = await page.context().request.post('/api/agent/documents/link', {
    data: { sourceDocumentId: 'd1d00000-0000-4000-8000-000000000041', flowId: FLOW_LIB },
  });
  expect(again.status()).toBe(400);

  // Unlink: removes the copy from this agent only
  page.once('dialog', (d) => void d.accept());
  await docRow(page, 'Dokumen Siap Uji').getByRole('button').click();
  await expect(page.getByText(AB.noDocuments)).toBeVisible();
  expect(docCount(`"flowId"='${FLOW_LIB}'`)).toBe(0);
  expect(docCount(`"flowId"='${FLOW_KB}' AND "metaName"='Dokumen Siap Uji'`)).toBe(1);
});

test('the Base Knowledge page reports the unreachable AI engine instead of failing silently', async ({ page }) => {
  await page.goto('/en/knowledge');
  await expect(page.getByRole('heading', { name: 'Base Knowledge' })).toBeVisible();
  await expect(page.getByText('An Error Occurred')).toBeVisible();
  await expect(page.getByText('AI Engine returned error 404')).toBeVisible();
  await expect(page.getByText('No documents yet')).toBeVisible();
  await expect(page.getByText('Checking...')).toHaveCount(0);
});

test('uploading on the Base Knowledge page while the AI engine rejects it shows an error and stores nothing', async ({ page }) => {
  const before = docCount('true');
  await page.goto('/en/knowledge');
  await expect(page.getByText('AI Engine returned error 404')).toBeVisible();
  await page.getByRole('button', { name: 'Upload Document', exact: true }).click();
  const dlg = modal(page);
  await expect(dlg.getByRole('heading', { name: 'Upload to Base Knowledge' })).toBeVisible();
  await dlg.getByRole('button', { name: 'Text' }).click();
  await dlg.locator('input[type=file]').setInputFiles(txtFile('kebijakan-cuti.txt'));
  await expect(dlg.getByPlaceholder('e.g. Employee Leave Policy 2026')).toHaveValue('kebijakan-cuti');
  const res = page.waitForResponse('**/api/agent/documents/upload');
  await dlg.getByRole('button', { name: 'Upload & Process' }).click();
  expect((await res).status()).toBe(404);
  await expect(dlg.getByText('Failed to upload all documents')).toBeVisible();
  await expect(dlg.getByRole('button', { name: 'Upload & Process' })).toBeEnabled();
  expect(docCount('true')).toBe(before);
});

test('an AGENT can read agent documents but cannot upload or delete them', async ({ page }) => {
  await page.context().clearCookies();
  await apiLogin(page, USERS.build.agent);
  const req = page.context().request;
  const list = await req.get(`/api/flows/${FLOW_KB}/knowledge`);
  expect(list.status()).toBe(200);
  expect((await list.json()).count).toBe(3);

  const upload = await req.post(`/api/flows/${FLOW_KB}/knowledge`, {
    multipart: { meta_name: 'Agen', file: { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('x') } },
  });
  expect(upload.status()).toBe(403);
  expect((await req.delete(`/api/flows/${FLOW_KB}/knowledge/d1d00000-0000-4000-8000-000000000043`)).status()).toBe(403);
  expect((await req.delete('/api/agent/documents/d1d00000-0000-4000-8000-000000000041')).status()).toBe(403);
  expect(docCount(`"flowId"='${FLOW_KB}'`)).toBe(3);
});

test('an AGENT sees the documents but no upload, library or delete controls', async ({ page }) => {
  // Regression guard (was a bug): the knowledge tab and the Base Knowledge page offered Upload / Delete / library
  // to agents, while the APIs refuse them (403).
  await openKnowledgeTab(page, FLOW_KB, 'Bot Pengetahuan Uji');
  await expect(page.getByRole('button', { name: AB.uploadDocument })).toBeVisible();
  await expect(docRow(page, 'Dokumen Siap Uji').getByRole('button')).toHaveCount(1);

  await page.context().clearCookies();
  await apiLogin(page, USERS.build.agent);
  await openKnowledgeTab(page, FLOW_KB, 'Bot Pengetahuan Uji');
  await expect(page.locator('tbody tr')).toHaveCount(3);
  await expect(page.getByRole('button', { name: AB.uploadDocument })).toHaveCount(0);
  await expect(page.getByRole('button', { name: AB.chooseFromLibrary })).toHaveCount(0);
  await expect(docRow(page, 'Dokumen Siap Uji').getByRole('button')).toHaveCount(0);

  const loaded = page.waitForResponse((r) => r.url().endsWith('/api/agent/documents') && r.request().method() === 'GET');
  await page.goto('/en/knowledge');
  await loaded;
  await expect(page.getByRole('button', { name: /^Upload (Document|First Document)$/ })).toHaveCount(0);
});

test('an AGENT cannot link library documents to an agent', async ({ page }) => {
  // Regression guard (was a bug): /api/agent/documents/link only checks for a signed-in user, not ROLES_MANAGE, while upload and delete
  // of agent documents are manager-only, so an AGENT can change an agent's knowledge
  // (src/app/api/agent/documents/link/route.ts:7-12).
  await page.context().clearCookies();
  await apiLogin(page, USERS.build.agent);
  const res = await page.context().request.post('/api/agent/documents/link', {
    data: { sourceDocumentId: 'd1d00000-0000-4000-8000-000000000041', flowId: FLOW_LIB },
  });
  expect(docCount(`"flowId"='${FLOW_LIB}'`)).toBe(0);
  expect(res.status()).toBe(403);
});

test('another tenant cannot see, link or delete these documents', async ({ page }) => {
  await page.context().clearCookies();
  await apiLogin(page, USERS.inbox.partner);
  const req = page.context().request;
  expect((await req.get(`/api/flows/${FLOW_KB}/knowledge`)).status()).toBe(404);
  expect((await req.delete(`/api/flows/${FLOW_KB}/knowledge/d1d00000-0000-4000-8000-000000000043`)).status()).toBe(404);
  expect((await req.delete('/api/agent/documents/d1d00000-0000-4000-8000-000000000041')).status()).toBe(404);
  const lib = await (await req.get('/api/agent/documents/tenant')).json();
  expect(JSON.stringify(lib)).not.toContain('Dokumen Siap Uji');
  // Linking needs a target agent of the caller's tenant
  const link = await req.post('/api/agent/documents/link', { data: { sourceDocumentId: 'd1d00000-0000-4000-8000-000000000041', flowId: FLOW_LIB } });
  expect(link.status()).toBe(404);
  expect(docCount('true')).toBe(3);
});
