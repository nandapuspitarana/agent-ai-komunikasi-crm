import { test, expect, type Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { TENANT, USERS, apiLogin, sql, sqlInt } from './helpers';

// Agent builder (/[lang]/agent/builder?id=…, tab "Intents & QnA"): intents of every response type,
// training phrases, custom payload, save through POST /api/flows and reload; for TENANT.build against
// seed/40-build.sql.

const T = TENANT.build;
const FLOW = {
  builder: 'd1f00000-0000-4000-8000-000000000002',
  meta: 'd1f00000-0000-4000-8000-000000000003',
  empty: 'd1f00000-0000-4000-8000-000000000005',
} as const;

function resetBuildSeed() {
  const file = fs.readFileSync(path.join(__dirname, 'seed', '40-build.sql'), 'utf8');
  sql(file.split(/\r?\n/).filter((l) => !l.trim().startsWith('--')).join('\n'));
}

function acceptDialogs(page: Page): string[] {
  const seen: string[] = [];
  page.on('dialog', (d) => {
    seen.push(d.message());
    void d.accept();
  });
  return seen;
}

async function openIntents(page: Page, flowId: string, agentName: string) {
  await page.goto(`/en/agent/builder?id=${flowId}`);
  await expect(page.locator('label', { hasText: /^Agent Name$/ }).locator('xpath=following-sibling::input[1]')).toHaveValue(agentName);
  await page.getByRole('button', { name: 'Intents & QnA' }).click();
  await expect(page.getByRole('heading', { name: 'Intents & Dialogue Map' })).toBeVisible();
}

/** The intent cards of the left pane, by intent name. */
const intentCard = (page: Page, name: string) =>
  page.locator('div.cursor-pointer.group').filter({ has: page.locator('h4', { hasText: new RegExp(`^${name}$`) }) });

const nameInput = (page: Page) => page.getByPlaceholder(/^Intent name/i);
const messageContent = (page: Page) => page.locator('#intent-message-content');
const phraseInputs = (page: Page) => page.getByPlaceholder(/^(Contoh: Berapa harga sewa private office\?|e\.g\. How much is a private office per month\?)$/);
const typeOption = (page: Page, desc: string | RegExp) => page.locator('fieldset label').filter({ hasText: desc });

async function save(page: Page, dialogs: string[]) {
  const before = dialogs.length;
  const res = page.waitForResponse((r) => r.url().endsWith('/api/flows') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  expect((await res).status()).toBe(200);
  await expect.poll(() => dialogs.slice(before)).toContain('Flow saved successfully!');
}

async function addIntent(page: Page, name: string, phrases: string[]) {
  await page.getByRole('button', { name: 'Add New Intent' }).click();
  await expect(nameInput(page)).toHaveValue('New Intent');
  await nameInput(page).fill(name);
  await page.getByRole('button', { name: /^Training phrases/i }).click();
  await expect(phraseInputs(page)).toHaveCount(1);
  await phraseInputs(page).first().fill(phrases[0]);
  for (const p of phrases.slice(1)) {
    await page.getByRole('button', { name: /^(Add Expression|Add phrase)$/ }).click();
    await phraseInputs(page).last().fill(p);
  }
  await page.getByRole('button', { name: /^Agent response$/i }).click();
}

type IntentRow = { name: string; type: string; response: string; options: string; phrases: string; payload: string; meta: any };
function intentsInDb(flowId: string): Record<string, IntentRow> {
  const rows = sql(
    `SELECT json_build_object('name', name, 'type', "responseType", 'response', response, 'options', coalesce(options, ''),
            'phrases', array_to_string("trainingPhrases", ';'), 'payload', coalesce(metadata->>'customPayload', ''), 'meta', metadata)::text
     FROM "crm_agent_Intent" WHERE "flowId"='${flowId}' ORDER BY name`
  ).split('\n').filter(Boolean).map((l) => JSON.parse(l) as IntentRow);
  return Object.fromEntries(rows.map((r) => [r.name, r]));
}

test.beforeEach(async ({ page }) => {
  resetBuildSeed();
  await apiLogin(page, USERS.build.partner);
});

test('opening a seeded flow shows its intents, response types, phrases and quick replies', async ({ page }) => {
  await openIntents(page, FLOW.builder, 'Bot Builder Uji');
  await expect(page.getByText('Custom Intents (2)')).toBeVisible();
  await expect(intentCard(page, 'Sapaan')).toContainText('Text');
  await expect(intentCard(page, 'Sapaan')).toContainText('"halo"');
  await expect(intentCard(page, 'Sapaan')).toContainText('2 phrases');
  await expect(intentCard(page, 'Pilih Paket')).toContainText('Quick Reply');

  await intentCard(page, 'Pilih Paket').click();
  await expect(nameInput(page)).toHaveValue('Pilih Paket');
  await expect(messageContent(page)).toHaveValue('Silakan pilih paket:');
  await expect(page.getByRole('radio', { name: /Quick Reply/i })).toBeChecked();
  await expect(page.getByLabel('Button 1 label (shown to visitor)')).toHaveValue('Basic');
  await expect(page.getByLabel('Button 1 value (sent to bot)')).toHaveValue('Paket Basic');
  await expect(page.getByLabel('Button 2 label (shown to visitor)')).toHaveValue('Premium');

  await intentCard(page, 'Sapaan').click();
  await expect(messageContent(page)).toHaveValue('Halo juga! Ada yang bisa dibantu?');
  await page.getByRole('button', { name: /^Training phrases/i }).click();
  await expect(phraseInputs(page)).toHaveCount(2);
  await expect(phraseInputs(page).nth(1)).toHaveValue('hai');

  // Search filters the list
  await page.getByPlaceholder('Cari nama intent / pertanyaan...').fill('paket');
  await expect(page.getByText('Custom Intents (1)')).toBeVisible();
  await expect(intentCard(page, 'Sapaan')).toHaveCount(0);
});

test('intents of every response type are saved and come back identical after a reload', async ({ page }) => {
  const dialogs = acceptDialogs(page);
  await openIntents(page, FLOW.empty, 'Bot Pustaka Uji');
  await expect(page.getByText('Custom Intents (0)')).toBeVisible();

  // 1. Text, two training phrases and a custom payload
  await addIntent(page, 'Jam Buka', ['jam buka', 'buka jam berapa']);
  await messageContent(page).fill('Kami buka pukul 08.00-17.00.');
  await page.getByRole('button', { name: /^Advanced payload/i }).click();
  await page.getByPlaceholder(/"action": "open_modal"/).fill('{"action":"open_hours"}');

  // 2. Quick Reply with a Label|Value button and a plain one
  await addIntent(page, 'Menu Utama', ['menu']);
  await typeOption(page, /Quick reply/i).click();
  await expect(page.getByRole('radio', { name: /Quick Reply/i })).toBeChecked();
  await messageContent(page).fill('Pilih salah satu:');
  await page.getByLabel('Button 1 label (shown to visitor)').fill('Harga');
  await page.getByLabel('Button 1 value (sent to bot)').fill('Menu Harga');
  await page.getByRole('button', { name: /^Add button$/i }).click();
  await page.getByLabel('Button 2 label (shown to visitor)').fill('Lokasi');

  // 3. Info Card
  await addIntent(page, 'Info Kantor', ['kantor']);
  await typeOption(page, /Info card/i).click();
  await page.getByLabel(/^Card title/i).fill('Kantor Pusat');
  await page.getByLabel(/^Description/i).fill('Gedung A lantai 3');
  await page.getByLabel(/^Link( URL)?\b/i).fill('https://contoh.test/kantor');
  await page.getByRole('button', { name: /Generate card HTML/i }).click();
  await expect(page.getByLabel(/^(Generated|Card|Form) HTML/i)).toHaveValue(/card-title'>Kantor Pusat</);

  // 4. Lead Form
  await addIntent(page, 'Daftar', ['daftar']);
  await typeOption(page, /Lead form/i).click();
  await page.getByLabel('Field 1 label').fill('Email');
  await page.getByLabel('Field 1 placeholder').fill('Email Anda');
  await page.getByLabel('Field 1 type').selectOption('email');
  await page.getByLabel('Field 1 required').check();
  await page.getByRole('button', { name: /Generate form HTML/i }).click();
  await expect(page.getByLabel(/^(Generated|Card|Form) HTML/i)).toHaveValue(/type='email' name='email'/);

  await expect(page.getByText('Custom Intents (4)')).toBeVisible();
  await save(page, dialogs);

  const db = intentsInDb(FLOW.empty);
  expect(Object.keys(db)).toEqual(['Daftar', 'Info Kantor', 'Jam Buka', 'Menu Utama']);
  expect(db['Jam Buka']).toMatchObject({ type: 'text', response: 'Kami buka pukul 08.00-17.00.', phrases: 'jam buka;buka jam berapa', payload: '{"action":"open_hours"}' });
  expect(db['Menu Utama']).toMatchObject({ type: 'options', response: 'Pilih salah satu:', options: 'Harga|Menu Harga, Lokasi', phrases: 'menu' });
  expect(db['Info Kantor'].type).toBe('card');
  expect(db['Info Kantor'].response).toContain("<div class='card-title'>Kantor Pusat</div>");
  expect(db['Info Kantor'].response).toContain('Gedung A lantai 3');
  expect(db['Info Kantor'].response).toContain('https://contoh.test/kantor');
  expect(db['Daftar'].type).toBe('form');
  expect(db['Daftar'].response).toContain("<input type='email' name='email' placeholder='Email Anda' class='form-card_input' required/>");

  // Reload: the same data is loaded back into the builder
  await openIntents(page, FLOW.empty, 'Bot Pustaka Uji');
  await expect(page.getByText('Custom Intents (4)')).toBeVisible();
  await expect(intentCard(page, 'Info Kantor')).toContainText('Info Card');
  await expect(intentCard(page, 'Daftar')).toContainText('Lead Form');

  await intentCard(page, 'Jam Buka').click();
  await expect(messageContent(page)).toHaveValue('Kami buka pukul 08.00-17.00.');
  await page.getByRole('button', { name: /^Training phrases/i }).click();
  await expect(phraseInputs(page)).toHaveCount(2);
  await expect(phraseInputs(page).first()).toHaveValue('jam buka');
  await expect(phraseInputs(page).last()).toHaveValue('buka jam berapa');
  await page.getByRole('button', { name: /^Advanced payload/i }).click();
  await expect(page.getByPlaceholder(/"action": "open_modal"/)).toHaveValue('{"action":"open_hours"}');
  await page.getByRole('button', { name: /^Agent response$/i }).click();

  await intentCard(page, 'Menu Utama').click();
  await expect(page.getByLabel('Button 1 label (shown to visitor)')).toHaveValue('Harga');
  await expect(page.getByLabel('Button 1 value (sent to bot)')).toHaveValue('Menu Harga');
  await expect(page.getByLabel('Button 2 label (shown to visitor)')).toHaveValue('Lokasi');

  await intentCard(page, 'Info Kantor').click();
  await expect(page.getByLabel(/^Card title/i)).toHaveValue('Kantor Pusat');
  await expect(page.getByLabel(/^Description/i)).toHaveValue('Gedung A lantai 3');
  await expect(page.getByLabel(/^Link( URL)?\b/i)).toHaveValue('https://contoh.test/kantor');

  await intentCard(page, 'Daftar').click();
  await expect(page.getByLabel('Field 1 label')).toHaveValue('Email');
  await expect(page.getByLabel('Field 1 placeholder')).toHaveValue('Email Anda');
  await expect(page.getByLabel('Field 1 type')).toHaveValue('email');
  await expect(page.getByLabel('Field 1 required')).toBeChecked();
});

test('editing an intent and removing another are saved', async ({ page }) => {
  const dialogs = acceptDialogs(page);
  await openIntents(page, FLOW.builder, 'Bot Builder Uji');

  await intentCard(page, 'Pilih Paket').click();
  await nameInput(page).fill('Pilih Paket Baru');
  await messageContent(page).fill('Paket mana yang Anda mau?');
  await page.getByRole('button', { name: 'Remove button 2 (Premium)' }).click();
  await page.getByRole('button', { name: /^Training phrases/i }).click();
  await page.getByRole('button', { name: /^(Add Expression|Add phrase)$/ }).click();
  await phraseInputs(page).last().fill('pilihan paket');
  await page.getByRole('button', { name: /^Agent response$/i }).click();

  const sapaan = intentCard(page, 'Sapaan');
  await sapaan.hover();
  await sapaan.getByTitle('Hapus intent').click();
  await expect(page.getByText('Custom Intents (1)')).toBeVisible();

  await save(page, dialogs);
  const db = intentsInDb(FLOW.builder);
  expect(Object.keys(db)).toEqual(['Pilih Paket Baru']);
  expect(db['Pilih Paket Baru']).toMatchObject({ type: 'options', response: 'Paket mana yang Anda mau?', options: 'Basic|Paket Basic', phrases: 'paket;pilihan paket' });
  expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_Flow" WHERE "tenantId"='${T}'`)).toBe(5);
});

test('saving a flow keeps intent metadata (fixedReply, centre, category) and the flow sourceHash', async ({ page }) => {
  // Regression guard (was a bug): POST /api/flows recreates every intent with metadata { customPayload } only and replaces the flow
  // metadata with { nodes, edges } (read from the body top level, so both are undefined), dropping fixedReply /
  // centre / category and metadata.sourceHash (src/app/api/flows/route.ts:123 and :138; create path :168, :184).
  // See docs/superpowers/specs/2026-11-25-agent-canvas-connect-reorder-design.md.
  const dialogs = acceptDialogs(page);
  await openIntents(page, FLOW.meta, 'Bot Metadata Uji');
  await expect(intentCard(page, 'City Directory: Jakarta')).toBeVisible();
  await save(page, dialogs);

  expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_Intent" WHERE "flowId"='${FLOW.meta}'`)).toBe(1);
  const meta = intentsInDb(FLOW.meta)['City Directory: Jakarta'].meta;
  expect(sql(`SELECT metadata->>'sourceHash' FROM "crm_agent_Flow" WHERE id='${FLOW.meta}'`)).toBe('sha-uji-123');
  expect(meta).toMatchObject({ fixedReply: true, centre: 'Jakarta Pusat', category: 'sales' });
});
