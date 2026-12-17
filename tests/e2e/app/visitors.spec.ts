import { test, expect, type Page } from '@playwright/test';
import { TENANT, USERS, apiLogin, sql, sqlInt, dictionary, shot } from './helpers';

// Visitors & Leads (src/app/[lang]/(dashboard)/visitors/page.tsx, src/components/visitors/*,
// src/app/api/visitors/**) for tenant "PT Ops Uji". Data: seed/30-ops.sql.
const T = TENANT.ops;
const v = dictionary('en').visitors;
const sidebar = dictionary('en').sidebar;
const common = dictionary('en').common;

const VP = `"crm_agent_VisitorProfile"`;
const own = `${VP} WHERE "tenantId" = '${T}'`;

async function openVisitors(page: Page) {
  const list = page.waitForResponse((r) => r.url().includes('/api/visitors?') && r.request().method() === 'GET');
  await page.goto('/en/visitors');
  expect((await list).status()).toBe(200);
  await expect(page.getByRole('heading', { name: v.title, level: 1 })).toBeVisible();
}

const rows = (page: Page) => page.locator('tbody tr:not([aria-hidden])');
const rowFor = (page: Page, text: string) => rows(page).filter({ hasText: text });
const statValue = (page: Page, title: string) =>
  page.locator('p.text-sm.font-medium', { hasText: new RegExp(`^${title}$`) }).locator('xpath=following-sibling::h4');
const classificationSelect = (page: Page) => page.locator('select', { has: page.locator('option[value="hot_lead"]') });
const scoreSelect = (page: Page) => page.locator('select', { has: page.locator('option[value="90"]') });
const drawer = (page: Page) => page.getByRole('dialog', { name: v.visitorDetails });

/** Names in table order as the DB orders them (lastSeenAt desc); anonymous rows show "Anonymous". */
const expectedNames = (where = '') =>
  sql(`SELECT COALESCE(name, '${v.anonymous}') FROM ${own} ${where} ORDER BY "lastSeenAt" DESC`).split('\n').filter(Boolean);

async function waitForList(page: Page, predicate: (u: URL) => boolean) {
  return page.waitForResponse((r) => {
    if (!r.url().includes('/api/visitors?')) return false;
    return predicate(new URL(r.url()));
  });
}

test.describe('visitors', () => {
  test.beforeEach(async ({ page }) => {
    await apiLogin(page, USERS.ops.partner);
  });

  test('list shows only this tenant\'s visitors, in last-seen order, with stats cards from the DB', async ({ page }) => {
    await openVisitors(page);
    const names = expectedNames();
    await expect(rows(page)).toHaveCount(names.length);
    for (let i = 0; i < names.length; i++) {
      await expect(rows(page).nth(i).locator('td').nth(1).locator('p').first()).toHaveText(names[i]);
    }

    await expect(statValue(page, v.totalVisitors)).toHaveText(String(sqlInt(`SELECT COUNT(*) FROM ${own}`)));
    await expect(statValue(page, v.hotLeads)).toHaveText(String(sqlInt(`SELECT COUNT(*) FROM ${own} AND "leadClassification"='hot_lead'`)));
    await expect(statValue(page, v.bookingReady)).toHaveText(String(sqlInt(`SELECT COUNT(*) FROM ${own} AND "leadClassification"='booking'`)));
    await expect(statValue(page, v.avgLeadScore)).toHaveText(
      String(Math.round(Number(sql(`SELECT COALESCE(AVG("leadScore"),0) FROM ${own} AND "leadScore" > 0`))))
    );

    // Other tenants' visitors (seeded by other areas) never show up
    const foreign = sql(`SELECT name FROM ${VP} WHERE "tenantId" <> '${T}' AND name IS NOT NULL LIMIT 5`).split('\n').filter(Boolean);
    for (const name of foreign) await expect(rowFor(page, name)).toHaveCount(0);
    await shot(page, 'ops-visitors-list');
  });

  test('a row shows score, contact info, lead class, device/browser, utm, sessions and last seen', async ({ page }) => {
    await openVisitors(page);
    const [name, email, phone, score, browser, utm, sessions, lastSeen] = sql(
      `SELECT name, email, phone, "leadScore", "browserName", "utmSource", sessions,
              to_char("lastSeenAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') FROM ${VP} WHERE id = 'ops-vp-hot-1'`
    ).split('|');
    const row = rowFor(page, name);
    await expect(row).toHaveCount(1);
    const cells = row.locator('td');
    await expect(cells.nth(0)).toContainText(score);
    await expect(cells.nth(1)).toContainText(email);
    await expect(cells.nth(1)).toContainText(phone);
    await expect(cells.nth(2)).toHaveText('Hot Lead');
    await expect(cells.nth(3)).toContainText(browser);
    await expect(cells.nth(3)).toContainText(`utm: ${utm}`);
    await expect(cells.nth(4)).toHaveText(sessions);
    // Browser runs en-US / Asia/Jakarta (playwright.app.config.ts)
    await expect(cells.nth(5)).toHaveText(new Date(lastSeen).toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }));

    // Anonymous visitor: "Anonymous" plus the first 8 chars of the contact id
    const contact = sql(`SELECT "contactId" FROM ${VP} WHERE id = 'ops-vp-cold'`);
    const anon = rowFor(page, `${contact.substring(0, 8)}...`);
    await expect(anon).toHaveCount(1);
    await expect(anon.locator('td').nth(1)).toContainText(v.anonymous);
    await expect(anon.locator('td').nth(2)).toHaveText('Cold');
    await expect(anon.locator('td').nth(3)).toContainText(v.unknownBrowser);
  });

  test('search by name, email and phone (debounced, case-insensitive) and the empty result', async ({ page }) => {
    await openVisitors(page);
    const search = page.getByPlaceholder(v.searchPlaceholder);

    for (const term of ['budi', 'CITRA@OPS-VISITOR', '+62812000']) {
      const resp = waitForList(page, (u) => u.searchParams.get('search') === term);
      await search.fill(term);
      await resp;
      const names = expectedNames(
        `AND (name ILIKE '%${term}%' OR email ILIKE '%${term}%' OR phone ILIKE '%${term.replace(/'/g, "''")}%')`
      );
      expect(names.length).toBe(1);
      await expect(rows(page)).toHaveCount(1);
      await expect(rows(page).first()).toContainText(names[0]);
    }

    const none = waitForList(page, (u) => u.searchParams.get('search') === 'zz-no-such-visitor');
    await search.fill('zz-no-such-visitor');
    await none;
    await expect(page.getByText(v.noVisitors)).toBeVisible();

    const all = waitForList(page, (u) => !u.searchParams.has('search'));
    await search.fill('');
    await all;
    await expect(rows(page)).toHaveCount(expectedNames().length);
  });

  test('filter by lead class, then by minimum score', async ({ page }) => {
    await openVisitors(page);
    for (const [cls, label] of [['hot_lead', 'Hot Lead'], ['warm', 'Warm'], ['cold', 'Cold'], ['support', 'Support'], ['booking', 'Booking']]) {
      const resp = waitForList(page, (u) => u.searchParams.get('classification') === cls);
      await classificationSelect(page).selectOption(cls);
      await resp;
      const names = expectedNames(`AND "leadClassification" = '${cls}'`);
      await expect(rows(page)).toHaveCount(names.length);
      for (let i = 0; i < names.length; i++) await expect(rows(page).nth(i)).toContainText(names[i]);
      for (let i = 0; i < names.length; i++) await expect(rows(page).nth(i).locator('td').nth(2)).toHaveText(label);
    }

    const all = waitForList(page, (u) => !u.searchParams.has('classification'));
    await classificationSelect(page).selectOption('');
    await all;
    await expect(rows(page)).toHaveCount(expectedNames().length);

    const s90 = waitForList(page, (u) => u.searchParams.get('minScore') === '90');
    await scoreSelect(page).selectOption('90');
    await s90;
    const high = expectedNames(`AND "leadScore" > 90`);
    await expect(rows(page)).toHaveCount(high.length);
    await expect(rows(page).first()).toContainText(high[0]);
  });

  test('"Score > 75" excludes a visitor whose score is exactly 75', async ({ page }) => {
    // Regression guard (was a bug): the score filter is labelled "Score > N" but the API filters leadScore >= N (gte)
    // (src/app/api/visitors/route.ts:42-44)
    await openVisitors(page);
    expect(sqlInt(`SELECT COUNT(*) FROM ${own} AND "leadScore" = 75`)).toBeGreaterThan(0);
    const resp = waitForList(page, (u) => u.searchParams.get('minScore') === '75');
    await scoreSelect(page).selectOption('75');
    await resp;
    await expect(rows(page)).toHaveCount(expectedNames(`AND "leadScore" > 75`).length, { timeout: 5_000 });
  });

  test('detail drawer shows the visitor and their chat sessions as stored, closes with Esc and with the close button', async ({ page }) => {
    await openVisitors(page);
    const [name, email, phone, contact, score, city, country, lat, lng, ref, landing, src, med, cmp, device, browser, os, topics] = sql(
      `SELECT name, email, phone, "contactId", "leadScore", city, country, latitude, longitude, "referrerUrl", "pageUrl",
              "utmSource", "utmMedium", "utmCampaign", "deviceType", "browserName", os, array_to_string("topicsDiscussed", ';')
       FROM ${VP} WHERE id = 'ops-vp-hot-1'`
    ).split('|');

    const detail = page.waitForResponse((r) => r.url().endsWith('/api/visitors/ops-vp-hot-1'));
    await rowFor(page, name).getByRole('button', { name: v.view }).click();
    expect((await detail).status()).toBe(200);
    const dlg = drawer(page);
    await expect(dlg).toBeVisible();
    await expect(dlg.getByRole('heading', { name, level: 3 })).toBeVisible();
    await expect(dlg).toContainText(email);
    await expect(dlg).toContainText(phone);
    await expect(dlg).toContainText(`ID: ${contact}`);
    await expect(dlg).toContainText('Hot Lead');
    await expect(dlg).toContainText(score);
    for (const topic of topics.split(';')) await expect(dlg.getByText(topic, { exact: true })).toBeVisible();
    const maps = dlg.getByRole('link', { name: `${city}, ${country}` });
    await expect(maps).toHaveAttribute('href', `https://maps.google.com/?q=${Number(lat)},${Number(lng)}`);
    await expect(dlg).toContainText(`${browser} on ${os}`);
    await expect(dlg).toContainText(device);
    await expect(dlg.getByText(ref, { exact: true })).toBeVisible();
    await expect(dlg.getByText(landing, { exact: true })).toBeVisible();
    await expect(dlg.getByText(`src: ${src}`)).toBeVisible();
    await expect(dlg.getByText(`med: ${med}`)).toBeVisible();
    await expect(dlg.getByText(`cmp: ${cmp}`)).toBeVisible();

    // Sessions linked by contactId, newest first, with their message counts
    const sess = sql(
      `SELECT s.status, (SELECT COUNT(*) FROM "crm_agent_Message" m WHERE m."sessionId" = s.id)
       FROM "crm_agent_ChatSession" s WHERE s."tenantId" = '${T}' AND s."contactId" = '${contact}' ORDER BY s."createdAt" DESC`
    ).split('\n');
    await expect(dlg.getByRole('heading', { name: `${v.chatSessions} (${sess.length})` })).toBeVisible();
    const cards = dlg.locator('div.rounded-lg.border', { hasText: `${v.status}:` });
    await expect(cards).toHaveCount(sess.length);
    for (let i = 0; i < sess.length; i++) {
      const [status, msgs] = sess[i].split('|');
      await expect(cards.nth(i)).toContainText(`${v.status}: ${status}`);
      await expect(cards.nth(i)).toContainText(`${msgs} ${v.msgs}`);
    }
    await shot(page, 'ops-visitors-drawer');

    await page.keyboard.press('Escape');
    await expect(dlg).toHaveCount(0);

    // Re-open another visitor: never shows the previous one, close with the X button
    await rowFor(page, 'Citra Lestari').getByRole('button', { name: v.view }).click();
    await expect(drawer(page).getByRole('heading', { name: 'Citra Lestari', level: 3 })).toBeVisible();
    await expect(drawer(page)).not.toContainText(email);
    await drawer(page).getByRole('button', { name: common.close }).click();
    await expect(drawer(page)).toHaveCount(0);
  });

  test('detail drawer for an anonymous visitor without location data', async ({ page }) => {
    await openVisitors(page);
    const contact = sql(`SELECT "contactId" FROM ${VP} WHERE id = 'ops-vp-cold'`);
    await rowFor(page, `${contact.substring(0, 8)}...`).getByRole('button', { name: v.view }).click();
    const dlg = drawer(page);
    await expect(dlg.getByRole('heading', { name: v.anonymous, level: 3 })).toBeVisible();
    await expect(dlg).toContainText(`ID: ${contact}`);
    await expect(dlg).toContainText('Cold');
    await expect(dlg.getByText(v.directNone)).toBeVisible();
    const n = sqlInt(`SELECT COUNT(*) FROM "crm_agent_ChatSession" WHERE "tenantId"='${T}' AND "contactId"='${contact}'`);
    await expect(dlg.getByRole('heading', { name: `${v.chatSessions} (${n})` })).toBeVisible();
    // clicking the backdrop closes it too
    await page.mouse.click(500, 450);
    await expect(dlg).toHaveCount(0);
  });

  test('detail drawer: unknown browser/OS is shown as "Unknown", not a bare " on "', async ({ page }) => {
    // Regression guard (was a bug): Technology renders `{browserName} on {os}` without a fallback, so a visitor with no browser/OS shows " on "
    // (src/components/visitors/VisitorDetailDrawer.tsx:171)
    await openVisitors(page);
    const contact = sql(`SELECT "contactId" FROM ${VP} WHERE id = 'ops-vp-cold'`);
    await rowFor(page, `${contact.substring(0, 8)}...`).getByRole('button', { name: v.view }).click();
    const tech = drawer(page).locator('div.rounded-xl', { has: page.getByRole('heading', { name: v.technology }) });
    await expect(tech.locator('p').first()).toHaveText(new RegExp(v.unknown), { timeout: 5_000 });
  });

  test('sidebar shows the hot-lead count badge on Visitors', async ({ page }) => {
    const hot = sqlInt(`SELECT COUNT(*) FROM ${own} AND "leadClassification"='hot_lead'`);
    expect(hot).toBeGreaterThan(0);
    await page.goto('/en/dashboard');
    const link = page.locator('#dashboard-sidebar nav a', { hasText: sidebar.visitors });
    await expect(link.locator('span.bg-red-500')).toHaveText(String(hot));
  });

  test('visitors API: tenant isolation and auth', async ({ page, playwright }) => {
    const req = page.context().request;
    // detail of an own visitor works; an unknown id is 404
    expect((await req.get('/api/visitors/ops-vp-warm')).status()).toBe(200);
    expect((await req.get('/api/visitors/00000000-0000-4000-8000-000000000000')).status()).toBe(404);
    // a visitor of another tenant (if another area seeded one) is 404, and absent from the list
    const foreignId = sql(`SELECT id FROM ${VP} WHERE "tenantId" <> '${T}' LIMIT 1`);
    if (foreignId) {
      expect((await req.get(`/api/visitors/${foreignId}`)).status()).toBe(404);
    }
    const list = await (await req.get('/api/visitors?limit=100')).json();
    expect(list.data.every((x: any) => x.tenantId === T)).toBe(true);
    expect(list.total).toBe(sqlInt(`SELECT COUNT(*) FROM ${own}`));
    // by-contact lookup is scoped to the tenant too
    const byContact = await (await req.get('/api/visitors/by-contact/ops-v-hot-1')).json();
    expect(byContact.visitor.id).toBe('ops-vp-hot-1');

    const anon = await playwright.request.newContext({ baseURL: 'http://localhost:3901' });
    expect((await anon.get('/api/visitors')).status()).toBe(401);
    expect((await anon.get('/api/visitors/ops-vp-warm')).status()).toBe(401);
    await anon.dispose();
  });

  test('agent sees the same tenant visitors', async ({ browser }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await apiLogin(page, USERS.ops.agent);
    await openVisitors(page);
    await expect(rows(page)).toHaveCount(expectedNames().length);
    await ctx.close();
  });

  test('more visitors than one page: every visitor is reachable from the list', async ({ page }) => {
    // Regression guard (was a bug): the page requests /api/visitors with the default limit of 20 and has no paging, so visitors past the
    // 20th are unreachable while "Total Visitors" counts them (src/app/[lang]/(dashboard)/visitors/page.tsx:44-50)
    const bulk = Array.from({ length: 20 }, (_, i) =>
      `('ops-vp-bulk-${i}', '${T}', 'ops-v-bulk-${i}', 'Bulk Visitor ${i}', 'cold', 0, now() - interval '${i + 2} days', now())`
    ).join(',');
    sql(`DELETE FROM ${VP} WHERE id LIKE 'ops-vp-bulk-%'`);
    sql(`INSERT INTO ${VP} (id, "tenantId", "contactId", name, "leadClassification", "leadScore", "lastSeenAt", "updatedAt") VALUES ${bulk}`);
    try {
      await openVisitors(page);
      const total = sqlInt(`SELECT COUNT(*) FROM ${own}`);
      await expect(statValue(page, v.totalVisitors)).toHaveText(String(total));
      // Either all rows are listed, or a pager lets the user reach the rest
      const pager = page.getByRole('button', { name: /^(next|next page|load more|›|»)$/i });
      if (await pager.count()) {
        await pager.first().click();
        await expect(rowFor(page, 'Bulk Visitor 19')).toHaveCount(1, { timeout: 5_000 });
      } else {
        await expect(rows(page)).toHaveCount(total, { timeout: 5_000 });
      }
    } finally {
      sql(`DELETE FROM ${VP} WHERE id LIKE 'ops-vp-bulk-%'`);
    }
  });
});
