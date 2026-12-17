import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { USERS, apiLogin, dictionary, sql } from './helpers';

// Hostile message content in the inbox is sanitized (src/lib/sanitize-message-html.ts).
// Seed (seed/20-inbox.sql), session inb-xss "Gita XSS": a user message with img/onerror, script,
// javascript: link and svg/onload, a bot message with onclick + a fixed full-screen style, and a
// lead whose name is markup. Every payload would set window.__xss.

const T = dictionary('en').inbox;
const C = dictionary('en').common;

function reseed() {
  execFileSync('docker', ['exec', '-i', 'billing-e2e-pg', 'psql', '-U', 'postgres', '-d', 'crm_app_e2e', '-v', 'ON_ERROR_STOP=1', '-q'], {
    input: fs.readFileSync(path.join(__dirname, 'seed', '20-inbox.sql')),
    stdio: ['pipe', 'ignore', 'inherit'],
  });
}

const dialogs: string[] = [];

async function openXss(page: Page) {
  dialogs.length = 0;
  page.on('dialog', (d) => {
    dialogs.push(`${d.type()}: ${d.message()}`);
    void d.dismiss();
  });
  await apiLogin(page, USERS.inbox.agent1);
  await page.goto('/en/inbox?c=inb-xss');
  await expect(page.getByRole('heading', { level: 3 }).first()).toHaveText('Gita XSS');
}

async function expectNoExecution(page: Page) {
  // Give an <img onerror> / <svg onload> time to fire if it survived.
  await page.waitForTimeout(1_000);
  expect(await page.evaluate(() => (window as unknown as { __xss?: unknown }).__xss)).toBeUndefined();
  expect(dialogs).toEqual([]);
  const found = await page.evaluate(() => {
    const scope = Array.from(document.querySelectorAll('.chat-html-content'));
    const inMessages = (sel: string) => scope.reduce((n, el) => n + el.querySelectorAll(sel).length, 0);
    const handlerAttrs = Array.from(document.querySelectorAll('*')).filter((el) =>
      Array.from(el.attributes).some((a) => /^on/i.test(a.name) && /__xss/.test(a.value))
    ).length;
    return {
      handlerAttrs,
      scripts: Array.from(document.scripts).filter((s) => /__xss/.test(s.textContent || '')).length,
      jsLinks: document.querySelectorAll('a[href^="javascript" i]').length,
      imgs: inMessages('img'),
      svgs: inMessages('svg'),
      styled: inMessages('[style]'),
      anyOnAttr: scope.reduce((n, el) => n + Array.from(el.querySelectorAll('*')).filter((c) => Array.from(c.attributes).some((a) => /^on/i.test(a.name))).length, 0),
    };
  });
  expect(found).toEqual({ handlerAttrs: 0, scripts: 0, jsLinks: 0, imgs: 0, svgs: 0, styled: 0, anyOnAttr: 0 });
}

test.beforeEach(() => reseed());

test('seeded XSS payloads render sanitized: harmless markup kept, nothing executes, no dialog', async ({ page }) => {
  await openXss(page);
  const userMsg = page.locator('.chat-html-content', { hasText: 'tebal-aman' });
  await expect(userMsg).toBeVisible();
  await expect(userMsg.locator('b')).toHaveText('tebal-aman');
  // The javascript: link keeps its text but loses its href.
  await expect(userMsg.locator('a')).toHaveText('klik');
  await expect(userMsg.locator('a')).not.toHaveAttribute('href', /.*/);
  const botMsg = page.locator('.chat-html-content', { hasText: 'miring-aman' });
  await expect(botMsg.locator('i')).toHaveText('miring-aman');

  // The lead name is markup in the DB and must show as plain text.
  await expect(page.getByText('<img src=x onerror="window.__xss=6">Gita')).toBeVisible();

  // The list preview is text only.
  await expect(page.getByRole('button', { name: /^Gita XSS\b/ })).toContainText('Balasan bot miring-aman');
  await expectNoExecution(page);
});

test('an agent reply carrying markup is sanitized when shown and after reload', async ({ page }) => {
  await openXss(page);
  const payload = 'balasan <img src=x onerror="window.__xss=7"><u>garis-aman</u><script>window.__xss=8</script>';
  await page.getByPlaceholder(T.typeMessage).fill(payload);
  await page.getByRole('button', { name: C.send, exact: true }).click();
  await expect
    .poll(() => sql(`SELECT content FROM "crm_agent_Message" WHERE "sessionId"='inb-xss' AND "senderType"='agent'`))
    .toBe(payload); // stored as sent; sanitizing happens on render
  await expect(page.locator('.chat-html-content u', { hasText: 'garis-aman' })).toBeVisible();
  await expectNoExecution(page);

  await page.reload();
  await expect(page.locator('.chat-html-content u', { hasText: 'garis-aman' })).toBeVisible();
  await expectNoExecution(page);
});
