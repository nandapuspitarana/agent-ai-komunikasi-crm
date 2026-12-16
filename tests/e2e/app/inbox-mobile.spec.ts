import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { USERS, apiLogin, dictionary } from './helpers';

// Inbox on a phone (390x844): one pane at a time (list -> chat -> back), no horizontal page overflow.

const T = dictionary('en').inbox;
const C = dictionary('en').common;

function reseed() {
  execFileSync('docker', ['exec', '-i', 'billing-e2e-pg', 'psql', '-U', 'postgres', '-d', 'crm_app_e2e', '-v', 'ON_ERROR_STOP=1', '-q'], {
    input: fs.readFileSync(path.join(__dirname, 'seed', '20-inbox.sql')),
    stdio: ['pipe', 'ignore', 'inherit'],
  });
}

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const row = (page: Page, contact: string) => page.getByRole('button', { name: new RegExp(`^${contact}\\b`) });
const header = (page: Page) => page.getByRole('heading', { level: 3 }).first();
const composer = (page: Page) => page.getByPlaceholder(T.typeMessage);
const back = (page: Page) => page.getByRole('button', { name: C.back, exact: true });

async function expectNoHorizontalOverflow(page: Page) {
  const m = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
    vw: window.innerWidth,
    scrollX: (window.scrollTo(1000, window.scrollY), window.scrollX),
  }));
  expect(m.doc, JSON.stringify(m)).toBeLessThanOrEqual(m.vw);
  expect(m.body, JSON.stringify(m)).toBeLessThanOrEqual(m.vw);
  expect(m.scrollX, JSON.stringify(m)).toBe(0);
}

async function expectInViewport(page: Page, locator: ReturnType<Page['locator']>) {
  const box = await locator.boundingBox();
  expect(box, 'element has a box').not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390 + 0.5);
}

test.beforeEach(() => reseed());

test('390x844: list -> chat -> back, everything inside the viewport', async ({ page }) => {
  await apiLogin(page, USERS.inbox.agent1);
  await page.goto('/en/inbox');
  await expect(page.getByText(`8 ${T.activeConversations}`)).toBeVisible();

  // List pane only.
  await expect(row(page, 'Sari Antre')).toBeVisible();
  await expect(composer(page)).toBeHidden();
  await expect(back(page)).toBeHidden();
  await expectInViewport(page, row(page, 'Sari Antre'));
  await expectInViewport(page, page.getByRole('tablist', { name: T.categoryFilter }));
  await expectNoHorizontalOverflow(page);

  // Chat pane only.
  await row(page, 'Sari Antre').tap();
  await expect(header(page)).toHaveText('Sari Antre');
  await expect(page.locator('.chat-html-content', { hasText: 'Paket saya belum sampai.' })).toBeVisible();
  await expect(row(page, 'Budi Bot')).toBeHidden();
  await expect(page).toHaveURL(/[?&]c=inb-queue\b/);
  for (const el of [back(page), page.getByRole('combobox', { name: T.category }), page.getByRole('button', { name: T.takeConversation }), page.getByRole('button', { name: T.closeConversation }), composer(page)]) {
    await expect(el).toBeVisible();
    await expectInViewport(page, el);
  }
  await expectNoHorizontalOverflow(page);

  // The composer works here too.
  await composer(page).fill('ketik dari ponsel');
  await expect(page.getByRole('button', { name: C.send, exact: true })).toBeEnabled();

  // Lead info opens as an overlay and closes again.
  await page.getByRole('button', { name: T.showLeadInfo }).tap();
  await expect(page.getByText('Info Prospek')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.getByRole('button', { name: T.hideLeadInfo }).first().tap();
  await expect(page.getByText('Info Prospek')).toBeHidden();

  // Back to the list.
  await back(page).tap();
  await expect(row(page, 'Budi Bot')).toBeVisible();
  await expect(composer(page)).toBeHidden();
  await expectNoHorizontalOverflow(page);
});

test('390x844: a deep link opens the chat pane directly', async ({ page }) => {
  await apiLogin(page, USERS.inbox.agent1);
  await page.goto('/en/inbox?c=inb-bot');
  await expect(header(page)).toHaveText('Budi Bot');
  await expect(back(page)).toBeVisible();
  await expect(row(page, 'Sari Antre')).toBeHidden();
  await expectNoHorizontalOverflow(page);
  await back(page).tap();
  await expect(row(page, 'Sari Antre')).toBeVisible();
});

// Regression guard (was a bug): message bubbles are `max-w-md` (448px) with `break-words`; a long unbroken word/URL keeps the
// flex item at its min-content width, so on a 390px phone the bubble is wider than the thread and is
// cut off at the left edge (src/app/[lang]/(dashboard)/inbox/page.tsx:913).
test('390x844: a long unbroken message wraps inside the viewport', async ({ page }) => {
  await apiLogin(page, USERS.inbox.agent1);
  await page.goto('/en/inbox?c=inb-bot');
  await expect(header(page)).toHaveText('Budi Bot');

  const long = 'x'.repeat(300) + ' https://contoh.test/' + 'panjang/'.repeat(30);
  await composer(page).fill(long);
  await composer(page).press('Enter');
  const bubble = page.locator('.chat-html-content', { hasText: 'xxxxxxxxxx' });
  await expect(bubble).toBeVisible();
  await expectInViewport(page, bubble);
  await expectNoHorizontalOverflow(page);
});
