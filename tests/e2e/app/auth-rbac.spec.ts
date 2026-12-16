import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { TENANT, USERS, apiLogin, dictionary, sql, sqlInt } from './helpers';

// Role-based access and tenant isolation.
// - Sidebar per role: src/app/[lang]/(dashboard)/layout.tsx (Admin is SUPER_ADMIN only).
// - Admin APIs: src/app/api/admin/overview, src/app/api/admin/tenants (requireUser roles SUPER_ADMIN).
// - Tenant isolation: seed/10-auth.sql gives PT Auth Uji (TENANT.auth) and this area's second tenant
//   PT Auth Lain (OTHER_TENANT) one open chat + one visitor each. Users of TENANT.auth must never see or
//   change the other tenant's rows. Write attempts target only PT Auth Lain rows, which belong to this area.

const en = dictionary('en');
const OTHER_TENANT = 'a0000000-0000-4000-8000-0000000000a2';
const OWN = { session: 'cs-auth-own', visitor: 'vp-auth-own', contact: 'auth-contact-own' };
const OTHER = { session: 'cs-auth-other', visitor: 'vp-auth-other', contact: 'auth-contact-other', user: 'u-auth2-bp' };

function applyAuthSeed() {
  execFileSync('docker', ['exec', '-i', 'billing-e2e-pg', 'psql', '-U', 'postgres', '-d', 'crm_app_e2e', '-v', 'ON_ERROR_STOP=1', '-q'], {
    input: fs.readFileSync(path.join(__dirname, 'seed', '10-auth.sql')),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

async function loginAs(page: Page, email: string): Promise<APIRequestContext> {
  await page.context().clearCookies();
  await apiLogin(page, email);
  return page.context().request;
}

const NEW_TENANT_BODY = {
  tenantName: 'E2E Auth New Forbidden',
  subscription: 'free',
  aiEnabled: false,
  owner: { name: 'Should Not Exist', email: 'auth.new.forbidden@app-e2e.local', password: 'E2e-Pass-123!' },
};

test.beforeAll(() => applyAuthSeed());

test.describe('sidebar per role', () => {
  const ALL = ['overview', 'inbox', 'visitors', 'agent', 'integration', 'settings'].map((k) => en.sidebar[k]);

  test('SUPER_ADMIN sees every item including Admin', async ({ page }) => {
    await loginAs(page, USERS.superAdmin);
    await page.goto('/en/dashboard');
    const nav = page.locator('#dashboard-sidebar nav');
    await expect(nav.getByRole('link')).toHaveText([...ALL, en.sidebar.admin]);
    await expect(nav.getByRole('link', { name: en.sidebar.admin })).toHaveAttribute('href', '/en/admin');
  });

  for (const [role, email] of [
    ['BUSINESS_PARTNER', USERS.auth.partner],
    ['AGENT', USERS.auth.agent],
  ] as const) {
    test(`${role} sees no Admin item`, async ({ page }) => {
      await loginAs(page, email);
      await page.goto('/en/dashboard');
      const nav = page.locator('#dashboard-sidebar nav');
      // hot-lead badge (seeded hot lead) is part of the Visitors link text, so compare item by item
      const links = nav.getByRole('link');
      await expect(links).toHaveCount(ALL.length);
      for (let i = 0; i < ALL.length; i++) await expect(links.nth(i)).toContainText(ALL[i]);
      await expect(nav.getByRole('link', { name: en.sidebar.admin })).toHaveCount(0);
    });
  }

  test('BUSINESS_PARTNER opening /en/admin directly gets the 403 notice and no admin controls', async ({ page }) => {
    await loginAs(page, USERS.auth.partner);
    const overviewCalls: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/admin/')) overviewCalls.push(r.url());
    });
    await page.goto('/en/admin');
    await expect(page.getByText(en.admin.forbidden)).toBeVisible();
    await expect(page.getByRole('button', { name: en.admin.addTenant })).toHaveCount(0);
    await expect(page.getByRole('button', { name: en.admin.exportCsv })).toHaveCount(0);
    expect(overviewCalls).toEqual([]);
  });

  test('AGENT opening /en/admin directly gets the 403 notice', async ({ page }) => {
    await loginAs(page, USERS.auth.agent);
    await page.goto('/en/admin');
    await expect(page.getByText(en.admin.forbidden)).toBeVisible();
    await expect(page.getByRole('button', { name: en.admin.addTenant })).toHaveCount(0);
  });
});

test.describe('admin APIs', () => {
  for (const [role, email] of [
    ['BUSINESS_PARTNER', USERS.auth.partner],
    ['AGENT', USERS.auth.agent],
  ] as const) {
    test(`${role} gets 403 from the admin APIs and creates nothing`, async ({ page }) => {
      const req = await loginAs(page, email);
      const tenantsBefore = sqlInt(`SELECT COUNT(*) FROM "crm_agent_Tenant"`);

      const overview = await req.get('/api/admin/overview');
      expect(overview.status()).toBe(403);
      const create = await req.post('/api/admin/tenants', { data: NEW_TENANT_BODY });
      expect(create.status()).toBe(403);
      expect(await create.json()).toEqual({ error: 'Forbidden' });
      expect((await req.get('/api/tenants')).status()).toBe(403);
      expect((await req.get('/api/audit-logs')).status()).toBe(403);

      expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_Tenant"`)).toBe(tenantsBefore);
      expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_User" WHERE email='${NEW_TENANT_BODY.owner.email}'`)).toBe(0);
    });
  }

  test('SUPER_ADMIN gets 200 from /api/admin/overview', async ({ page }) => {
    const req = await loginAs(page, USERS.superAdmin);
    const res = await req.get('/api/admin/overview');
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.tenants.map((t: { id: string | null }) => t.id)).toContain(TENANT.auth);
  });

  test('logged-out callers get 401 from every protected API', async ({ request }) => {
    const calls: Array<[string, string, unknown?]> = [
      ['GET', '/api/admin/overview'],
      ['POST', '/api/admin/tenants', NEW_TENANT_BODY],
      ['GET', '/api/tenants'],
      ['GET', '/api/tenant'],
      ['GET', '/api/users'],
      ['GET', `/api/users/u-auth-bp`],
      ['GET', '/api/audit-logs'],
      ['GET', '/api/chat/sessions'],
      ['POST', `/api/chat/sessions/${OWN.session}/claim`],
      ['POST', `/api/chat/sessions/${OWN.session}/close`],
      ['POST', '/api/chat/messages', { sessionId: OWN.session, content: 'x' }],
      ['GET', '/api/visitors'],
      ['GET', `/api/visitors/${OWN.visitor}`],
      ['GET', `/api/visitors/by-contact/${OWN.contact}`],
    ];
    for (const [method, url, data] of calls) {
      const res = await request.fetch(url, { method, data, maxRedirects: 0 });
      expect(res.status(), `${method} ${url}`).toBe(401);
    }
    // nothing was changed by those calls
    expect(sql(`SELECT status, coalesce("assignedAgentId",'-') FROM "crm_agent_ChatSession" WHERE id='${OWN.session}'`)).toBe('queue|-');
    expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_Tenant" WHERE name='${NEW_TENANT_BODY.tenantName}'`)).toBe(0);
  });
});

test.describe('tenant isolation', () => {
  test.beforeEach(() => applyAuthSeed());

  test('chat sessions list shows only the own tenant', async ({ page }) => {
    for (const email of [USERS.auth.partner, USERS.auth.agent]) {
      const req = await loginAs(page, email);
      const res = await req.get('/api/chat/sessions');
      expect(res.status()).toBe(200);
      const ids = (await res.json()).map((s: { id: string }) => s.id);
      expect(ids, email).toContain(OWN.session);
      expect(ids, email).not.toContain(OTHER.session);
      const raw = JSON.stringify(await (await req.get('/api/chat/sessions')).json());
      expect(raw).not.toContain('Rahasia tenant lain');
    }
  });

  test('SUPER_ADMIN sees chats of both tenants (control for the isolation check)', async ({ page }) => {
    const req = await loginAs(page, USERS.superAdmin);
    const ids = (await (await req.get('/api/chat/sessions')).json()).map((s: { id: string }) => s.id);
    expect(ids).toEqual(expect.arrayContaining([OWN.session, OTHER.session]));
  });

  test('visitors list and detail of another tenant are not readable', async ({ page }) => {
    const req = await loginAs(page, USERS.auth.partner);
    const list = await (await req.get('/api/visitors?limit=100')).json();
    const ids = list.data.map((v: { id: string }) => v.id);
    expect(ids).toContain(OWN.visitor);
    expect(ids).not.toContain(OTHER.visitor);
    expect((await (await req.get('/api/visitors?search=other.visitor')).json()).data).toEqual([]);

    expect((await req.get(`/api/visitors/${OWN.visitor}`)).status()).toBe(200);
    const other = await req.get(`/api/visitors/${OTHER.visitor}`);
    expect(other.status()).toBe(404);
    expect(await other.text()).not.toContain('Pengunjung Lain');
    // by-contact looks up (own tenant, contactId): another tenant's contact simply is not found
    expect((await (await req.get(`/api/visitors/by-contact/${OWN.contact}`)).json()).visitor?.id).toBe(OWN.visitor);
    const byContact = await req.get(`/api/visitors/by-contact/${OTHER.contact}`);
    expect(byContact.status()).toBe(200);
    expect(await byContact.json()).toEqual({ visitor: null });
  });

  test("another tenant's chat cannot be claimed, closed, recategorized or written to", async ({ page }) => {
    const req = await loginAs(page, USERS.auth.agent);
    const before = sql(`SELECT status, coalesce("assignedAgentId",'-'), coalesce(category,'-'), ("closedAt" IS NULL)::text FROM "crm_agent_ChatSession" WHERE id='${OTHER.session}'`);
    const msgsBefore = sqlInt(`SELECT COUNT(*) FROM "crm_agent_Message" WHERE "sessionId"='${OTHER.session}'`);

    expect((await req.post(`/api/chat/sessions/${OTHER.session}/claim`)).status()).toBe(404);
    expect((await req.post(`/api/chat/sessions/${OTHER.session}/close`)).status()).toBe(404);
    expect((await req.patch(`/api/chat/sessions/${OTHER.session}/category`, { data: { category: 'sales' } })).status()).toBe(404);
    expect((await req.post('/api/chat/messages', { data: { sessionId: OTHER.session, content: 'menyusup' } })).status()).toBe(404);

    expect(sql(`SELECT status, coalesce("assignedAgentId",'-'), coalesce(category,'-'), ("closedAt" IS NULL)::text FROM "crm_agent_ChatSession" WHERE id='${OTHER.session}'`)).toBe(before);
    expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_Message" WHERE "sessionId"='${OTHER.session}'`)).toBe(msgsBefore);
  });

  test("a Business Partner cannot reassign another tenant's chat", async ({ page }) => {
    const req = await loginAs(page, USERS.auth.partner);
    const res = await req.post(`/api/chat/sessions/${OTHER.session}/reassign`, { data: { assignedAgentId: 'u-auth-ag' } });
    expect(res.status()).toBe(403);
    expect(sql(`SELECT coalesce("assignedAgentId",'-') FROM "crm_agent_ChatSession" WHERE id='${OTHER.session}'`)).toBe('-');
  });

  test('users API: a Business Partner sees only own-tenant users; agents see none', async ({ page }) => {
    let req = await loginAs(page, USERS.auth.partner);
    const res = await req.get('/api/users?limit=100');
    expect(res.status()).toBe(200);
    const raw = JSON.stringify(await res.json());
    expect(raw).toContain(USERS.auth.agent);
    expect(raw).not.toContain('auth.other@app-e2e.local');
    expect(raw).not.toContain(USERS.superAdmin);
    expect(raw).not.toContain(USERS.inbox.partner);
    expect((await req.get(`/api/users/${OTHER.user}`)).status()).toBe(403);
    expect((await req.get('/api/users/u-sa')).status()).toBe(403);

    req = await loginAs(page, USERS.auth.agent);
    expect((await req.get('/api/users')).status()).toBe(403);
    expect((await req.get('/api/users/u-auth-bp')).status()).toBe(403);
    expect((await req.get('/api/users/u-auth-ag')).status()).toBe(200); // own profile
  });

  test('tenant settings API returns the own tenant only', async ({ page }) => {
    const req = await loginAs(page, USERS.auth.agent);
    const res = await req.get('/api/tenant');
    expect(res.status()).toBe(200);
    const raw = JSON.stringify(await res.json());
    expect(raw).toContain(TENANT.auth);
    expect(raw).not.toContain(OTHER_TENANT);
  });
});

// /api/users/[id]: a Business Partner manages only the AGENTs of their tenant (and their own profile), and the
// session's role / tenant follow the database on every request (src/lib/active-session.ts via src/auth.ts).
// Each test creates its own throw-away accounts in PT Auth Uji so no shared seed user is changed.
test.describe('partner account boundaries and live role / tenant', () => {
  const HASH = '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW'; // PASSWORD, as in seed/10-auth.sql
  const TMP = { bp2: 'u-auth-tmp-bp2', demote: 'u-auth-tmp-demote' };
  const TMP_EMAIL = { bp2: 'auth.tmp.bp2@app-e2e.local', demote: 'auth.tmp.demote@app-e2e.local' };
  const ids = Object.values(TMP).map((id) => `'${id}'`).join(', ');
  const cleanup = () =>
    sql(`DELETE FROM "crm_agent_AuditLog" WHERE "userId" IN (${ids}) OR "performedById" IN (${ids});
         DELETE FROM "crm_agent_User" WHERE id IN (${ids})`);
  const createPartner = (id: string, email: string) =>
    sql(`INSERT INTO "crm_agent_User" (id, email, password, name, role, "tenantId", "isActive", "createdAt", "updatedAt")
         VALUES ('${id}', '${email}', '${HASH}', 'Tmp Partner', 'BUSINESS_PARTNER', '${TENANT.auth}', true, now(), now())`);

  test.beforeEach(() => {
    applyAuthSeed();
    cleanup();
  });
  test.afterEach(() => cleanup());

  test("a Business Partner cannot read or change another partner's account of the same tenant", async ({ page }) => {
    createPartner(TMP.bp2, TMP_EMAIL.bp2);
    const req = await loginAs(page, USERS.auth.partner);

    const put = await req.put(`/api/users/${TMP.bp2}`, { data: { email: 'attacker@app-e2e.local', name: 'Hijacked' } });
    expect(put.status()).toBe(403);
    expect(sql(`SELECT email || '|' || name FROM "crm_agent_User" WHERE id='${TMP.bp2}'`)).toBe(`${TMP_EMAIL.bp2}|Tmp Partner`);
    expect((await req.get(`/api/users/${TMP.bp2}`)).status()).toBe(403);
    expect((await req.delete(`/api/users/${TMP.bp2}`)).status()).toBe(403);

    // control: own profile and an agent of the tenant are still editable
    expect((await req.put('/api/users/u-auth-bp', { data: { name: 'Auth Partner' } })).status()).toBe(200);
    expect((await req.put('/api/users/u-auth-ag', { data: { name: 'Auth Agent' } })).status()).toBe(200);
  });

  test('a demoted partner loses manage access and a moved user gets the new tenant, without signing in again', async ({ page }) => {
    createPartner(TMP.demote, TMP_EMAIL.demote);
    const req = await loginAs(page, TMP_EMAIL.demote);
    expect((await req.get('/api/users')).status()).toBe(200);
    expect((await (await req.get('/api/auth/session')).json()).user).toMatchObject({ role: 'BUSINESS_PARTNER', tenantId: TENANT.auth });

    sql(`UPDATE "crm_agent_User" SET role='AGENT' WHERE id='${TMP.demote}'`);
    expect((await req.get('/api/users')).status()).toBe(403);
    expect((await (await req.get('/api/auth/session')).json()).user).toMatchObject({ role: 'AGENT', tenantId: TENANT.auth });

    sql(`UPDATE "crm_agent_User" SET "tenantId"='${OTHER_TENANT}' WHERE id='${TMP.demote}'`);
    expect((await (await req.get('/api/auth/session')).json()).user).toMatchObject({ role: 'AGENT', tenantId: OTHER_TENANT });
    const tenant = JSON.stringify(await (await req.get('/api/tenant')).json());
    expect(tenant).toContain(OTHER_TENANT);
    expect(tenant).not.toContain(TENANT.auth);
  });
});
