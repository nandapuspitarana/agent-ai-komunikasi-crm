import { test, expect, request as pwRequest, type Page, type APIRequestContext } from '@playwright/test';
import { TENANT, USERS, PASSWORD, apiLogin, sql, sqlInt, dictionary, shot } from './helpers';

// Settings > Account / Users / Audit Logs (src/app/[lang]/(dashboard)/settings/page.tsx) and
// /api/users, /api/users/[id], /api/users/[id]/change-password, /api/audit-logs. Tenant "PT Ops Uji".
// Users created here have emails ending @ops-e2e.local and are removed again (seed/30-ops.sql does the same).
const T = TENANT.ops;
const BASE = 'http://localhost:3901';
const st = dictionary('en').settings;
const BASE_HASH = '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW'; // E2e-Pass-123! (seed/00-base.sql)

const uniqueEmail = (tag: string) => `${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@ops-e2e.local`;

function cleanupCreatedUsers() {
  sql(`DELETE FROM "crm_agent_AuditLog" WHERE "userId" IN (SELECT id FROM "crm_agent_User" WHERE lower(email) LIKE '%@ops-e2e.local')
       OR "performedById" IN (SELECT id FROM "crm_agent_User" WHERE lower(email) LIKE '%@ops-e2e.local')`);
  sql(`DELETE FROM "crm_agent_User" WHERE lower(email) LIKE '%@ops-e2e.local'`);
}
function restoreSeededOpsUsers() {
  sql(`UPDATE "crm_agent_User" SET password='${BASE_HASH}', "isActive"=true,
       name = CASE id WHEN 'u-ops-bp' THEN 'Ops Partner' ELSE 'Ops Agent' END WHERE id IN ('u-ops-bp','u-ops-ag')`);
}

/** Signs in with a fresh, cookie-less request context; true when a session for `email` comes back. */
async function canLogin(email: string, password: string): Promise<boolean> {
  const ctx = await pwRequest.newContext({ baseURL: BASE });
  try {
    const csrf = (await (await ctx.get('/api/auth/csrf')).json()).csrfToken;
    await ctx.post('/api/auth/callback/credentials', { form: { csrfToken: csrf, email, password, callbackUrl: '/en/inbox' }, maxRedirects: 0 });
    const session = await (await ctx.get('/api/auth/session')).json();
    return session?.user?.email === email;
  } finally {
    await ctx.dispose();
  }
}

/** Creates an agent through the API as the signed-in partner; returns its id and email. */
async function createAgent(req: APIRequestContext, name = 'Ops Temp Agent') {
  const email = uniqueEmail('agent');
  const res = await req.post('/api/users', { data: { name, email, password: 'Temp-Pass-123', role: 'AGENT' } });
  expect(res.status()).toBe(201);
  return { id: (await res.json()).user.id as string, email, name };
}

async function openSettingsTab(page: Page, tab: string) {
  await page.goto('/en/settings');
  await expect(page.getByRole('heading', { name: st.title, level: 1 })).toBeVisible();
  if (tab === st.tabAccount) return;
  const api = tab === st.tabUsers ? '/api/users' : tab === st.tabAudit ? '/api/audit-logs' : '/api/tenant';
  const loaded = page.waitForResponse((r) => r.url().includes(api) && r.request().method() === 'GET');
  await page.getByRole('button', { name: tab, exact: true }).click();
  await loaded;
}

const modal = (page: Page, heading: string) => page.locator('div.fixed.inset-0', { has: page.getByRole('heading', { name: heading }) });
const field = (scope: ReturnType<Page['locator']>, label: string, control = 'input') =>
  scope.locator(`xpath=.//label[normalize-space()="${label}"]/following-sibling::${control}[1]`);
const userRow = (page: Page, email: string) => page.locator('tbody tr', { hasText: email });

test.describe('settings: users, password, audit', () => {
  test.beforeEach(async ({ page }) => {
    restoreSeededOpsUsers();
    await apiLogin(page, USERS.ops.partner);
  });
  test.afterEach(() => {
    restoreSeededOpsUsers();
  });
  test.afterAll(() => {
    cleanupCreatedUsers();
    restoreSeededOpsUsers();
  });

  test('partner\'s user list shows exactly the tenant\'s users', async ({ page }) => {
    await openSettingsTab(page, st.tabUsers);
    await expect(page.getByRole('heading', { name: st.userManagement })).toBeVisible();
    const emails = sql(`SELECT email FROM "crm_agent_User" WHERE "tenantId"='${T}'`).split('\n');
    await expect(page.locator('tbody tr')).toHaveCount(emails.length);
    for (const e of emails) await expect(userRow(page, e)).toHaveCount(1);
    await expect(userRow(page, USERS.inbox.partner)).toHaveCount(0);
    await expect(userRow(page, USERS.superAdmin)).toHaveCount(0);
    await expect(page.getByText(`${st.showingUsers} ${emails.length} ${st.of} ${emails.length} ${st.users}`)).toBeVisible();
    await expect(userRow(page, USERS.ops.agent)).toContainText('AGENT');
    await expect(userRow(page, USERS.ops.partner)).toContainText('BUSINESS_PARTNER');
  });

  test('partner creates an agent in the UI; it lands in the tenant, is audited, and can sign in', async ({ page }) => {
    const email = uniqueEmail('new-agent');
    const name = `Agen Baru ${Date.now()}`;
    await openSettingsTab(page, st.tabUsers);
    await page.getByRole('button', { name: st.addUser }).click();
    const m = modal(page, 'Add New User');
    await expect(m).toBeVisible();
    await field(m, st.name).fill(name);
    await field(m, st.email).fill(email);
    await field(m, st.password).fill('Agent-Pass-123');
    // A partner can only create agents
    await expect(field(m, st.role, 'select')).toBeDisabled();
    await expect(field(m, st.role, 'select')).toHaveValue('AGENT');

    const created = page.waitForResponse((r) => r.url().endsWith('/api/users') && r.request().method() === 'POST');
    await m.getByRole('button', { name: st.createUser }).click();
    expect((await created).status()).toBe(201);
    await expect(m).toHaveCount(0);
    const row = userRow(page, email);
    await expect(row).toContainText(name);
    await expect(row).toContainText('AGENT');
    await expect(row).toContainText('Active');
    await shot(page, 'ops-settings-users-created');

    const [role, tenantId, active, pw, id] = sql(`SELECT role, "tenantId", "isActive", password, id FROM "crm_agent_User" WHERE email='${email}'`).split('|');
    expect([role, tenantId, active]).toEqual(['AGENT', T, 't']);
    expect(pw).toMatch(/^\$2[aby]\$10\$/); // hashed, never stored as typed
    expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_AuditLog" WHERE action='USER_CREATED' AND "userId"='${id}' AND "performedById"='u-ops-bp'`)).toBe(1);
    expect(await canLogin(email, 'Agent-Pass-123')).toBe(true);
  });

  test('add-user form: required fields block submit; a duplicate email is refused with a message', async ({ page }) => {
    await openSettingsTab(page, st.tabUsers);
    await page.getByRole('button', { name: st.addUser }).click();
    const m = modal(page, 'Add New User');
    let posts = 0;
    page.on('request', (r) => { if (r.url().endsWith('/api/users') && r.method() === 'POST') posts++; });

    await m.getByRole('button', { name: st.createUser }).click();
    expect(await field(m, st.name).evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);
    await field(m, st.name).fill('Dup Agent');
    await field(m, st.email).fill('not-an-email');
    await field(m, st.password).fill('Dup-Pass-123');
    await m.getByRole('button', { name: st.createUser }).click();
    expect(await field(m, st.email).evaluate((el: HTMLInputElement) => el.validity.typeMismatch)).toBe(true);
    await field(m, st.email).fill('x@ops-e2e.local');
    await field(m, st.password).fill('abc');
    await m.getByRole('button', { name: st.createUser }).click();
    expect(await field(m, st.password).evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(false);
    expect(posts).toBe(0);

    // Duplicate of the seeded agent
    await field(m, st.email).fill(USERS.ops.agent);
    await field(m, st.password).fill('Dup-Pass-123');
    const dialog = page.waitForEvent('dialog');
    const res = page.waitForResponse((r) => r.url().endsWith('/api/users') && r.request().method() === 'POST');
    await m.getByRole('button', { name: st.createUser }).click();
    expect((await res).status()).toBe(400);
    const dlg = await dialog;
    expect(dlg.message()).toBe('User with this email already exists');
    await dlg.accept();
    await expect(m).toBeVisible(); // form stays open for correction
    expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_User" WHERE lower(email)='${USERS.ops.agent}'`)).toBe(1);
    await m.getByRole('button', { name: st.cancel }).click();
    await expect(m).toHaveCount(0);
  });

  test('emails are stored lowercased and a case-variant duplicate is refused', async ({ page }) => {
    // Regression guard (was a bug in the 66b106d build) (dev-server snapshot of 66b106d): POST /api/users stores the email as
    // typed and only rejects exact duplicates, so "X@Y" and "x@y" become two accounts
    // (served src/app/api/users/route.ts:116,131-135). HEAD a6f2963 fixes it (normalizeEmail + isEmailTaken):
    // Fixed in HEAD a6f2963.
    const req = page.context().request;
    const email = uniqueEmail('casefold');
    const first = await req.post('/api/users', { data: { name: 'Case One', email: email.toUpperCase(), password: 'Case-Pass-123', role: 'AGENT' } });
    expect(first.status()).toBe(201);
    expect((await first.json()).user.email).toBe(email);
    const dup = await req.post('/api/users', { data: { name: 'Case Two', email: email.replace(/^c/, 'C'), password: 'Case-Pass-123', role: 'AGENT' } });
    expect(dup.status()).toBe(400);
    expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_User" WHERE lower(email)='${email}'`)).toBe(1);
  });

  test('users API rejects a too-short password on create', async ({ page }) => {
    // Regression guard (was a bug): POST /api/users has no password rule (the form only has minLength=6, change-password demands 8),
    // so the API creates accounts with a 1-character password (src/app/api/users/route.ts:120-125)
    const res = await page.context().request.post('/api/users', {
      data: { name: 'Weak Pw', email: uniqueEmail('weak'), password: 'a', role: 'AGENT' },
    });
    expect(res.status()).toBe(400);
  });

  test('partner edits an agent\'s name; list and DB update, change is audited', async ({ page }) => {
    const agent = await createAgent(page.context().request, 'Before Rename');
    await openSettingsTab(page, st.tabUsers);
    await userRow(page, agent.email).getByRole('button').first().click();
    const m = modal(page, st.editUser);
    await expect(m).toBeVisible();
    await expect(field(m, st.email)).toHaveValue(agent.email);
    const newName = `After Rename ${Date.now()}`;
    await field(m, st.name).fill(newName);
    const put = page.waitForResponse((r) => r.url().endsWith(`/api/users/${agent.id}`) && r.request().method() === 'PUT');
    await m.getByRole('button', { name: st.saveChanges }).click();
    expect((await put).status()).toBe(200);
    await expect(m).toHaveCount(0);
    await expect(userRow(page, agent.email)).toContainText(newName);
    expect(sql(`SELECT name FROM "crm_agent_User" WHERE id='${agent.id}'`)).toBe(newName);
    expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_AuditLog" WHERE action='USER_UPDATED' AND "userId"='${agent.id}' AND "performedById"='u-ops-bp'`)).toBe(1);
  });

  test('partner can deactivate an agent from the edit dialog', async ({ page }) => {
    // Regression guard (was a bug): the "Active Status" checkbox is disabled for everyone but Super Admin, although PUT /api/users/[id]
    // explicitly lets a Business Partner change isActive of their agents
    // (src/app/[lang]/(dashboard)/settings/page.tsx:594 vs src/app/api/users/[id]/route.ts:150-151)
    const agent = await createAgent(page.context().request);
    await openSettingsTab(page, st.tabUsers);
    await userRow(page, agent.email).getByRole('button').first().click();
    const m = modal(page, st.editUser);
    const active = m.getByRole('checkbox', { name: st.activeStatus });
    await expect(active).toBeChecked();
    await expect(active).toBeEnabled({ timeout: 5_000 });
    await active.uncheck();
    await m.getByRole('button', { name: st.saveChanges }).click();
    await expect(userRow(page, agent.email)).toContainText('Inactive');
    expect(sql(`SELECT "isActive" FROM "crm_agent_User" WHERE id='${agent.id}'`)).toBe('f');
  });

  test('deactivated agent (via the API) cannot sign in, shows as Inactive, and can be reactivated', async ({ page }) => {
    const req = page.context().request;
    const agent = await createAgent(req);
    expect(await canLogin(agent.email, 'Temp-Pass-123')).toBe(true);

    const off = await req.put(`/api/users/${agent.id}`, { data: { isActive: false } });
    expect(off.status()).toBe(200);
    expect(sql(`SELECT "isActive" FROM "crm_agent_User" WHERE id='${agent.id}'`)).toBe('f');
    expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_AuditLog" WHERE action='STATUS_CHANGED' AND "userId"='${agent.id}'`)).toBe(1);
    expect(await canLogin(agent.email, 'Temp-Pass-123')).toBe(false);

    await openSettingsTab(page, st.tabUsers);
    await expect(userRow(page, agent.email)).toContainText('Inactive');

    expect((await req.put(`/api/users/${agent.id}`, { data: { isActive: true } })).status()).toBe(200);
    expect(await canLogin(agent.email, 'Temp-Pass-123')).toBe(true);
  });

  test('an already signed-in agent loses access once deactivated', async ({ page }) => {
    // Regression guard (was a bug): sessions are stateless JWTs and nothing re-checked isActive, so a deactivated user
    // kept full API access until the token expired. src/auth.ts now re-checks it (src/lib/active-session.ts).
    const agent = await createAgent(page.context().request);
    const agentCtx = await pwRequest.newContext({ baseURL: BASE });
    try {
      const csrf = (await (await agentCtx.get('/api/auth/csrf')).json()).csrfToken;
      await agentCtx.post('/api/auth/callback/credentials', { form: { csrfToken: csrf, email: agent.email, password: 'Temp-Pass-123', callbackUrl: '/en/inbox' }, maxRedirects: 0 });
      expect((await agentCtx.get('/api/visitors')).status()).toBe(200);
      expect((await page.context().request.put(`/api/users/${agent.id}`, { data: { isActive: false } })).status()).toBe(200);
      expect((await agentCtx.get('/api/visitors')).status()).toBe(401);
    } finally {
      await agentCtx.dispose();
    }
  });

  test('delete button removes an agent', async ({ page }) => {
    // Regression guard (was a bug): the trash button in the users table has no onClick handler, so it does nothing (DELETE /api/users/[id]
    // exists) (src/app/[lang]/(dashboard)/settings/page.tsx:519)
    const agent = await createAgent(page.context().request);
    await openSettingsTab(page, st.tabUsers);
    page.on('dialog', (d) => d.accept());
    await userRow(page, agent.email).getByRole('button').nth(1).click();
    await expect(userRow(page, agent.email)).toHaveCount(0, { timeout: 5_000 });
  });

  test('partner changes own password: validation errors, success, new password works, old does not', async ({ page }) => {
    const newPw = `Ops-New-${Date.now()}`;
    try {
      await openSettingsTab(page, st.tabAccount);
      await expect(page.getByRole('heading', { name: st.changePassword })).toBeVisible();
      const current = page.getByPlaceholder('Enter current password');
      const next = page.getByPlaceholder('Enter new password (min 8 chars)');
      const confirm = page.getByPlaceholder('Confirm new password');
      const save = page.getByRole('button', { name: st.savePassword });
      const submit = async (c: string, n: string, k: string, message: string) => {
        await current.fill(c);
        await next.fill(n);
        await confirm.fill(k);
        const res = page.waitForResponse((r) => r.url().endsWith('/api/users/u-ops-bp/change-password'));
        await save.click();
        await res;
        await expect(page.getByText(message, { exact: true })).toBeVisible();
      };

      await submit('Wrong-Pass-1', newPw, newPw, 'Current password is incorrect');
      await submit(PASSWORD, newPw, `${newPw}x`, 'New passwords do not match');
      await submit(PASSWORD, 'short', 'short', 'Password must be at least 8 characters');
      expect(await canLogin(USERS.ops.partner, PASSWORD)).toBe(true);

      await submit(PASSWORD, newPw, newPw, 'Password changed successfully!');
      await expect(current).toHaveValue('');
      await shot(page, 'ops-settings-password-changed');
      expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_AuditLog" WHERE action='PASSWORD_CHANGED' AND "userId"='u-ops-bp'`)).toBeGreaterThanOrEqual(1);
      expect(await canLogin(USERS.ops.partner, newPw)).toBe(true);
      expect(await canLogin(USERS.ops.partner, PASSWORD)).toBe(false);

      // Restore through the product, then double-check the seeded password is back
      const back = await page.context().request.post('/api/users/u-ops-bp/change-password', {
        data: { currentPassword: newPw, newPassword: PASSWORD, confirmPassword: PASSWORD },
      });
      expect(back.status()).toBe(200);
      expect(await canLogin(USERS.ops.partner, PASSWORD)).toBe(true);
    } finally {
      restoreSeededOpsUsers();
    }
  });

  test('nobody can change another user\'s password', async ({ page }) => {
    const res = await page.context().request.post('/api/users/u-ops-ag/change-password', {
      data: { currentPassword: PASSWORD, newPassword: 'Hijack-Pass-1', confirmPassword: 'Hijack-Pass-1' },
    });
    expect(res.status()).toBe(403);
    expect(await canLogin(USERS.ops.agent, PASSWORD)).toBe(true);
  });

  test('partner limits: only agents, only in their own tenant, no edits across tenants', async ({ page }) => {
    const req = page.context().request;
    for (const role of ['BUSINESS_PARTNER', 'SUPER_ADMIN']) {
      const res = await req.post('/api/users', { data: { name: 'Escalate', email: uniqueEmail('esc'), password: 'Esc-Pass-123', role } });
      expect(res.status()).toBe(403);
    }
    // A tenantId in the body is ignored: the agent is created in the partner's tenant
    const email = uniqueEmail('cross');
    const res = await req.post('/api/users', { data: { name: 'Cross Tenant', email, password: 'Cross-Pass-123', role: 'AGENT', tenantId: TENANT.inbox } });
    expect(res.status()).toBe(201);
    expect(sql(`SELECT "tenantId" FROM "crm_agent_User" WHERE email='${email}'`)).toBe(T);
    // Users of another tenant: no read, no update (same name sent, so nothing would change even if it went through)
    const otherId = sql(`SELECT id FROM "crm_agent_User" WHERE email='${USERS.inbox.agent1}'`);
    const otherName = sql(`SELECT name FROM "crm_agent_User" WHERE id='${otherId}'`);
    expect((await req.get(`/api/users/${otherId}`)).status()).toBe(403);
    expect((await req.put(`/api/users/${otherId}`, { data: { name: otherName } })).status()).toBe(403);
    // A partner cannot change roles (only Super Admin): the role field is ignored
    const agent = await createAgent(req);
    expect((await req.put(`/api/users/${agent.id}`, { data: { role: 'BUSINESS_PARTNER' } })).status()).toBe(200);
    expect(sql(`SELECT role FROM "crm_agent_User" WHERE id='${agent.id}'`)).toBe('AGENT');
  });

  test('agent cannot manage users through the API', async ({ browser }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      await apiLogin(page, USERS.ops.agent);
      const req = page.context().request;
      expect((await req.get('/api/users')).status()).toBe(403);
      expect((await req.post('/api/users', { data: { name: 'X', email: uniqueEmail('by-agent'), password: 'Agent-Pass-1', role: 'AGENT' } })).status()).toBe(403);
      expect((await req.put('/api/users/u-ops-bp', { data: { name: 'Ops Partner' } })).status()).toBe(403);
      expect((await req.delete('/api/users/u-ops-bp')).status()).toBe(403);
      expect((await req.get('/api/audit-logs')).status()).toBe(403);
      expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_User" WHERE email LIKE 'by-agent-%'`)).toBe(0);
      expect(sql(`SELECT name FROM "crm_agent_User" WHERE id='u-ops-bp'`)).toBe('Ops Partner');
    } finally {
      await ctx.close();
    }
  });

  test('agent does not get the user-management UI', async ({ browser }) => {
    // Regression guard (was a bug): every settings tab (Users with "Add User", Audit Logs, Tenant Settings, Email & SMTP) is shown to agents;
    // the tabs are not filtered by role (src/app/[lang]/(dashboard)/settings/page.tsx:296-303, 457-463)
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      await apiLogin(page, USERS.ops.agent);
      await page.goto('/en/settings');
      await expect(page.getByRole('heading', { name: st.title, level: 1 })).toBeVisible();
      await expect(page.getByRole('button', { name: st.tabAccount, exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: st.tabUsers, exact: true })).toHaveCount(0, { timeout: 5_000 });
      await expect(page.getByRole('button', { name: st.addUser })).toHaveCount(0);
    } finally {
      await ctx.close();
    }
  });

  test('audit: user actions are recorded; the API is Super-Admin only', async ({ page }) => {
    const req = page.context().request;
    const agent = await createAgent(req);
    await req.put(`/api/users/${agent.id}`, { data: { name: 'Audited Rename' } });
    const actions = sql(`SELECT action FROM "crm_agent_AuditLog" WHERE "userId"='${agent.id}' ORDER BY "createdAt"`).split('\n');
    expect(actions).toEqual(['USER_CREATED', 'USER_UPDATED']);
    expect(sql(`SELECT "entityType" FROM "crm_agent_AuditLog" WHERE "userId"='${agent.id}' AND action='USER_CREATED'`)).toBe('User');
    expect((await req.get('/api/audit-logs')).status()).toBe(403);
  });

  test('the Audit Logs tab is only offered to roles that can read audit logs, and a failed load is not shown as "no logs"', async ({ page, browser }) => {
    // Regression guard (was a bug): the Audit Logs tab was offered to Business Partners, but GET /api/audit-logs is
    // Super-Admin only (403); the tab swallowed the 403 and said "No audit logs found" although the partner's own
    // actions are logged. Least privilege: the API stays Super-Admin only (see the test above), so the tab is hidden
    // for partners, and a failing load shows an error instead of a fake empty state.
    await createAgent(page.context().request);
    expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_AuditLog" WHERE "performedById"='u-ops-bp'`)).toBeGreaterThan(0);
    await page.goto('/en/settings');
    await expect(page.getByRole('button', { name: st.tabUsers, exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: st.tabAudit, exact: true })).toHaveCount(0);

    const ctx = await browser.newContext();
    const sa = await ctx.newPage();
    try {
      await apiLogin(sa, USERS.superAdmin);
      await sa.route('**/api/audit-logs**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' }));
      await openSettingsTab(sa, st.tabAudit);
      await expect(sa.getByRole('heading', { name: st.auditLogsTitle })).toBeVisible();
      await expect(sa.getByRole('alert').filter({ hasText: st.auditLoadError })).toBeVisible();
      await expect(sa.getByText(st.noAudit)).toHaveCount(0);
    } finally {
      await ctx.close();
    }
  });
});

test.describe('settings: user deletion is audited', () => {
  test.beforeEach(async ({ page }) => {
    restoreSeededOpsUsers();
    await apiLogin(page, USERS.ops.partner);
  });
  test.afterAll(() => {
    cleanupCreatedUsers();
    restoreSeededOpsUsers();
  });

  // Regression guard (was a bug): DELETE /api/users/[id] logged USER_DELETED after the delete with the deleted
  // user's id as AuditLog.userId; the foreign key failed and createAuditLog swallowed the error, so no row was written.
  test('deleting an agent writes a USER_DELETED audit row with the removed account', async ({ page }) => {
    const req = page.context().request;
    const agent = await createAgent(req, 'Ops Deleted Agent');
    try {
      const res = await req.delete(`/api/users/${agent.id}`);
      expect(res.status()).toBe(200);
      expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_User" WHERE id='${agent.id}'`)).toBe(0);
      const row = sql(`SELECT "performedById", "entityType", "userId" IS NULL, changes->'old'->>'email', changes->'old'->>'role'
        FROM "crm_agent_AuditLog" WHERE action='USER_DELETED' AND "entityId"='${agent.id}'`);
      expect(row.split('\n')).toEqual([`u-ops-bp|User|t|${agent.email}|AGENT`]);
    } finally {
      sql(`DELETE FROM "crm_agent_AuditLog" WHERE "entityId"='${agent.id}'`);
    }
  });
});

test.describe('settings: actions follow what the API allows', () => {
  test.afterEach(() => cleanupCreatedUsers());

  test('a partner sees Edit for themselves and their agents but not for another partner', async ({ page }) => {
    // Regression guard (was a bug): the list offered Edit on every row, but PUT /api/users/[id] refuses a partner
    // editing another partner (403), so the dialog could only fail.
    const other = uniqueEmail('partner2');
    sql(`INSERT INTO "crm_agent_User" (id, email, password, name, role, "tenantId", "isActive", "createdAt", "updatedAt")
         VALUES ('u-ops-bp2-${Date.now()}', '${other}', '${BASE_HASH}', 'Ops Partner Dua', 'BUSINESS_PARTNER', '${T}', true, now(), now())`);
    await apiLogin(page, USERS.ops.partner);
    await openSettingsTab(page, st.tabUsers);
    const edit = (email: string) => userRow(page, email).getByRole('button', { name: st.editUser });
    await expect(userRow(page, other)).toBeVisible();
    await expect(edit(other)).toHaveCount(0);
    await expect(userRow(page, other).getByRole('button', { name: st.deleteUser })).toHaveCount(0);
    await expect(edit(USERS.ops.agent)).toBeVisible();
    await expect(edit(USERS.ops.partner)).toBeVisible();
  });
});
