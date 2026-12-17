import { test, expect, type Page } from '@playwright/test';
import { TENANT, USERS, apiLogin, sql, sqlInt, dictionary, shot } from './helpers';

// Integration page (src/app/[lang]/(dashboard)/integration/page.tsx), the widget appearance settings it relies on
// (Settings > Tenant Settings, PUT /api/tenant -> GET /api/widget/config), the email delivery test
// (Settings > Email & SMTP, POST /api/email/test) and /api/assets. Tenant "PT Ops Uji" (seed/30-ops.sql).
const T = TENANT.ops;
const BASE = 'http://localhost:3901';
const i18n = dictionary('en');
const it = i18n.integration;
const st = i18n.settings;

const TENANT_DEFAULTS = `UPDATE "crm_agent_Tenant" SET name='PT Ops Uji', "aiSystemPrompt"=NULL, "humanHandoffEnabled"=true,
  "fallbackEmail"=NULL, "handoffAgentId"=NULL, "activeFlowId"=NULL, "themeBrandColor"='#801517', "themeUserBubbleColor"='#801517',
  "themeBotBubbleColor"='#ffffff', "themeBrandLogo"=NULL, "botAvatarUrl"=NULL, "widgetPosition"='right', "widgetIconUrl"=NULL,
  "visitorConfig"='{}' WHERE id='${T}'`;

async function openIntegration(page: Page) {
  await page.goto('/en/integration');
  await expect(page.getByRole('heading', { name: it.title, level: 1 })).toBeVisible();
  // tenant id comes from the client session: wait until it replaced the placeholder
  await expect(page.locator('code.select-all')).toHaveText(T);
}

const snippet = (page: Page, sectionTitle: string) =>
  page.locator('section', { has: page.getByRole('heading', { name: sectionTitle }) }).locator('pre code');

async function openSettingsTab(page: Page, tab: string) {
  await page.goto('/en/settings');
  await expect(page.getByRole('heading', { name: st.title, level: 1 })).toBeVisible();
  const loaded = page.waitForResponse((r) => r.url().endsWith('/api/tenant') && r.request().method() === 'GET');
  await page.getByRole('button', { name: tab, exact: true }).click();
  await loaded;
}

/** Input/select under a plain <label> (the settings form does not associate labels with controls). */
const underLabel = (page: Page, label: string, control = 'input[type="text"]') =>
  page.locator(`xpath=//label[normalize-space()="${label}"]/parent::div`).locator(control).first();

test.describe('integration', () => {
  test.beforeEach(async ({ page }) => {
    sql(TENANT_DEFAULTS);
    await apiLogin(page, USERS.ops.partner);
  });
  test.afterAll(() => {
    sql(TENANT_DEFAULTS);
    sql(`DELETE FROM "crm_agent_Asset" WHERE "tenantId"='${T}'`);
  });

  test('shows the tenant id; Copy puts it on the clipboard and flips to "Copied!"', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
    await openIntegration(page);
    await expect(page.getByRole('heading', { name: it.tenantIdTitle })).toBeVisible();
    const copy = page.getByTitle(it.copyTenantId);
    await expect(copy).toHaveText(it.copy);
    await copy.click();
    await expect(copy).toHaveText(it.copied);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(T);
    await expect(copy).toHaveText(it.copy, { timeout: 5_000 });
  });

  test('HTML embed snippet carries the tenant id and this server\'s URL; copy button copies it verbatim', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
    await openIntegration(page);
    const code = snippet(page, it.htmlTitle);
    await expect(code).toContainText(`tenantId: "${T}"`);
    await expect(code).toContainText(`apiUrl: "${BASE}"`);
    await expect(code).toContainText(`<script src="${BASE}/widget.js" async></script>`);
    const text = (await code.textContent())!;

    const section = page.locator('section', { has: page.getByRole('heading', { name: it.htmlTitle }) });
    await section.getByTitle(it.copyCode).click();
    await expect(section.locator('svg.text-green-400')).toBeVisible();
    // (the OS clipboard may turn \n into \r\n on Windows)
    expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')).toBe(text);
    await shot(page, 'ops-integration');

    // What the snippet points at actually works: the script and the widget config for this tenant
    const js = await page.context().request.get(`${BASE}/widget.js`);
    expect(js.status()).toBe(200);
    expect(await js.text()).toContain('CRM_AGENT_CONFIG');
    const cfg = await page.context().request.get(`/api/widget/config?tenantId=${T}`);
    expect(cfg.status()).toBe(200);
    expect((await cfg.json()).tenantName).toBe('PT Ops Uji');
  });

  test('WordPress plugin snippet embeds the tenant id', async ({ page }) => {
    // Regression guard (was a bug): the WordPress plugin reads the tenant id from get_option('saas_crm_tenant_id'), an option nothing sets
    // (no settings page, no default), so the copied plugin injects nothing until someone edits the DB
    // (src/app/[lang]/(dashboard)/integration/page.tsx:49)
    await openIntegration(page);
    const code = snippet(page, it.wpTitle);
    await expect(code).toContainText('Plugin Name: CeosuiteBOT Agent Widget');
    await expect(code).toContainText(`<script src="${BASE}/widget.js" async></script>`);
    await expect(code).toContainText(T, { timeout: 5_000 });
  });

  test('agent sees the same tenant id in the snippet', async ({ browser }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await apiLogin(page, USERS.ops.agent);
    await openIntegration(page);
    await expect(snippet(page, it.htmlTitle)).toContainText(`tenantId: "${T}"`);
    await ctx.close();
  });

  test('widget config API: 400 without tenant id, 404 for an unknown tenant, CORS open', async ({ request }) => {
    const missing = await request.get('/api/widget/config');
    expect(missing.status()).toBe(400);
    const unknown = await request.get('/api/widget/config?tenantId=00000000-0000-4000-8000-000000000000');
    expect(unknown.status()).toBe(404);
    const ok = await request.get(`/api/widget/config?tenantId=${T}`);
    expect(ok.headers()['access-control-allow-origin']).toBe('*');
    const body = await ok.json();
    expect(body).toMatchObject({ tenantId: T, primaryColor: '#801517', position: 'right', humanHandoffEnabled: true });
  });

  test('widget appearance (colors, position, icon) saves, persists after reload and reaches the widget config', async ({ page }) => {
    const stamp = Date.now().toString(16).slice(-6).padStart(6, '0');
    const brand = `#${stamp}`;
    const user = '#1a2b3c';
    const bot = '#f0f0f0';
    const icon = `https://cdn.ops-e2e.local/icon-${stamp}.png`;

    await openSettingsTab(page, st.tabTenant);
    await expect(page.getByRole('heading', { name: 'Widget Appearance' })).toBeVisible();
    await underLabel(page, 'Brand Color').fill(brand);
    await underLabel(page, 'User Bubble').fill(user);
    await underLabel(page, 'Bot Bubble').fill(bot);
    await underLabel(page, 'Widget Position', 'select').selectOption('left');
    await underLabel(page, 'Float Button Icon', 'input[type="url"]').fill(icon);
    // The colour swatch follows the text field
    await expect(underLabel(page, 'Brand Color', 'input[type="color"]')).toHaveValue(brand);

    const dialog = page.waitForEvent('dialog');
    const put = page.waitForResponse((r) => r.url().endsWith('/api/tenant') && r.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Save Settings' }).click();
    const dlg = await dialog;
    expect(dlg.message()).toBe('Tenant settings saved successfully!');
    await dlg.accept();
    expect((await put).status()).toBe(200);

    expect(sql(`SELECT "themeBrandColor","themeUserBubbleColor","themeBotBubbleColor","widgetPosition","widgetIconUrl" FROM "crm_agent_Tenant" WHERE id='${T}'`))
      .toBe([brand, user, bot, 'left', icon].join('|'));

    await page.reload();
    const loaded = page.waitForResponse((r) => r.url().endsWith('/api/tenant') && r.request().method() === 'GET');
    await page.getByRole('button', { name: st.tabTenant, exact: true }).click();
    await loaded;
    await expect(underLabel(page, 'Brand Color')).toHaveValue(brand);
    await expect(underLabel(page, 'User Bubble')).toHaveValue(user);
    await expect(underLabel(page, 'Bot Bubble')).toHaveValue(bot);
    await expect(underLabel(page, 'Widget Position', 'select')).toHaveValue('left');
    await expect(underLabel(page, 'Float Button Icon', 'input[type="url"]')).toHaveValue(icon);

    const cfg = await (await page.context().request.get(`/api/widget/config?tenantId=${T}`)).json();
    expect(cfg).toMatchObject({ primaryColor: brand, position: 'left', widgetIconUrl: icon });
  });

  test('email delivery test: with no working mail provider the UI shows the error, nothing is sent', async ({ page }) => {
    // Guard: never let a request with real credentials through (no outgoing mail from tests)
    const sent: any[] = [];
    await page.route('**/api/email/test', async (route) => {
      const body = route.request().postDataJSON();
      sent.push(body);
      const cfg = body.emailConfig || {};
      const hasCreds = !!(cfg.azure?.clientSecret || cfg.gmail?.appPassword || cfg.custom?.pass || cfg.custom?.host);
      if (hasCreds || !['azure', 'custom', 'gmail'].includes(cfg.provider)) return route.abort();
      return route.continue();
    });

    await openSettingsTab(page, st.tabEmail);
    await expect(page.getByRole('heading', { name: st.emailSmtpTabTitle })).toBeVisible();
    const recipient = page.getByPlaceholder(st.testRecipientPlaceholder);
    const send = page.getByRole('button', { name: st.sendTestEmail });

    // Client-side validation: no request for an invalid address
    await recipient.fill('not-an-email');
    await send.click();
    await expect(page.getByText(st.invalidTestEmail)).toBeVisible();
    expect(sent).toHaveLength(0);

    // Default provider (Azure) without a client secret: server refuses, UI shows the reason
    await recipient.fill('qa-recipient@ops-e2e.local');
    const res = page.waitForResponse((r) => r.url().endsWith('/api/email/test'));
    await send.click();
    expect((await res).status()).toBe(500);
    await expect(page.getByText(st.deliveryFailed)).toBeVisible();
    await expect(page.getByText(/Konfigurasi Azure Email belum lengkap/)).toBeVisible();
    await expect(send).toBeEnabled();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ testRecipient: 'qa-recipient@ops-e2e.local', emailConfig: { provider: 'azure' } });

    // Custom SMTP with nothing filled in: same graceful error, no connection attempted
    await page.getByRole('heading', { name: 'Custom SMTP' }).first().click();
    const res2 = page.waitForResponse((r) => r.url().endsWith('/api/email/test'));
    await send.click();
    expect((await res2).status()).toBe(500);
    await expect(page.getByText(/Konfigurasi Custom SMTP belum lengkap/)).toBeVisible();
    await shot(page, 'ops-email-test-error');
  });

  test('email test API: auth, validation, and the log-only provider', async ({ page, playwright }) => {
    const req = page.context().request;
    expect((await req.post('/api/email/test', { data: { testRecipient: 'nope' } })).status()).toBe(400);
    // provider "none" only logs on the server: it reports success without sending anything
    const none = await req.post('/api/email/test', { data: { testRecipient: 'qa@ops-e2e.local', emailConfig: { provider: 'none' } } });
    expect(none.status()).toBe(200);
    expect(await none.json()).toMatchObject({ success: true, provider: 'none' });
    const unknown = await req.post('/api/email/test', { data: { testRecipient: 'qa@ops-e2e.local', emailConfig: { provider: 'pigeon' } } });
    expect(unknown.status()).toBe(500);
    expect((await unknown.json()).error).toContain('pigeon');

    const anon = await playwright.request.newContext({ baseURL: BASE });
    expect((await anon.post('/api/email/test', { data: { testRecipient: 'qa@ops-e2e.local' } })).status()).toBe(401);
    await anon.dispose();
  });

  test('assets API: tenant-scoped list and create, validation, auth', async ({ page, playwright }) => {
    sql(`DELETE FROM "crm_agent_Asset" WHERE "tenantId"='${T}'`);
    const req = page.context().request;
    const name = `ops-logo-${Date.now()}.png`;
    const data = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    expect((await req.post('/api/assets', { data: { name } })).status()).toBe(400);
    const created = await req.post('/api/assets', { data: { name, data } });
    expect(created.status()).toBe(200);
    const asset = (await created.json()).asset;
    expect(asset).toMatchObject({ name, data, tenantId: T });
    expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_Asset" WHERE id='${asset.id}' AND "tenantId"='${T}'`)).toBe(1);

    const list = (await (await req.get('/api/assets')).json()).assets;
    expect(list.map((a: any) => a.id)).toContain(asset.id);
    expect(list.every((a: any) => a.tenantId === T)).toBe(true);
    expect(list.length).toBe(sqlInt(`SELECT COUNT(*) FROM "crm_agent_Asset" WHERE "tenantId"='${T}'`));

    const anon = await playwright.request.newContext({ baseURL: BASE });
    expect((await anon.get('/api/assets')).status()).toBe(401);
    expect((await anon.post('/api/assets', { data: { name, data } })).status()).toBe(401);
    await anon.dispose();
  });
});
