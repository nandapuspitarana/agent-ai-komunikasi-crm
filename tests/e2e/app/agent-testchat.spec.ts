import { test, expect, type Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { USERS, apiLogin, dictionary, sql } from './helpers';

// Chat preview of the agent builder (POST /api/agent/test-chat). The harness has no LLM (LOCAL_LLM_URL is a
// closed port) and the proxy stub answers 404 to /api/v1/chat, so free text can only fail; deterministic
// intents (Quick Reply / card / form) must still answer. Flow "Bot Builder Uji" of seed/40-build.sql.

const FLOW_BUILDER = 'd1f00000-0000-4000-8000-000000000002';
const W = dictionary('en').chatWidget;
const CONFIGURED_FALLBACK = 'Fallback builder: AI tidak tersedia';
const OFFLINE_NOTICE = 'Maaf, sistem AI kami sedang tidak tersedia';

function resetBuildSeed() {
  const file = fs.readFileSync(path.join(__dirname, 'seed', '40-build.sql'), 'utf8');
  sql(file.split(/\r?\n/).filter((l) => !l.trim().startsWith('--')).join('\n'));
}

/** Bot bubbles of the preview (getByText would also match the Settings textareas holding the same texts). */
const botSays = (page: Page, text: string | RegExp) => page.locator('.widget-html-content').filter({ hasText: text });

async function openPreview(page: Page) {
  await page.goto(`/en/agent/builder?id=${FLOW_BUILDER}`);
  await expect(page.locator('label', { hasText: /^Agent Name$/ }).locator('xpath=following-sibling::input[1]')).toHaveValue('Bot Builder Uji');
  await expect(page.getByText('Chat Preview')).toBeVisible();
  await expect(page.getByText('Selamat datang di builder')).toBeVisible();
}

/** Sends one preview message and waits for /api/agent/test-chat (it must answer, not hang). */
async function ask(page: Page, text: string) {
  const input = page.getByPlaceholder(W.writeMessage);
  await input.fill(text);
  const res = page.waitForResponse('**/api/agent/test-chat', { timeout: 30_000 });
  await input.press('Enter');
  const r = await res;
  // Typing indicator gone, input cleared and usable again
  await expect(page.locator('.animate-spin')).toHaveCount(0);
  await expect(input).toHaveValue('');
  await expect(input).toBeEditable();
  return r;
}

test.beforeEach(async ({ page }) => {
  resetBuildSeed();
  await apiLogin(page, USERS.build.partner);
});

test('free text with no AI available ends in an error answer instead of hanging', async ({ page }) => {
  await openPreview(page);
  const started = Date.now();
  const r = await ask(page, 'ceritakan sejarah perusahaan anda');
  expect(r.status()).toBe(200);
  expect(Date.now() - started).toBeLessThan(25_000);
  await expect(page.getByText('ceritakan sejarah perusahaan anda')).toBeVisible();
  await expect(botSays(page, new RegExp(`${CONFIGURED_FALLBACK}|${OFFLINE_NOTICE}`))).toBeVisible();
});

test('a Quick Reply intent answers deterministically with its buttons (no AI needed)', async ({ page }) => {
  await openPreview(page);
  const r = await ask(page, 'paket');
  expect(await r.json()).toMatchObject({ reply: 'Silakan pilih paket:', intent: 'Pilih Paket', type: 'options', options: 'Basic|Paket Basic, Premium' });
  await expect(botSays(page, 'Silakan pilih paket:')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Basic', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Premium', exact: true })).toBeVisible();

  // Clicking a button sends its value, which matches the same intent again
  const again = page.waitForResponse('**/api/agent/test-chat');
  await page.getByRole('button', { name: 'Basic', exact: true }).click();
  expect((await again).request().postDataJSON()).toMatchObject({ message: 'Paket Basic', matchedIntent: { name: 'Pilih Paket' } });
  await expect(botSays(page, 'Silakan pilih paket:')).toHaveCount(2);
});

test('with AI offline the preview answers free text with the agent fallback message', async ({ page }) => {
  // Regression guard (was a bug): chatWithAgent never throws (it returns an "offline_fallback" reply, src/lib/ai-agent.ts:133-143), and
  // test-chat returns that reply as-is, so the agent's configured defaultResponse in the catch block is never
  // used (src/app/api/agent/test-chat/route.ts:105-112 vs :124-131). /api/widget/message handles offline_fallback.
  await openPreview(page);
  await ask(page, 'ceritakan sejarah perusahaan anda');
  await expect(botSays(page, CONFIGURED_FALLBACK)).toBeVisible({ timeout: 5_000 });
});

test('with AI offline a matched text intent answers with its own response', async ({ page }) => {
  // Regression guard (was a bug): a matched text intent is sent to the LLM for rewording; when the AI is offline the preview shows the
  // generic offline notice instead of the intent response (src/app/api/agent/test-chat/route.ts:96-112).
  // The widget falls back to the intent response in the same case (src/app/api/widget/message/route.ts:862-867).
  await openPreview(page);
  await ask(page, 'halo');
  await expect(botSays(page, 'Halo juga! Ada yang bisa dibantu?')).toBeVisible({ timeout: 5_000 });
});
