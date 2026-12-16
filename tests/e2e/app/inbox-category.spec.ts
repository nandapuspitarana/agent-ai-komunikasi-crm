import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { USERS, apiLogin, dictionary, sql } from './helpers';

// Inbox team categories (docs/superpowers/specs/2026-12-16-kategori-percakapan-design.md):
// picker + "by <name>", list badges, filter tabs with counts, ?cat= in the URL, suggested category chip.
// Seed (seed/20-inbox.sql): inb-tech = technical (set by Agent Dua), inb-support = support (set by
// Partner), inb-suggest = no category with suggestedCategory sales, 5 other active sessions uncategorized.

const T = dictionary('en').inbox;

function reseed() {
  execFileSync('docker', ['exec', '-i', 'billing-e2e-pg', 'psql', '-U', 'postgres', '-d', 'crm_app_e2e', '-v', 'ON_ERROR_STOP=1', '-q'], {
    input: fs.readFileSync(path.join(__dirname, 'seed', '20-inbox.sql')),
    stdio: ['pipe', 'ignore', 'inherit'],
  });
}

const row = (page: Page, contact: string) => page.getByRole('button', { name: new RegExp(`^${contact}\\b`) });
const rows = (page: Page) => page.locator('button.conversation-item');
const header = (page: Page) => page.getByRole('heading', { level: 3 }).first();
const picker = (page: Page) => page.getByRole('combobox', { name: T.category });
const tab = (page: Page, label: string) => page.getByRole('tab', { name: new RegExp(`^${label}\\s*\\d+$`) });
const dbCategory = (id: string) =>
  sql(`SELECT coalesce(category,'-'), coalesce("suggestedCategory",'-'), coalesce("categorySetById",'-') FROM "crm_agent_ChatSession" WHERE id='${id}'`);

async function openInbox(page: Page, email: string, query = '') {
  await apiLogin(page, email);
  await page.goto(`/en/inbox${query}`);
  await expect(page.getByText(new RegExp(`^\\d+ ${T.activeConversations}$`))).toBeVisible();
}

async function expectCounts(page: Page, counts: Record<string, number>) {
  for (const [label, n] of Object.entries(counts)) await expect(tab(page, label)).toHaveText(`${label}${n}`);
}

test.beforeEach(() => reseed());

test('picker sets Technical, Support, Sales with a list badge and "by <name>", survives reload, and clears to none', async ({ page }) => {
  await openInbox(page, USERS.inbox.agent1, '?c=inb-bot');
  await expect(picker(page)).toHaveValue('');
  await expect(page.getByText(`${T.categoryBy} `, { exact: false })).toHaveCount(0);

  for (const [value, label] of [['technical', T.catTechnical], ['support', T.catSupport], ['sales', T.catSales]] as const) {
    await picker(page).selectOption(value);
    await expect(row(page, 'Budi Bot')).toContainText(label);
    await expect(page.getByText(`${T.categoryBy} Inbox Agent Satu`)).toBeVisible();
    await expect.poll(() => dbCategory('inb-bot')).toBe(`${value}|-|u-inb-ag1`);
  }

  await page.reload();
  await expect(header(page)).toHaveText('Budi Bot');
  await expect(picker(page)).toHaveValue('sales');
  await expect(row(page, 'Budi Bot')).toContainText(T.catSales);
  await expect(page.getByText(`${T.categoryBy} Inbox Agent Satu`)).toBeVisible();

  await picker(page).selectOption('');
  await expect(page.getByText(`${T.categoryBy} Inbox Agent Satu`)).toHaveCount(0);
  await expect(row(page, 'Budi Bot')).not.toContainText(T.catSales);
  await expect.poll(() => dbCategory('inb-bot')).toBe('-|-|u-inb-ag1');
  await page.reload();
  await expect(picker(page)).toHaveValue('');
});

test('categories set by others show who set them', async ({ page }) => {
  await openInbox(page, USERS.inbox.agent1, '?c=inb-tech');
  await expect(picker(page)).toHaveValue('technical');
  await expect(page.getByText(`${T.categoryBy} Inbox Agent Dua`)).toBeVisible();
  await expect(row(page, 'Eko Teknis')).toContainText(T.catTechnical);
  await row(page, 'Fajar Support').click();
  await expect(picker(page)).toHaveValue('support');
  await expect(page.getByText(`${T.categoryBy} Inbox Partner`)).toBeVisible();
});

test('filter tabs show counts, filter the list, keep ?cat= across reload, and keep a re-categorised row until the filter changes', async ({ page }) => {
  await openInbox(page, USERS.inbox.agent1);
  await expectCounts(page, { [T.catAll]: 8, [T.catTechnical]: 1, [T.catSupport]: 1, [T.catSales]: 0, [T.catNone]: 6 });
  await expect(tab(page, T.catAll)).toHaveAttribute('aria-selected', 'true');
  await expect(rows(page)).toHaveCount(8);

  await tab(page, T.catTechnical).click();
  await expect(page).toHaveURL(/[?&]cat=technical\b/);
  await expect(tab(page, T.catTechnical)).toHaveAttribute('aria-selected', 'true');
  await expect(rows(page)).toHaveCount(1);
  await expect(row(page, 'Eko Teknis')).toBeVisible();

  await page.reload();
  await expect(tab(page, T.catTechnical)).toHaveAttribute('aria-selected', 'true');
  await expect(rows(page)).toHaveCount(1);
  // With no ?c=, the first conversation of the filtered list opens.
  await expect(header(page)).toHaveText('Eko Teknis');

  // Re-categorised under the active filter: the row stays put, the counts move.
  await picker(page).selectOption('support');
  await expect(row(page, 'Eko Teknis')).toContainText(T.catSupport);
  await expect(rows(page)).toHaveCount(1);
  await expectCounts(page, { [T.catTechnical]: 0, [T.catSupport]: 2 });

  await tab(page, T.catSupport).click();
  await expect(page).toHaveURL(/[?&]cat=support\b/);
  await expect(rows(page)).toHaveCount(2);
  await expect(row(page, 'Fajar Support')).toBeVisible();

  await tab(page, T.catTechnical).click();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByText(T.noActiveConversations)).toBeVisible();

  await tab(page, T.catNone).click();
  await expect(rows(page)).toHaveCount(6);
  await expect(row(page, 'Dewi Saran')).toBeVisible();

  // Arrow keys move between tabs.
  await tab(page, T.catNone).press('ArrowLeft');
  await expect(tab(page, T.catSales)).toBeFocused();
  await expect(page).toHaveURL(/[?&]cat=sales\b/);

  // ?cat= together with ?c= (deep link) and an invalid ?cat= falling back to All.
  await page.goto('/en/inbox?c=inb-suggest&cat=none');
  await expect(header(page)).toHaveText('Dewi Saran');
  await expect(tab(page, T.catNone)).toHaveAttribute('aria-selected', 'true');
  await page.goto('/en/inbox?cat=bogus');
  await expect(tab(page, T.catAll)).toHaveAttribute('aria-selected', 'true');
  await expect(rows(page)).toHaveCount(8);
});

test('"Apply" on a suggested category sets it; clearing brings the suggestion back', async ({ page }) => {
  await openInbox(page, USERS.inbox.agent1, '?c=inb-suggest');
  const chip = page.getByRole('button', { name: `${T.categorySuggested}: ${T.catSales} · ${T.categoryApply}` });
  await expect(chip).toBeVisible();
  await expect(picker(page)).toHaveValue('');
  await expect(row(page, 'Dewi Saran')).not.toContainText(T.catSales);

  await chip.click();
  await expect(chip).toHaveCount(0);
  await expect(picker(page)).toHaveValue('sales');
  await expect(row(page, 'Dewi Saran')).toContainText(T.catSales);
  await expect(page.getByText(`${T.categoryBy} Inbox Agent Satu`)).toBeVisible();
  await expect.poll(() => dbCategory('inb-suggest')).toBe('sales|sales|u-inb-ag1');

  await picker(page).selectOption('');
  await expect(chip).toBeVisible();
  await expect.poll(() => dbCategory('inb-suggest')).toBe('-|sales|u-inb-ag1');

  // Sessions without a suggestion show no chip.
  await row(page, 'Budi Bot').click();
  await expect(page.getByRole('button', { name: new RegExp(T.categoryApply) })).toHaveCount(0);
});

test('category API: every role of the tenant may set it; bad values and unknown sessions are refused', async ({ page }) => {
  await apiLogin(page, USERS.inbox.partner);
  const ok = await page.request.patch('/api/chat/sessions/inb-bot/category', { data: { category: 'sales' } });
  expect(ok.status()).toBe(200);
  expect(await ok.json()).toMatchObject({ category: 'sales', categorySetByName: 'Inbox Partner' });
  expect(dbCategory('inb-bot')).toBe('sales|-|u-inb-bp');

  const bad = await page.request.patch('/api/chat/sessions/inb-bot/category', { data: { category: 'billing' } });
  expect(bad.status()).toBe(400);
  const missing = await page.request.patch('/api/chat/sessions/does-not-exist/category', { data: { category: 'sales' } });
  expect(missing.status()).toBe(404);
  expect(dbCategory('inb-bot')).toBe('sales|-|u-inb-bp');

  // Another tenant's user cannot touch this tenant's sessions.
  await page.context().clearCookies();
  await apiLogin(page, USERS.ops.agent);
  const foreign = await page.request.patch('/api/chat/sessions/inb-bot/category', { data: { category: 'technical' } });
  expect(foreign.status()).toBe(404);
  expect(dbCategory('inb-bot')).toBe('sales|-|u-inb-bp');
});

test('a failed category change rolls back and says so', async ({ page }) => {
  await openInbox(page, USERS.inbox.agent1, '?c=inb-bot');
  await page.route('**/api/chat/sessions/inb-bot/category', (route) => route.fulfill({ status: 500, body: '{}' }));
  await picker(page).selectOption('technical');
  await expect(page.getByRole('alert').filter({ hasText: T.categoryFailed })).toBeVisible();
  await expect(picker(page)).toHaveValue('');
  await expect(row(page, 'Budi Bot')).not.toContainText(T.catTechnical);
  expect(dbCategory('inb-bot')).toBe('-|-|-');
});
