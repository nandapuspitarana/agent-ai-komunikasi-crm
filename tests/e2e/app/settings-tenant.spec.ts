import { test, expect, request as pwRequest, type Page } from '@playwright/test';
import { TENANT, USERS, apiLogin, sql, dictionary, shot } from './helpers';

// Settings > Tenant Settings / Email & SMTP / Prospek (src/app/[lang]/(dashboard)/settings/page.tsx,
// src/components/settings/*) and GET/PUT /api/tenant, checked through the DB and GET /api/widget/config.
// Tenant "PT Ops Uji" (seed/30-ops.sql); every test starts from and leaves the tenant's default settings.
const T = TENANT.ops;
const BASE = 'http://localhost:3901';
const st = dictionary('en').settings;
const vi = dictionary('en').visitors;

const TENANT_DEFAULTS = `UPDATE "crm_agent_Tenant" SET name='PT Ops Uji', "aiSystemPrompt"=NULL, "humanHandoffEnabled"=true,
  "fallbackEmail"=NULL, "handoffAgentId"=NULL, "activeFlowId"=NULL, "themeBrandColor"='#801517', "themeUserBubbleColor"='#801517',
  "themeBotBubbleColor"='#ffffff', "themeBrandLogo"=NULL, "botAvatarUrl"=NULL, "widgetPosition"='right', "widgetIconUrl"=NULL,
  "visitorConfig"='{}' WHERE id='${T}'`;
const tenantCol = (expr: string) => sql(`SELECT ${expr} FROM "crm_agent_Tenant" WHERE id='${T}'`);

async function openTab(page: Page, tab: string) {
  await page.goto('/en/settings');
  await expect(page.getByRole('heading', { name: st.title, level: 1 })).toBeVisible();
  const loaded = page.waitForResponse((r) => r.url().endsWith('/api/tenant') && r.request().method() === 'GET');
  await page.getByRole('button', { name: tab, exact: true }).click();
  await loaded;
}

/** Clicks a save button and accepts the "saved" alert; returns the alert text. */
async function saveWithAlert(page: Page, button: string) {
  const dialog = page.waitForEvent('dialog');
  const put = page.waitForResponse((r) => r.url().endsWith('/api/tenant') && r.request().method() === 'PUT');
  await page.getByRole('button', { name: button }).click();
  const dlg = await dialog;
  const msg = dlg.message();
  await dlg.accept();
  expect((await put).status()).toBe(200);
  return msg;
}

const widgetConfig = async (page: Page) => (await page.context().request.get(`/api/widget/config?tenantId=${T}`)).json();
const underLabel = (page: Page, label: string, control: string) =>
  page.locator(`xpath=//label[normalize-space()="${label}"]/parent::div`).locator(control).first();

test.describe('settings: tenant & AI', () => {
  test.beforeEach(async ({ page }) => {
    sql(TENANT_DEFAULTS);
    await apiLogin(page, USERS.ops.partner);
  });
  test.afterEach(() => sql(TENANT_DEFAULTS));

  test('tenant name, AI system prompt and the handoff-off funnel form save and persist (DB + widget config)', async ({ page }) => {
    const stamp = Date.now();
    const name = `PT Ops Uji ${stamp}`;
    const prompt = `Kamu adalah asisten PT Ops Uji. Jawab singkat. #${stamp}`;
    const fallback = `support-${stamp}@ops-e2e.local`;

    await openTab(page, st.tabTenant);
    await underLabel(page, 'Tenant Name', 'input').fill(name);
    await page.getByPlaceholder('You are a helpful assistant...').fill(prompt);

    const handoff = page.getByRole('switch');
    await expect(handoff).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByText(st.defaultHandoffAgent)).toBeVisible();
    await handoff.click();
    await expect(handoff).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByText(st.defaultHandoffAgent)).toHaveCount(0);

    await page.getByPlaceholder('support@domain.com').fill(fallback);
    await page.getByPlaceholder(st.buttonLabelPlaceholder).fill('Kirim Laporan Ops');
    await page.getByPlaceholder(st.formTitlePlaceholder).fill('Form Laporan Ops');
    await page.getByPlaceholder(st.issueCategoriesPlaceholder).fill('Produk, Tagihan, Lainnya');
    await page.getByPlaceholder(st.autoReplyPlaceholder).fill('Terima kasih {name}, laporan {category} diterima.');
    const inApp = page.locator(`xpath=//span[normalize-space()="${st.inAppFormToggle}"]/ancestor::div[contains(@class,"justify-between")][1]//input[@type="checkbox"]`);
    await expect(inApp).toBeChecked();
    await inApp.uncheck();
    await shot(page, 'ops-settings-tenant-filled');

    expect(await saveWithAlert(page, 'Save Settings')).toBe('Tenant settings saved successfully!');

    expect(tenantCol(`name, "aiSystemPrompt", "humanHandoffEnabled", "fallbackEmail"`)).toBe([name, prompt, 'f', fallback].join('|'));
    const cf = JSON.parse(tenantCol(`"visitorConfig"->'contactForm'`));
    expect(cf).toMatchObject({
      enabled: false, buttonLabel: 'Kirim Laporan Ops', formTitle: 'Form Laporan Ops',
      categories: ['Produk', 'Tagihan', 'Lainnya'], autoReplyTemplate: 'Terima kasih {name}, laporan {category} diterima.',
    });

    // The widget gets it
    const cfg = await widgetConfig(page);
    expect(cfg).toMatchObject({ tenantName: name, humanHandoffEnabled: false, fallbackEmail: fallback });
    expect(cfg.contactForm).toMatchObject({ enabled: false, buttonLabel: 'Kirim Laporan Ops' });

    // Reload: the form shows the saved values
    await page.reload();
    const loaded = page.waitForResponse((r) => r.url().endsWith('/api/tenant') && r.request().method() === 'GET');
    await page.getByRole('button', { name: st.tabTenant, exact: true }).click();
    await loaded;
    await expect(underLabel(page, 'Tenant Name', 'input')).toHaveValue(name);
    await expect(page.getByPlaceholder('You are a helpful assistant...')).toHaveValue(prompt);
    await expect(page.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByPlaceholder('support@domain.com')).toHaveValue(fallback);
    await expect(page.getByPlaceholder(st.buttonLabelPlaceholder)).toHaveValue('Kirim Laporan Ops');
    await expect(page.getByPlaceholder(st.formTitlePlaceholder)).toHaveValue('Form Laporan Ops');
    await expect(page.getByPlaceholder(st.issueCategoriesPlaceholder)).toHaveValue('Produk, Tagihan, Lainnya');
    await expect(inApp).not.toBeChecked();
  });

  test('handoff on: the default handoff agent is chosen from the tenant\'s users and saved', async ({ page }) => {
    await openTab(page, st.tabTenant);
    const select = underLabel(page, st.defaultHandoffAgent, 'select');
    await expect(select).toHaveValue('');
    // only this tenant's users are offered (the list arrives with GET /api/users, after the tab renders)
    await expect(select.locator('option', { hasText: 'Ops Agent (AGENT)' })).toHaveCount(1);
    const options = await select.locator('option').allTextContents();
    expect(options).toContain('Ops Agent (AGENT)');
    expect(options.some((o) => o.startsWith('Inbox '))).toBe(false);
    await select.selectOption({ label: 'Ops Agent (AGENT)' });
    await saveWithAlert(page, 'Save Settings');
    expect(tenantCol(`"handoffAgentId", "humanHandoffEnabled"`)).toBe('u-ops-ag|t');
    expect((await widgetConfig(page)).humanHandoffEnabled).toBe(true);

    await page.reload();
    await page.getByRole('button', { name: st.tabTenant, exact: true }).click();
    await expect(underLabel(page, st.defaultHandoffAgent, 'select')).toHaveValue('u-ops-ag');
  });

  test('tenant language switches the widget language and the default funnel texts', async ({ page }) => {
    await openTab(page, st.tabTenant);
    await underLabel(page, st.tenantLanguage, 'select').selectOption('id');
    await saveWithAlert(page, 'Save Settings');
    expect(tenantCol(`"visitorConfig"->>'language'`)).toBe('id');
    const cf = JSON.parse(tenantCol(`"visitorConfig"->'contactForm'`));
    expect(cf).toMatchObject({ formTitle: 'Hubungi Perusahaan / Laporan', buttonLabel: 'Kirim Email ke Perusahaan' });
    expect(cf.categories).toContain('Kendala Teknis');
    expect((await widgetConfig(page)).language).toBe('id');
  });

  test('visitor collection settings (Prospek tab): turning geolocation off saves and reaches the widget', async ({ page }) => {
    await openTab(page, 'Prospek');
    await expect(page.getByRole('heading', { name: 'Visitor Collection Settings' })).toBeVisible();
    const geo = page.getByRole('checkbox', { name: new RegExp(vi.enableGeo.replace(/[()]/g, '\\$&')) });
    await expect(geo).toBeChecked();
    expect((await widgetConfig(page)).layer1_geolocation).toBe(true);
    await geo.uncheck();
    expect(await saveWithAlert(page, 'Save Configuration')).toBe('Tenant settings saved successfully!');
    expect(tenantCol(`"visitorConfig"->>'layer1_geolocation'`)).toBe('false');
    expect((await widgetConfig(page)).layer1_geolocation).toBe(false);

    await page.reload();
    await page.getByRole('button', { name: 'Prospek', exact: true }).click();
    await expect(page.getByRole('checkbox', { name: new RegExp(vi.enableGeo.replace(/[()]/g, '\\$&')) })).not.toBeChecked();
  });

  test('Email & SMTP tab: provider choice and the official support email are saved', async ({ page }) => {
    const support = `cs-${Date.now()}@ops-e2e.local`;
    await openTab(page, st.tabEmail);
    await page.getByRole('heading', { name: 'Custom SMTP Server' }).click();
    await expect(page.getByText(/Active Provider:\s*CUSTOM/i)).toBeVisible();
    await page.getByPlaceholder('support@ceosuite.com').fill(support);
    expect(await saveWithAlert(page, st.saveEmailConfigBtn)).toBe('Tenant settings saved successfully!');
    expect(tenantCol(`"fallbackEmail", "visitorConfig"->'emailConfig'->>'provider'`)).toBe(`${support}|custom`);
  });

  test('tenant API: 401 without a session', async () => {
    const anon = await pwRequest.newContext({ baseURL: BASE });
    expect((await anon.get('/api/tenant')).status()).toBe(401);
    expect((await anon.put('/api/tenant', { data: { aiSystemPrompt: 'anon' } })).status()).toBe(401);
    await anon.dispose();
    expect(tenantCol(`"aiSystemPrompt" IS NULL`)).toBe('t');
  });

  test('agent cannot change tenant settings', async ({ browser }) => {
    // Regression guard (was a bug): PUT /api/tenant has no role check, so any AGENT can rewrite the tenant's name, AI system prompt,
    // handoff, mail settings and widget look (src/app/api/tenant/route.ts:53-88)
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      await apiLogin(page, USERS.ops.agent);
      const res = await page.context().request.put('/api/tenant', { data: { aiSystemPrompt: 'agent-was-here' } });
      expect(tenantCol(`COALESCE("aiSystemPrompt", '')`)).not.toBe('agent-was-here');
      expect(res.status()).toBe(403);
    } finally {
      await ctx.close();
      sql(TENANT_DEFAULTS);
    }
  });

  test('agent does not receive the tenant\'s mail credentials', async ({ browser }) => {
    // Regression guard (was a bug): GET /api/tenant returns the whole visitorConfig, including emailConfig secrets (SMTP / Gmail passwords,
    // Azure client secret), to every signed-in user of the tenant, agents included (src/app/api/tenant/route.ts:6-46)
    sql(`UPDATE "crm_agent_Tenant" SET "visitorConfig"='{"emailConfig":{"provider":"custom","custom":{"host":"smtp.ops-e2e.local","port":587,"user":"ops","pass":"ops-secret-xyz"}}}' WHERE id='${T}'`);
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      await apiLogin(page, USERS.ops.agent);
      const res = await page.context().request.get('/api/tenant');
      expect(res.status()).toBe(200);
      expect(await res.text()).not.toContain('ops-secret-xyz');
    } finally {
      await ctx.close();
    }
  });
});
