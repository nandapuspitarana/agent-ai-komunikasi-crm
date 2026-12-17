import { test, expect, request as pwRequest, type Page, type Locator } from '@playwright/test';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { USERS, apiLogin, dictionary, sql, sqlInt } from './helpers';

// Super Admin "Add tenant": src/components/admin/AddTenantDialog.tsx, src/app/[lang]/(dashboard)/admin/page.tsx,
// POST src/app/api/admin/tenants/route.ts (validation in src/lib/admin-tenant-input.ts).
// Every tenant created here is named 'E2E Auth New <tag>' with owner 'auth.new.<tag>@app-e2e.local' and is
// deleted again after each test (seed/10-auth.sql removes leftovers of an aborted run too).

const ta = dictionary('en').admin;
const OWNER_PASSWORD = 'Pemilik-Pass-123!';

function applyAuthSeed() {
  execFileSync('docker', ['exec', '-i', 'billing-e2e-pg', 'psql', '-U', 'postgres', '-d', 'crm_app_e2e', '-v', 'ON_ERROR_STOP=1', '-q'], {
    input: fs.readFileSync(path.join(__dirname, 'seed', '10-auth.sql')),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function cleanupCreated() {
  sql(`DELETE FROM "crm_agent_AuditLog" WHERE "userId" IN (SELECT id FROM "crm_agent_User" WHERE lower(email) LIKE 'auth.new.%@app-e2e.local')
         OR "performedById" IN (SELECT id FROM "crm_agent_User" WHERE lower(email) LIKE 'auth.new.%@app-e2e.local');
       DELETE FROM "crm_agent_User" WHERE lower(email) LIKE 'auth.new.%@app-e2e.local'
         OR "tenantId" IN (SELECT id FROM "crm_agent_Tenant" WHERE name LIKE 'E2E Auth New %');
       DELETE FROM "crm_agent_Tenant" WHERE name LIKE 'E2E Auth New %'`);
}

let seq = 0;
function unique() {
  const tag = `${Date.now().toString(36)}${(seq++).toString(36)}`;
  return { tag, tenantName: `E2E Auth New ${tag}`, email: `auth.new.${tag}@app-e2e.local` };
}

async function openAdmin(page: Page) {
  await page.context().clearCookies();
  await apiLogin(page, USERS.superAdmin);
  await page.goto('/en/admin');
  await expect(page.getByRole('heading', { name: ta.title })).toBeVisible();
  // wait for the first overview load so a later refresh is observable
  await expect(page.getByLabel(ta.searchPlaceholder)).toBeVisible();
}

function dialogFields(dialog: Locator) {
  return {
    tenantName: dialog.getByLabel(ta.tenantNameLabel),
    plan: dialog.getByLabel(ta.planLabel),
    ai: dialog.getByLabel(ta.aiEnabledLabel),
    ownerName: dialog.getByLabel(ta.ownerNameLabel, { exact: true }),
    ownerEmail: dialog.getByLabel(ta.ownerEmailLabel, { exact: true }),
    ownerPassword: dialog.getByLabel(ta.ownerPasswordLabel),
    save: dialog.getByRole('button', { name: ta.save }),
    cancel: dialog.getByRole('button', { name: ta.cancel }),
    alert: dialog.getByRole('alert'),
  };
}

async function openDialog(page: Page) {
  await page.getByRole('button', { name: ta.addTenant }).click();
  const dialog = page.getByRole('dialog', { name: ta.addTenantTitle });
  await expect(dialog).toBeVisible();
  return { dialog, f: dialogFields(dialog) };
}

/** Records POSTs to /api/admin/tenants made by the page. */
function trackCreates(page: Page) {
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/api/admin/tenants')) posts.push(r.postData() ?? '');
  });
  return posts;
}

const tenantCount = (name: string) => sqlInt(`SELECT COUNT(*) FROM "crm_agent_Tenant" WHERE name='${name.replace(/'/g, "''")}'`);

test.beforeAll(() => applyAuthSeed());
test.afterEach(() => cleanupCreated());

test('Super Admin opens the dialog; Cancel and Escape close it and the form starts empty again', async ({ page }) => {
  await openAdmin(page);
  const addButton = page.getByRole('button', { name: ta.addTenant });

  let { dialog, f } = await openDialog(page);
  await expect(f.tenantName).toBeFocused();
  await expect(f.plan).toHaveValue('free');
  await expect(f.ai).toBeChecked();
  await f.tenantName.fill('Draft yang dibuang');
  await f.cancel.click();
  await expect(dialog).toHaveCount(0);
  await expect(addButton).toBeFocused();

  ({ dialog, f } = await openDialog(page));
  await expect(f.tenantName).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('required fields, email format and password length are checked before anything is sent', async ({ page }) => {
  await openAdmin(page);
  const posts = trackCreates(page);
  const { dialog, f } = await openDialog(page);

  await f.save.click();
  expect(await f.tenantName.evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);

  const u = unique();
  await f.tenantName.fill(u.tenantName);
  await f.ownerName.fill('Pemilik Uji');
  await f.ownerEmail.fill('bukan-email');
  await f.ownerPassword.fill(OWNER_PASSWORD);
  await f.save.click();
  expect(await f.ownerEmail.evaluate((el: HTMLInputElement) => el.validity.typeMismatch)).toBe(true);

  await f.ownerEmail.fill(u.email);
  await f.ownerPassword.fill('Pendek1');
  await f.save.click();
  expect(await f.ownerPassword.evaluate((el: HTMLInputElement) => el.validity.tooShort)).toBe(true);

  await page.waitForTimeout(300);
  expect(posts).toEqual([]);
  await expect(dialog).toBeVisible();
  expect(tenantCount(u.tenantName)).toBe(0);
});

test('server-side validation errors mark the offending field and create nothing', async ({ page }) => {
  await openAdmin(page);
  const { dialog, f } = await openDialog(page);
  const u = unique();

  // Two spaces pass the browser's required/minLength checks but are empty after trimming on the server.
  await f.tenantName.fill('  ');
  await f.ownerName.fill('Pemilik Uji');
  await f.ownerEmail.fill(u.email);
  await f.ownerPassword.fill(OWNER_PASSWORD);
  await f.save.click();
  await expect(f.alert).toHaveText(ta.errInvalidInput);
  await expect(f.tenantName).toHaveAttribute('aria-invalid', 'true');
  await expect(f.tenantName).toBeFocused();

  // "x@y" is a valid email for the browser but not for the server (needs a dot in the domain).
  await f.tenantName.fill(u.tenantName);
  await f.ownerEmail.fill(`auth.new.${u.tag}@localhost`);
  await f.save.click();
  await expect(f.alert).toHaveText(ta.errInvalidInput);
  await expect(f.ownerEmail).toHaveAttribute('aria-invalid', 'true');
  await expect(f.ownerEmail).toBeFocused();
  await expect(f.tenantName).not.toHaveAttribute('aria-invalid', 'true');

  // Whitespace-only owner name
  await f.ownerEmail.fill(u.email);
  await f.ownerName.fill('   ');
  await f.save.click();
  await expect(f.ownerName).toHaveAttribute('aria-invalid', 'true');

  await expect(dialog).toBeVisible();
  expect(tenantCount(u.tenantName)).toBe(0);
  expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_User" WHERE lower(email) LIKE 'auth.new.${u.tag}%'`)).toBe(0);
});

test('creates the tenant and its owner, shows the login email and refreshes the table', async ({ page }) => {
  await openAdmin(page);
  const { dialog, f } = await openDialog(page);
  const u = unique();

  await f.tenantName.fill(u.tenantName);
  await f.plan.selectOption('pro');
  await f.ai.uncheck();
  await f.ownerName.fill('Pemilik Uji');
  await f.ownerEmail.fill(u.email);
  await f.ownerPassword.fill(OWNER_PASSWORD);
  const overviewReload = page.waitForResponse((r) => r.url().includes('/api/admin/overview') && r.status() === 200);
  await f.save.click();

  await expect(dialog).toHaveCount(0);
  const notice = page.getByRole('status').filter({ hasText: u.tenantName });
  await expect(notice).toHaveText(ta.tenantCreated.replace('{name}', u.tenantName).replace('{email}', u.email));
  await overviewReload;

  // DB: one tenant with the chosen plan/AI flag, one active Business Partner owner in it
  const tenant = sql(`SELECT id, subscription, "aiEnabled"::text FROM "crm_agent_Tenant" WHERE name='${u.tenantName}'`).split('\n');
  expect(tenant).toHaveLength(1);
  const [tenantId, plan, ai] = tenant[0].split('|');
  expect([plan, ai]).toEqual(['pro', 'false']);
  expect(sql(`SELECT email, name, role, "isActive"::text, "tenantId" FROM "crm_agent_User" WHERE "tenantId"='${tenantId}'`))
    .toBe(`${u.email}|Pemilik Uji|BUSINESS_PARTNER|true|${tenantId}`);
  // the password is stored hashed
  expect(sql(`SELECT password FROM "crm_agent_User" WHERE email='${u.email}'`)).toMatch(/^\$2[aby]\$10\$/);
  // the creation is audited, performed by the Super Admin
  expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_AuditLog" WHERE action='USER_CREATED' AND "performedById"='u-sa'
    AND "userId"=(SELECT id FROM "crm_agent_User" WHERE email='${u.email}')`)).toBe(1);

  // the refreshed table lists the new tenant
  await page.getByLabel(ta.searchPlaceholder).fill(u.tenantName);
  await expect(page.getByRole('row').filter({ hasText: u.tenantName })).toHaveCount(1);

  // the notice hides itself after 5 s
  await expect(notice).toHaveCount(0, { timeout: 10_000 });
});

test('duplicate owner email (any case) is refused with a field error and nothing is created', async ({ page }) => {
  await openAdmin(page);
  const { dialog, f } = await openDialog(page);
  const u = unique();

  await f.tenantName.fill(u.tenantName);
  await f.ownerName.fill('Pemilik Ganda');
  await f.ownerEmail.fill('Auth.Partner@App-E2E.local');
  await f.ownerPassword.fill(OWNER_PASSWORD);
  await f.save.click();

  await expect(f.alert).toHaveText(ta.errEmailTaken);
  await expect(f.ownerEmail).toHaveAttribute('aria-invalid', 'true');
  await expect(f.ownerEmail).toBeFocused();
  await expect(dialog).toBeVisible();
  // what was typed is kept so it can be corrected
  await expect(f.tenantName).toHaveValue(u.tenantName);
  expect(tenantCount(u.tenantName)).toBe(0);

  // API: upper-case duplicate of a lowercased account, and lowercased duplicate of a legacy mixed-case row
  const req = page.context().request;
  const users = sqlInt(`SELECT COUNT(*) FROM "crm_agent_User"`);
  const tenants = sqlInt(`SELECT COUNT(*) FROM "crm_agent_Tenant"`);
  for (const email of [USERS.auth.partner.toUpperCase(), 'auth.legacy@app-e2e.local', '  AUTH.AGENT@app-e2e.local ']) {
    const res = await req.post('/api/admin/tenants', {
      data: { tenantName: u.tenantName, owner: { name: 'Pemilik Ganda', email, password: OWNER_PASSWORD } },
    });
    expect(res.status(), email).toBe(409);
    expect(await res.json(), email).toEqual({ error: 'Email is already registered', code: 'EMAIL_TAKEN', field: 'email' });
  }
  expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_User"`)).toBe(users);
  expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_Tenant"`)).toBe(tenants);
});

test('a Mixed-Case email is lowercased and the new owner signs in with the lowercased email', async ({ page }) => {
  await openAdmin(page);
  const { f } = await openDialog(page);
  const u = unique();
  const typed = `Auth.New.${u.tag.toUpperCase()}@App-E2E.Local`;

  await f.tenantName.fill(u.tenantName);
  await f.ownerName.fill('Pemilik Baru');
  await f.ownerEmail.fill(typed);
  await f.ownerEmail.blur();
  await expect(f.ownerEmail).toHaveValue(u.email);
  await f.ownerPassword.fill(OWNER_PASSWORD);
  await f.save.click();

  await expect(page.getByRole('status').filter({ hasText: u.tenantName })).toContainText(u.email);
  expect(sql(`SELECT email FROM "crm_agent_User" WHERE lower(email)='${u.email}'`)).toBe(u.email);
  const tenantId = sql(`SELECT id FROM "crm_agent_Tenant" WHERE name='${u.tenantName}'`);

  // sign out the Super Admin and sign in as the new owner through the login form
  await page.context().clearCookies();
  await page.goto('/en/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email address').fill(u.email);
  await page.getByLabel('Password', { exact: true }).fill(OWNER_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/en\/inbox(\?|$)/);
  const session = await (await page.context().request.get('/api/auth/session')).json();
  expect(session.user).toMatchObject({ email: u.email, role: 'BUSINESS_PARTNER', tenantId });
  // the owner is not a Super Admin: no Admin item
  await expect(page.locator('#dashboard-sidebar nav').getByRole('link', { name: dictionary('en').sidebar.admin })).toHaveCount(0);
});

test('API: an email sent in Mixed-Case (bypassing the form) is stored lowercased', async ({ page }) => {
  await page.context().clearCookies();
  await apiLogin(page, USERS.superAdmin);
  const u = unique();
  const res = await page.context().request.post('/api/admin/tenants', {
    data: { tenantName: `  ${u.tenantName}  `, owner: { name: ' Pemilik API ', email: `  AUTH.New.${u.tag}@APP-E2E.local `, password: OWNER_PASSWORD } },
  });
  expect(res.status()).toBe(201);
  const body = await res.json();
  expect(body.tenant).toMatchObject({ name: u.tenantName, subscription: 'free', aiEnabled: true });
  expect(body.owner).toMatchObject({ name: 'Pemilik API', email: u.email });
  expect(body.owner).not.toHaveProperty('password');

  const ctx = await pwRequest.newContext({ baseURL: test.info().project.use.baseURL });
  try {
    const csrf = (await (await ctx.get('/api/auth/csrf')).json()).csrfToken;
    await ctx.post('/api/auth/callback/credentials', { form: { csrfToken: csrf, email: u.email, password: OWNER_PASSWORD }, maxRedirects: 0 });
    expect((await (await ctx.get('/api/auth/session')).json())?.user?.email).toBe(u.email);
  } finally {
    await ctx.dispose();
  }
});

test('Business Partner sees no "Add tenant" button and the API refuses with 403', async ({ page }) => {
  await page.context().clearCookies();
  await apiLogin(page, USERS.auth.partner);
  await page.goto('/en/admin');
  await expect(page.getByText(ta.forbidden)).toBeVisible();
  await expect(page.getByRole('button', { name: ta.addTenant })).toHaveCount(0);

  const u = unique();
  const res = await page.context().request.post('/api/admin/tenants', {
    data: { tenantName: u.tenantName, owner: { name: 'Tidak Boleh', email: u.email, password: OWNER_PASSWORD } },
  });
  expect(res.status()).toBe(403);
  expect(tenantCount(u.tenantName)).toBe(0);
  expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_User" WHERE email='${u.email}'`)).toBe(0);
});
