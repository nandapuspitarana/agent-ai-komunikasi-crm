import { test, expect, type Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { TENANT, USERS, apiLogin, dictionary, sql, sqlInt } from './helpers';

// Public visitor chat widget (/widget-ui + /api/widget/*) for TENANT.build, against seed/40-build.sql:
// the active flow "Bot Widget Uji" has a welcome menu (Harga / Lokasi) and fixedReply intents, and the
// tenant has aiEnabled = false, so every bot reply is deterministic without an LLM.

const T = TENANT.build;
const W = dictionary('en').chatWidget;
const WIDGET_URL = `/widget-ui?tenantId=${T}&mode=iframe`;
const WELCOME = 'Halo! Silakan pilih menu di bawah.';
const PRICE_REPLY = 'Harga mulai Rp 1.000.000 per bulan.';
const LOCATION_REPLY = 'Kantor kami di Jakarta Selatan.';
const FALLBACK = 'Maaf, saya belum mengerti. Silakan pilih menu.';

/** Re-applies seed/40-build.sql (TENANT.build rows only). */
function resetBuildSeed() {
  const file = fs.readFileSync(path.join(__dirname, 'seed', '40-build.sql'), 'utf8');
  sql(file.split(/\r?\n/).filter((l) => !l.trim().startsWith('--')).join('\n'));
}

const sessions = () =>
  sql(`SELECT id, status, channel, "contactId", "handoffRequested" FROM "crm_agent_ChatSession" WHERE "tenantId"='${T}' ORDER BY "createdAt"`)
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [id, status, channel, contactId, handoffRequested] = l.split('|');
      return { id, status, channel, contactId, handoffRequested: handoffRequested === 't' };
    });

const messagesOf = (sessionId: string) =>
  sql(`SELECT "senderType" || '|' || replace(content, E'\\n', ' ') FROM "crm_agent_Message" WHERE "sessionId"='${sessionId}' ORDER BY "createdAt"`)
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const i = l.indexOf('|');
      return { sender: l.slice(0, i), content: l.slice(i + 1) };
    });

async function openWidget(page: Page, query = '') {
  await page.goto(WIDGET_URL + query);
  await expect(page.getByText(WELCOME)).toBeVisible();
}

async function send(page: Page, text: string) {
  const input = page.getByPlaceholder(W.writeMessage);
  await input.fill(text);
  const res = page.waitForResponse((r) => r.url().includes('/api/widget/message') && r.request().method() === 'POST');
  await input.press('Enter');
  expect((await res).status()).toBe(200);
}

test.beforeEach(async ({ context }) => {
  resetBuildSeed();
  // The widget must not reach anything outside the local test servers.
  await context.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (route) => route.abort());
});

test('widget loads with the tenant theme, bot name and the welcome menu', async ({ page, request }) => {
  await openWidget(page);

  // Header: tenant name on the tenant brand colour (#0a7d5a)
  const title = page.getByRole('heading', { name: 'PT Builder Uji' });
  await expect(title).toBeVisible();
  const header = title.locator('xpath=ancestor::div[contains(@class,"justify-between")][1]');
  await expect(header).toHaveCSS('background-color', 'rgb(10, 125, 90)');
  await expect(page.getByText(W.botActive).first()).toBeVisible();

  // Welcome message from the active flow, with its quick replies (labels, not the sent values)
  await expect(page.getByText('Asisten Uji').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Harga', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Lokasi', exact: true })).toBeVisible();
  await expect(page.getByText('Menu: Harga')).toHaveCount(0);
  await expect(page.getByRole('button', { name: W.talkToAgentBtn })).toBeVisible();

  // Preview mode: the floating launcher uses the same colour
  await page.goto(`/widget-ui?tenantId=${T}`);
  const launcher = page.getByRole('button', { name: /Buka chat|Tutup chat/ });
  await expect(launcher).toHaveCSS('background-color', 'rgb(10, 125, 90)');

  // /api/widget/init exposes the flow identity and structured welcome options, never the system prompt
  const init = await request.post('/api/widget/init', { data: { tenantId: T } });
  expect(init.status()).toBe(200);
  const body = await init.json();
  expect(body.config).toMatchObject({
    tenantName: 'PT Builder Uji',
    botName: 'Asisten Uji',
    primaryColor: '#0a7d5a',
    welcomeMessage: WELCOME,
    welcomeMessageType: 'options',
    welcomeOptions: [
      { label: 'Harga', value: 'Menu: Harga' },
      { label: 'Lokasi', value: 'Menu: Lokasi' },
    ],
    initialFlow: { id: 'd1f00000-0000-4000-8000-000000000001', name: 'Bot Widget Uji' },
  });
  expect(JSON.stringify(body)).not.toContain('RAHASIA-PROMPT-UJI');

  // Unknown tenants are rejected
  expect((await request.get('/api/widget/config?tenantId=d0000000-0000-4000-8000-00000000ffff')).status()).toBe(404);
});

test('a visitor message creates the session and messages and gets the intent reply with quick replies', async ({ page, request }) => {
  await openWidget(page);
  expect(sessions()).toHaveLength(0);

  await send(page, 'harga');

  await expect(page.getByText(PRICE_REPLY)).toBeVisible();
  // The matched intent's quick reply is rendered as a button inside the bot bubble
  await expect(page.locator('.widget-html-content [data-quick-reply="Menu: Lokasi"]')).toHaveText('Lokasi');

  const [s] = sessions();
  expect(sessions()).toHaveLength(1);
  expect(s).toMatchObject({ status: 'bot', channel: 'widget', handoffRequested: false });
  expect(s.contactId).toMatch(/^widget_/);
  const msgs = messagesOf(s.id);
  expect(msgs.map((m) => m.sender)).toEqual(['user', 'bot']);
  expect(msgs[0].content).toBe('harga');
  expect(msgs[1].content).toContain(PRICE_REPLY);

  // A second message reuses the same session
  await send(page, 'alamat');
  await expect(page.getByText(LOCATION_REPLY)).toBeVisible();
  expect(sessions()).toHaveLength(1);
  expect(messagesOf(s.id)).toHaveLength(4);

  // The polling endpoint (/api/widget/messages) returns the transcript for this tenant only
  const poll = await request.get(`/api/widget/messages?sessionId=${s.id}&tenantId=${T}`);
  expect(poll.status()).toBe(200);
  const polled = await poll.json();
  expect(polled).toMatchObject({ success: true, sessionId: s.id, status: 'bot' });
  expect(polled.messages.map((m: any) => m.senderType)).toEqual(['user', 'bot', 'user', 'bot']);
  const foreign = await request.get(`/api/widget/messages?sessionId=${s.id}&tenantId=${TENANT.inbox}`);
  expect(foreign.status()).toBe(404);
});

test('clicking a quick reply sends its value but stores and shows its label', async ({ page }) => {
  await openWidget(page);

  // Welcome-menu button (rendered from the flow's welcomeMessageOptions)
  await page.getByRole('button', { name: 'Lokasi', exact: true }).click();
  await expect(page.getByText(LOCATION_REPLY)).toBeVisible();
  await expect(page.getByText('Lokasi', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Menu: Lokasi')).toHaveCount(0);

  const [s] = sessions();
  expect(messagesOf(s.id)).toEqual([
    { sender: 'user', content: 'Lokasi' },
    { sender: 'bot', content: LOCATION_REPLY },
  ]);

  // Quick-reply button inside a bot reply (intent options rendered as HTML)
  await send(page, 'harga');
  await expect(page.getByText(PRICE_REPLY)).toBeVisible();
  // The server drops a user message whose stored text equals one sent in the last 2 s (route.ts:287-337),
  // and this one is stored as "Lokasi" again.
  await page.waitForTimeout(2_100);
  const res = page.waitForResponse((r) => r.url().includes('/api/widget/message') && r.request().method() === 'POST');
  await page.locator('.widget-html-content [data-quick-reply="Menu: Lokasi"]').click();
  const sent = (await res).request().postDataJSON();
  expect(sent).toMatchObject({ message: 'Menu: Lokasi', displayText: 'Lokasi' });

  await expect.poll(() => messagesOf(s.id).length).toBe(6);
  const users = messagesOf(s.id).filter((m) => m.sender === 'user').map((m) => m.content);
  expect(users).toEqual(['Lokasi', 'harga', 'Lokasi']);
  expect(messagesOf(s.id)[5]).toEqual({ sender: 'bot', content: LOCATION_REPLY });
});

test('an unmatched message without AI gets the flow fallback and stays with the bot', async ({ page }) => {
  await openWidget(page);
  await send(page, 'qwerty zxcv tidak dikenal');
  await expect(page.getByText(FALLBACK)).toBeVisible();
  const [s] = sessions();
  expect(s.status).toBe('bot');
  expect(messagesOf(s.id)[1]).toEqual({ sender: 'bot', content: FALLBACK });
  await expect(page.getByRole('button', { name: W.talkToAgentBtn })).toBeVisible();
});

test('"Talk to Human Agent" hands the chat over: the session goes to the queue', async ({ page }) => {
  await openWidget(page);
  await page.getByRole('button', { name: W.talkToAgentBtn }).click();

  await expect(page.getByText('I would like to speak with a human agent')).toBeVisible();
  await expect(page.getByText(/connect you with our customer support team/)).toBeVisible();
  await expect(page.getByText(W.queueMessage)).toBeVisible();
  await expect(page.getByText(W.waitingAgent).first()).toBeVisible();
  await expect(page.getByRole('button', { name: W.talkToAgentBtn })).toHaveCount(0);
  await expect(page.getByPlaceholder(W.queueMessage)).toBeVisible();

  const [s] = sessions();
  expect(s.status).toBe('queue');
  expect(messagesOf(s.id).map((m) => m.sender)).toEqual(['user', 'bot']);
});

test('a handoff request sets ChatSession.handoffRequested', async ({ page, request }) => {
  // Regression guard (was a bug): a handoff only sets status = 'queue'; handoffRequested is never written, so it stays false and
  // GET /api/widget/message always reports handoffRequested: false (src/app/api/widget/message/route.ts:636-639,
  // :989-992; read at :131).
  await openWidget(page);
  await page.getByRole('button', { name: W.talkToAgentBtn }).click();
  await expect(page.getByText(W.queueMessage)).toBeVisible();

  const [s] = sessions();
  expect(s.status).toBe('queue');
  const polled = await (await request.get(`/api/widget/messages?sessionId=${s.id}&tenantId=${T}`)).json();
  expect(polled.handoffRequested).toBe(true);
  expect(s.handoffRequested).toBe(true);
});

test('the contact form (handoff disabled) stores the inquiry and fills the visitor profile', async ({ page }) => {
  const run = Date.now();
  const email = `budi.${run}@example.test`;
  sql(`UPDATE "crm_agent_Tenant" SET "humanHandoffEnabled"=false, "visitorConfig"='{"contactForm":{"enabled":true,"buttonLabel":"Kirim Laporan Uji","formTitle":"Form Kontak Uji","categories":["Pertanyaan Umum","Kendala Teknis"]}}' WHERE id='${T}'`);

  await openWidget(page, `&userName=${encodeURIComponent('Budi Santoso')}&email=${encodeURIComponent(email)}&company=${encodeURIComponent('PT Contoh')}`);

  // A first chat message creates the (still anonymous) visitor profile
  await send(page, 'harga');
  await expect(page.getByText(PRICE_REPLY)).toBeVisible();
  const [s] = sessions();
  const profile = () =>
    sql(`SELECT coalesce(name,''), coalesce(email,''), coalesce("lastIntent",''), metadata->>'company', metadata->>'lastInquiryCategory', metadata->>'lastInquiryDescription' FROM "crm_agent_VisitorProfile" WHERE "tenantId"='${T}' AND "contactId"='${s.contactId}'`);
  await expect.poll(() => sqlInt(`SELECT COUNT(*) FROM "crm_agent_VisitorProfile" WHERE "tenantId"='${T}' AND "contactId"='${s.contactId}'`)).toBe(1);
  expect(profile().split('|').slice(0, 2)).toEqual(['', '']);

  // The handoff button opens the contact form instead of queueing
  await page.getByRole('button', { name: 'Kirim Laporan Uji' }).click();
  await expect(page.getByRole('heading', { name: 'Form Kontak Uji' })).toBeVisible();
  await expect(page.getByText('Budi Santoso (PT Contoh)')).toBeVisible();
  await page.locator('form select').selectOption('Kendala Teknis');
  const desc = `AC di ruang rapat mati ${run}`;
  await page.getByPlaceholder(W.descriptionPlaceholder).fill(desc);
  const res = page.waitForResponse('**/api/widget/contact-submit');
  await page.getByRole('button', { name: W.submitBtn }).click();
  expect((await res).status()).toBe(200);

  await expect(page.getByText(`Thank you Budi Santoso! Your message and report regarding "Kendala Teknis"`)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Form Kontak Uji' })).toHaveCount(0);

  // Same session; inquiry + confirmation appended; profile updated with name/email/company and the inquiry
  expect(sessions()).toHaveLength(1);
  const msgs = messagesOf(s.id);
  expect(msgs).toHaveLength(4);
  expect(msgs[2].sender).toBe('user');
  expect(msgs[2].content).toContain('[Inquiry / Issue Report to Company]');
  expect(msgs[2].content).toContain(`• Description: ${desc}`);
  expect(msgs[3].sender).toBe('bot');
  expect(profile().split('|')).toEqual(['Budi Santoso', email, 'Kendala Teknis', 'PT Contoh', 'Kendala Teknis', desc]);
  expect(sql(`SELECT "leadClassification" FROM "crm_agent_VisitorProfile" WHERE "tenantId"='${T}' AND "contactId"='${s.contactId}'`)).toBe('support');
});

test('the visitor endpoint creates the profile once and counts later visits', async ({ request }) => {
  const contactId = `widget_visitor_${Date.now()}`;
  const post = (data: object) => request.post('/api/widget/visitor', { data: { tenantId: T, contactId, ...data } });
  expect((await post({ deviceType: 'desktop', browserName: 'Chrome', pageUrl: 'https://contoh.test/harga' })).status()).toBe(200);
  expect(sql(`SELECT "deviceType", "browserName", "pageUrl", sessions FROM "crm_agent_VisitorProfile" WHERE "tenantId"='${T}' AND "contactId"='${contactId}'`))
    .toBe('desktop|Chrome|https://contoh.test/harga|1');
  expect((await post({ deviceType: 'mobile' })).status()).toBe(200);
  expect(sql(`SELECT "deviceType", sessions FROM "crm_agent_VisitorProfile" WHERE "tenantId"='${T}' AND "contactId"='${contactId}'`)).toBe('mobile|2');
  expect((await request.post('/api/widget/visitor', { data: { tenantId: T } })).status()).toBe(400);
});

test('HTML typed by a visitor is shown as text and never executed (widget and agent inbox)', async ({ page }) => {
  const payload = `<img src=x onerror="window.__xssWidget=1"><b>tebal-uji</b>`;
  await openWidget(page);
  await send(page, payload);
  await expect(page.getByText(FALLBACK)).toBeVisible();

  // Widget: the visitor bubble shows the literal markup; nothing was injected or run
  await expect(page.getByText(payload, { exact: true })).toBeVisible();
  await expect(page.locator('img[src="x"]')).toHaveCount(0);
  await expect(page.locator('b', { hasText: 'tebal-uji' })).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__xssWidget)).toBeUndefined();

  // Stored verbatim
  const [s] = sessions();
  expect(messagesOf(s.id)[0]).toEqual({ sender: 'user', content: payload });

  // Agent inbox renders the same message sanitized
  await apiLogin(page, USERS.build.agent);
  await page.goto('/en/inbox');
  await page.getByRole('button', { name: new RegExp(s.contactId) }).click();
  await expect(page.getByText('tebal-uji').last()).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.locator('img[onerror]')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__xssWidget)).toBeUndefined();
});

test('a widget conversation appears in the agent inbox of the tenant agent', async ({ page }) => {
  await openWidget(page);
  await send(page, 'harga');
  await expect(page.getByText(PRICE_REPLY)).toBeVisible();
  await page.getByRole('button', { name: 'Lokasi', exact: true }).first().click();
  await expect(page.getByText(LOCATION_REPLY)).toBeVisible();
  const [s] = sessions();

  await apiLogin(page, USERS.build.agent);
  await page.goto('/en/inbox');
  await page.reload();
  const row = page.getByRole('button', { name: new RegExp(s.contactId) });
  await expect(row).toBeVisible();
  await expect(row).toContainText('widget');
  await row.click();
  await expect(page.getByText(PRICE_REPLY).last()).toBeVisible();
  await expect(page.getByText(LOCATION_REPLY).last()).toBeVisible();
});
