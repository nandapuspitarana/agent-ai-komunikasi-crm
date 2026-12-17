import { test, expect, type Page } from '@playwright/test';
import { TENANT, USERS, apiLogin, sql, sqlInt, dictionary, shot } from './helpers';

// Dashboard overview (src/app/[lang]/(dashboard)/dashboard/page.tsx) for tenant "PT Ops Uji".
// Data: seed/30-ops.sql. Every expected number is computed here with SQL, not taken from the API.
const T = TENANT.ops;
const d = dictionary('en').dashboard;

const sessions = `"crm_agent_ChatSession" WHERE "tenantId" = '${T}'`;
const expected = () => {
  const total = sqlInt(`SELECT COUNT(*) FROM ${sessions}`);
  const resolved = sqlInt(`SELECT COUNT(*) FROM ${sessions} AND status = 'closed'`);
  const pending = sqlInt(`SELECT COUNT(*) FROM ${sessions} AND status = 'queue'`);
  const inProgress = sqlInt(`SELECT COUNT(*) FROM ${sessions} AND status IN ('bot','agent')`);
  const reviews = sqlInt(`SELECT COUNT(*) FROM ${sessions} AND rating IS NOT NULL`);
  const avg = Number(sql(`SELECT COALESCE(ROUND(AVG(rating)::numeric, 1), 0) FROM ${sessions} AND rating IS NOT NULL`));
  return { total, resolved, pending, inProgress, reviews, avg };
};

async function openDashboard(page: Page) {
  const stats = page.waitForResponse((r) => r.url().includes('/api/dashboard/stats'));
  await page.goto('/en/dashboard');
  expect((await stats).status()).toBe(200);
  await expect(page.getByRole('heading', { name: d.title, level: 1 })).toBeVisible();
}

/** The big number under a stat card title (an <h3> followed by a <p>). */
const cardValue = (page: Page, title: string) =>
  page.getByRole('heading', { name: title, exact: true, level: 3 }).locator('xpath=following-sibling::p[1]');

/** Count next to a label in the "Chat Status Distribution" list. */
const distCount = (page: Page, label: string) =>
  page.locator(`xpath=//span[normalize-space()="${label}"]/ancestor::div[contains(@class,"justify-between")][1]/span[last()]`);

test.describe('dashboard', () => {
  test.beforeAll(() => {
    // Sanity: the ops seed is loaded (seed/30-ops.sql)
    expect(sqlInt(`SELECT COUNT(*) FROM ${sessions}`)).toBeGreaterThan(0);
  });

  test('partner: overview cards and status distribution match the tenant\'s sessions in the DB', async ({ page }) => {
    await apiLogin(page, USERS.ops.partner);
    await openDashboard(page);
    const e = expected();
    // Other tenants have sessions too: the numbers must only count this tenant's
    expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_ChatSession"`)).toBeGreaterThanOrEqual(e.total);

    await expect(cardValue(page, d.totalChats)).toHaveText(String(e.total));
    await expect(cardValue(page, d.resolvedChats)).toHaveText(String(e.resolved));
    await expect(cardValue(page, d.inProgressChats)).toHaveText(String(e.inProgress));
    await expect(cardValue(page, d.pendingChats)).toHaveText(String(e.pending));
    await expect(cardValue(page, d.totalReviews)).toHaveText(String(e.reviews));
    expect(Number(await cardValue(page, d.avgCsat).textContent())).toBe(e.avg);

    await expect(page.getByRole('heading', { name: d.chatStatusDist })).toBeVisible();
    await expect(distCount(page, d.resolved)).toHaveText(String(e.resolved));
    await expect(distCount(page, d.inProgress)).toHaveText(String(e.inProgress));
    await expect(distCount(page, d.pending)).toHaveText(String(e.pending));
    await shot(page, 'ops-dashboard-overview');
  });

  test('agent sees the same tenant-wide numbers as the partner', async ({ page }) => {
    await apiLogin(page, USERS.ops.agent);
    await openDashboard(page);
    const e = expected();
    await expect(cardValue(page, d.totalChats)).toHaveText(String(e.total));
    await expect(cardValue(page, d.resolvedChats)).toHaveText(String(e.resolved));
    await expect(cardValue(page, d.inProgressChats)).toHaveText(String(e.inProgress));
    await expect(cardValue(page, d.pendingChats)).toHaveText(String(e.pending));
    await expect(cardValue(page, d.totalReviews)).toHaveText(String(e.reviews));
  });

  test('shows the loading skeleton until the stats arrive, then the cards', async ({ page }) => {
    await apiLogin(page, USERS.ops.partner);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    await page.route('**/api/dashboard/stats', async (route) => {
      await gate;
      await route.continue();
    });
    await page.goto('/en/dashboard');
    const loading = page.getByText(d.loadingStats);
    await expect(loading).toBeAttached();
    await expect(page.getByRole('heading', { name: d.totalChats, level: 3 })).toHaveCount(0);
    release();
    await expect(loading).toHaveCount(0);
    await expect(cardValue(page, d.totalChats)).toHaveText(String(expected().total));
  });

  test('stats API: 401 without a session', async ({ request }) => {
    const res = await request.get('/api/dashboard/stats');
    expect(res.status()).toBe(401);
  });

  test('rating tab: CSAT average, distribution, leaderboard and recent reviews match the DB', async ({ page }) => {
    await apiLogin(page, USERS.ops.partner);
    await openDashboard(page);
    await page.getByRole('button', { name: d.tabRating }).click();
    const e = expected();

    await expect(page.getByRole('heading', { name: d.csatOverview })).toBeVisible();
    await expect(page.getByText(`${d.basedOn} ${e.reviews} ${d.reviews}`)).toBeVisible();

    // Distribution: percentage per star, from SQL
    for (const stars of [5, 4, 3, 2, 1]) {
      const n = sqlInt(`SELECT COUNT(*) FROM ${sessions} AND rating = ${stars}`);
      const pct = e.reviews ? Math.round((n / e.reviews) * 100) : 0;
      const row = page.locator(`xpath=//div[contains(@class,"w-4") and normalize-space()="${stars}"]/parent::div`);
      await expect(row.locator('div.text-right')).toHaveText(`${pct}%`);
    }

    // Leaderboard: Ops Agent (closed sessions assigned to them) and the AI Bot (closed, unassigned)
    const agentResolved = sqlInt(`SELECT COUNT(*) FROM ${sessions} AND status='closed' AND "assignedAgentId"='u-ops-ag'`);
    const agentScore = Number(sql(`SELECT ROUND(AVG(rating)::numeric,1) FROM ${sessions} AND status='closed' AND "assignedAgentId"='u-ops-ag' AND rating IS NOT NULL`)).toFixed(1);
    const aiResolved = sqlInt(`SELECT COUNT(*) FROM ${sessions} AND status='closed' AND "assignedAgentId" IS NULL`);
    const aiScore = Number(sql(`SELECT ROUND(AVG(rating)::numeric,1) FROM ${sessions} AND status='closed' AND "assignedAgentId" IS NULL AND rating IS NOT NULL`)).toFixed(1);
    const entry = (name: string) => page.locator('div.rounded-xl', { has: page.getByRole('heading', { name, exact: true, level: 4 }) });
    await expect(entry('Ops Agent')).toContainText(`${agentResolved} ${d.chatsResolved}`);
    await expect(entry('Ops Agent')).toContainText(agentScore);
    await expect(entry('AI Bot')).toContainText(`${aiResolved} ${d.chatsResolved}`);
    await expect(entry('AI Bot')).toContainText(aiScore);
    // Only this tenant's people: no seeded user of another tenant
    await expect(page.getByText('Inbox Agent Satu')).toHaveCount(0);

    // Recent reviews: every seeded review comment is listed
    await expect(page.getByRole('heading', { name: d.recentRatings })).toBeVisible();
    for (const review of sql(`SELECT review FROM ${sessions} AND rating IS NOT NULL AND review IS NOT NULL`).split('\n')) {
      await expect(page.getByText(review, { exact: true })).toBeVisible();
    }
    await shot(page, 'ops-dashboard-rating');
  });

  test('rating tab: the CSAT star row reflects the average rating', async ({ page }) => {
    // Regression guard (was a bug): the five CSAT stars are hard-coded to 4 filled (`star <= 4`), whatever the average is
    // (src/app/[lang]/(dashboard)/dashboard/page.tsx:536)
    await apiLogin(page, USERS.ops.partner);
    await openDashboard(page);
    await page.getByRole('button', { name: d.tabRating }).click();
    const card = page.getByRole('heading', { name: d.csatOverview }).locator('xpath=..');
    const starRow = card.locator('div.mb-1').first();
    await expect(starRow.locator('svg')).toHaveCount(5);
    const filled = starRow.locator('svg.fill-amber-400');
    await expect(filled).toHaveCount(Math.round(expected().avg), { timeout: 5_000 });
  });

  test('rating tab: no made-up agents on the leaderboard when nobody has resolved a chat', async ({ page }) => {
    // Regression guard (was a bug): an empty leaderboard falls back to hard-coded demo rows "Agent Sarah" / "Agent John" / "AI Bot 540"
    // (src/app/[lang]/(dashboard)/dashboard/page.tsx:212-220)
    await apiLogin(page, USERS.ops.partner);
    await page.route('**/api/dashboard/stats', async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      await route.fulfill({ response: res, json: { ...body, agentLeaderboard: [] } });
    });
    await page.goto('/en/dashboard');
    await page.getByRole('button', { name: d.tabRating }).click();
    await expect(page.getByRole('heading', { name: d.agentLeaderboard })).toBeVisible();
    await expect(page.getByText('Agent Sarah')).toHaveCount(0, { timeout: 5_000 });
  });

  test('AI agent tab: AI resolves / effectiveness / CSAT and the latest bot replies come from the DB', async ({ page }) => {
    await apiLogin(page, USERS.ops.partner);
    await openDashboard(page);
    await page.getByRole('button', { name: d.tabAiAgent }).click();
    const e = expected();
    const aiResolved = sqlInt(`SELECT COUNT(*) FROM ${sessions} AND status='closed' AND "assignedAgentId" IS NULL`);
    const aiCsat = Number(sql(`SELECT COALESCE(ROUND(AVG(rating)::numeric,1),0) FROM ${sessions} AND status='closed' AND "assignedAgentId" IS NULL AND rating IS NOT NULL`)).toFixed(1);
    await expect(cardValue(page, 'AI Resolves')).toHaveText(String(aiResolved));
    await expect(cardValue(page, 'Effectiveness Index')).toHaveText(`${Math.round((aiResolved / e.total) * 100)}%`);
    await expect(cardValue(page, 'AI Avg. CSAT')).toHaveText(aiCsat);

    await expect(page.getByRole('heading', { name: d.recentAiReplies })).toBeVisible();
    const latest = sql(
      `SELECT m.content || '|' || s."contactId" FROM "crm_agent_Message" m JOIN "crm_agent_ChatSession" s ON s.id = m."sessionId"
       WHERE s."tenantId" = '${T}' AND m."senderType" = 'bot' ORDER BY m."createdAt" DESC LIMIT 5`
    ).split('\n');
    const panel = page.locator('div.lg\\:col-span-1', { has: page.getByRole('heading', { name: d.recentAiReplies }) });
    await expect(panel.locator('p.text-sm')).toHaveCount(latest.length);
    for (const row of latest) {
      const [content, contact] = row.split('|');
      // Bot replies may be HTML: the list shows them as plain text
      const text = content.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
      const item = panel.locator('div.p-4', { hasText: text });
      await expect(item).toBeVisible();
      await expect(item).toContainText(`to ${contact}`);
    }
    await shot(page, 'ops-dashboard-ai-agent');
  });

  test('AI cost tab: with no observability backend the tab shows its empty state, also after a range change', async ({ page }) => {
    await apiLogin(page, USERS.ops.partner);
    // The API itself reports the proxy failure (stub answers 404 for /observability/dashboard)
    const api = await page.context().request.get('/api/dashboard/ai-cost?days=7');
    expect(api.ok()).toBe(false);
    expect((await api.json()).error).toBeTruthy();

    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openDashboard(page);
    await page.getByRole('button', { name: d.tabAiCost }).click();
    await expect(page.getByText('Data Observability Belum Tersedia')).toBeVisible();

    const req14 = page.waitForRequest((r) => r.url().includes('/api/dashboard/ai-cost?days=14'));
    await page.getByRole('button', { name: '14 Hari' }).click();
    await req14;
    await expect(page.getByRole('button', { name: 'Perbarui' })).toBeEnabled();
    await expect(page.getByText('Data Observability Belum Tersedia')).toBeVisible();
    expect(errors).toEqual([]);
    await shot(page, 'ops-dashboard-ai-cost-empty');
  });

  test('AI cost tab: does not claim "Live Connected" when the observability data is unavailable', async ({ page }) => {
    // Regression guard (was a bug): the "Live Connected" badge is rendered unconditionally, also when the proxy request failed
    // (src/app/[lang]/(dashboard)/dashboard/page.tsx:1162-1165)
    await apiLogin(page, USERS.ops.partner);
    await openDashboard(page);
    await page.getByRole('button', { name: d.tabAiCost }).click();
    await expect(page.getByText('Data Observability Belum Tersedia')).toBeVisible();
    await expect(page.getByText('Live Connected')).toHaveCount(0, { timeout: 5_000 });
  });
});
