import { test, expect, type Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { TENANT, USERS, apiLogin, dictionary, sql } from './helpers';

// How the inbox shows each message format (src/lib/inbox-message-format.ts): a bot form filled
// with what the visitor submitted, the quick reply they picked, submissions as a field list,
// links and bold text. The last tests submit a builder form in the widget and check the agent
// sees the values. TENANT.build only (seed/40-build.sql, re-applied before every test).

const T = TENANT.build;
const I = dictionary('en').inbox;
const W = dictionary('en').chatWidget;
const S = 'fmt-session';

function resetBuildSeed() {
  const file = fs.readFileSync(path.join(__dirname, 'seed', '40-build.sql'), 'utf8');
  sql(file.split(/\r?\n/).filter((l) => !l.trim().startsWith('--')).join('\n'));
}

const QUICK = (pairs: Array<[string, string]>) =>
  `<div class="flex flex-wrap gap-2 mt-3">${pairs
    .map(
      ([label, value]) =>
        `<button class="px-3 py-1.5 text-xs font-medium text-brand bg-brand-bg border border-brand/30 rounded-full" onclick="window.postMessage({type: &#39;widget_quick_reply&#39;, text: &quot;${value}&quot;, label: &quot;${label}&quot;}, &#39;*&#39;)">${label}</button>`,
    )
    .join('')}</div>`;

// A form from the sales journey (userjourney/UserJourney-Agent.json): keys are the placeholders.
const JOURNEY_FORM =
  "Please provide your details.<div class='form-card'><label class='form-card_label'>Name</label><input type='text' placeholder='Name' class='form-card_input'/>" +
  "<label class='form-card_label'>Email</label><input type='email' placeholder='Email' class='form-card_input'/>" +
  "<div class='form-grid'><div><label class='form-card_label'>Team Size</label><input type='number' placeholder='Size' class='form-card_input'/></div>" +
  "<div><label class='form-card_label'>Move-in Date</label><input type='date' class='form-card_input'/></div></div>" +
  `<button type='button' class='submit-btn' onclick="window.postMessage({type:'widget_form_submit',url:'https://n8n.example.test/x',payload:{}}, '*');">Request Quotation</button></div>`;

// A form from the agent builder (responseHtml.ts buildFormHtml), without a webhook.
const BUILDER_FORM =
  "Please fill in the form below:<form class='form-card' onsubmit=\"event.preventDefault();\">" +
  "<label class='form-card_label'>Full name <span class=\"required\">*</span></label><input type='text' name='full_name' placeholder='Your full name' class='form-card_input' required/>" +
  "<label class='form-card_label'>Message</label><textarea name='message' placeholder='Tell us what you need' class='form-card_input'></textarea>" +
  "<button type='submit' class='submit-btn'>Submit</button></form>";

const dq = (s: string) => `$fmt$${s}$fmt$`;

function seedTranscript(messages: Array<[string, string]>) {
  sql(`INSERT INTO "crm_agent_ChatSession" (id, "tenantId", "contactId", channel, status, "handoffRequested", "createdAt", "updatedAt")
       VALUES ('${S}', '${T}', 'Format Tester', 'widget', 'bot', false, now(), now())`);
  const rows = messages
    .map(([sender, text], i) => `('${S}-${i}', '${S}', '${sender}', ${dq(text)}, now() - interval '${messages.length - i} seconds')`)
    .join(',\n');
  sql(`INSERT INTO "crm_agent_Message" (id, "sessionId", "senderType", content, "createdAt") VALUES ${rows}`);
}

const bubble = (page: Page, text: string | RegExp) =>
  page.locator('.chat-html-content, [data-testid="form-submission"]').filter({ hasText: text });

test.beforeEach(async ({ context }) => {
  resetBuildSeed();
  await context.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (route) => route.abort());
});

test('the inbox shows forms with the visitor values, the picked quick reply, submissions, links and bold', async ({ page }) => {
  seedTranscript([
    ['user', 'Halo'],
    ['bot', `Choose a centre.${QUICK([['Axiata Tower', 'Axiata Tower Private Office'], ['Q Sentral', 'Q Sentral Private Office']])}`],
    ['user', 'Axiata Tower'],
    ['bot', JOURNEY_FORM],
    ['user', '📝 [Form Submitted]\n- Name: Budi Santoso\n- Email: budi@contoh.test\n- Size: 5\n- date: 2026-12-20'],
    ['bot', BUILDER_FORM],
    ['user', '📝 [Inquiry / Issue Report to Company]\n• Category: Billing\n• Description: Invoice dobel\nbaris kedua'],
    ['bot', 'Explore here: https://www.ceosuite.com/locations/axiata/. **Private Office** mulai Rp 5 juta.'],
  ]);
  await apiLogin(page, USERS.build.partner);
  await page.goto(`/en/inbox?c=${S}`);
  await expect(page.getByRole('heading', { level: 3 }).first()).toHaveText('Format Tester');

  // Quick replies: the one the visitor picked is marked, the other is not.
  const choose = bubble(page, 'Choose a centre.');
  await expect(choose.locator('button[data-chosen]')).toHaveText('Axiata Tower');
  await expect(choose.locator('button[data-not-chosen]')).toHaveText('Q Sentral');

  // The sales-journey form carries what was submitted (matched by placeholder / type) and says so.
  const journey = bubble(page, 'Please provide your details.');
  await expect(journey.getByPlaceholder('Name')).toHaveValue('Budi Santoso');
  await expect(journey.getByPlaceholder('Email')).toHaveValue('budi@contoh.test');
  await expect(journey.getByPlaceholder('Size')).toHaveValue('5');
  await expect(journey.locator('input[type=date]')).toHaveValue('2026-12-20');
  await expect(journey.locator('.form-card_note')).toHaveText(I.formFilledByVisitor);
  for (const input of await journey.locator('input').all()) await expect(input).toBeDisabled();

  // The builder form has no submission after it: placeholders stay visible, marked not submitted.
  const builder = bubble(page, 'Please fill in the form below:');
  await expect(builder.getByPlaceholder('Your full name')).toHaveValue('');
  await expect(builder.getByPlaceholder('Your full name')).toBeVisible();
  await expect(builder.locator('.form-card_note')).toHaveText(I.formNotSubmitted);

  // Submissions and reports are field lists.
  const submitted = page.getByTestId('form-submission').filter({ hasText: I.formSubmitted });
  await expect(submitted.locator('dt')).toHaveText(['Name', 'Email', 'Size', 'date']);
  await expect(submitted.locator('dd')).toHaveText(['Budi Santoso', 'budi@contoh.test', '5', '2026-12-20']);
  const report = page.getByTestId('form-submission').filter({ hasText: 'Inquiry / Issue Report to Company' });
  await expect(report.locator('dd').nth(1)).toHaveText('Invoice dobel\nbaris kedua', { useInnerText: true });

  // Plain URLs become safe links (punctuation stays outside) and **bold** is bold.
  const text = bubble(page, 'Explore here:');
  const link = text.getByRole('link', { name: 'https://www.ceosuite.com/locations/axiata/' });
  await expect(link).toHaveAttribute('href', 'https://www.ceosuite.com/locations/axiata/');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', /noopener/);
  await expect(text.locator('strong')).toHaveText('Private Office');
});

test('a visitor value cannot inject markup into the filled form', async ({ page }) => {
  seedTranscript([
    ['bot', JOURNEY_FORM],
    ['user', '📝 [Form Submitted]\n- Name: "><img src=x onerror="window.__xss=1">\n- Email: <b>x</b>'],
  ]);
  await apiLogin(page, USERS.build.partner);
  await page.goto(`/en/inbox?c=${S}`);
  const journey = bubble(page, 'Please provide your details.');
  await expect(journey.getByPlaceholder('Name')).toHaveValue('"><img src=x onerror="window.__xss=1">');
  await expect(journey.getByPlaceholder('Email')).toHaveValue('<b>x</b>');
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as { __xss?: unknown }).__xss)).toBeUndefined();
  await expect(page.locator('.chat-html-content img')).toHaveCount(0);
});

// Builder forms used to post straight to their webhook from the widget (or do nothing without one),
// so the agent never saw what the visitor entered. They now go through /api/widget/form-proxy.
for (const webhook of ['', 'http://127.0.0.1:8210/__log']) {
  test(`a builder form submitted in the widget reaches the inbox (${webhook ? 'with' : 'without'} a webhook)`, async ({ page, browser }) => {
    const form = webhook
      ? BUILDER_FORM.replace('event.preventDefault();', `event.preventDefault(); fetch('${webhook}',{method:'POST'})`)
      : BUILDER_FORM;
    sql(`INSERT INTO "crm_agent_Intent" (id, "flowId", name, "trainingPhrases", "responseType", response, options, metadata, "createdAt", "updatedAt")
         VALUES ('d1e00000-0000-4000-8000-0000000000f1', 'd1f00000-0000-4000-8000-000000000001', 'Isi Form', ARRAY['isi form'], 'form',
                 ${dq(form)}, NULL, '{"fixedReply":true}', now(), now())`);

    await page.goto(`/widget-ui?tenantId=${T}&mode=iframe`);
    await expect(page.getByText('Halo! Silakan pilih menu di bawah.')).toBeVisible();
    const input = page.getByPlaceholder(W.writeMessage);
    await input.fill('isi form');
    const sent = page.waitForResponse((r) => r.url().includes('/api/widget/message') && r.request().method() === 'POST');
    await input.press('Enter');
    expect((await sent).status()).toBe(200);
    const card = page.locator('.widget-html-content form.form-card');
    await expect(card).toBeVisible();
    await card.getByPlaceholder('Your full name').fill('Sinta Wijaya');
    await card.getByPlaceholder('Tell us what you need').fill('Butuh ruang meeting 10 orang');
    const proxied = page.waitForResponse('**/api/widget/form-proxy');
    await card.getByRole('button', { name: 'Submit' }).click();
    const res = await proxied;
    expect(res.status()).toBe(200);
    expect(JSON.parse(res.request().postData() ?? '{}')).toMatchObject({
      url: webhook,
      payload: { full_name: 'Sinta Wijaya', message: 'Butuh ruang meeting 10 orang' },
    });

    const sessionId = sql(`SELECT id FROM "crm_agent_ChatSession" WHERE "tenantId"='${T}' ORDER BY "createdAt" DESC LIMIT 1`).trim();
    expect(sql(`SELECT content FROM "crm_agent_Message" WHERE "sessionId"='${sessionId}' AND "senderType"='user' ORDER BY "createdAt" DESC LIMIT 1`).trim()).toBe(
      '📝 [Form Submitted]\n- full_name: Sinta Wijaya\n- message: Butuh ruang meeting 10 orang',
    );

    // The agent sees the values in the form itself and in the submission.
    const agent = await browser.newPage();
    await apiLogin(agent, USERS.build.partner);
    await agent.goto(`/en/inbox?c=${sessionId}`);
    const filled = bubble(agent, 'Please fill in the form below:');
    await expect(filled.getByPlaceholder('Your full name')).toHaveValue('Sinta Wijaya');
    await expect(filled.getByPlaceholder('Tell us what you need')).toHaveValue('Butuh ruang meeting 10 orang');
    await expect(filled.locator('.form-card_note')).toHaveText(I.formFilledByVisitor);
    await expect(agent.getByTestId('form-submission').locator('dd')).toHaveText(['Sinta Wijaya', 'Butuh ruang meeting 10 orang']);
    await agent.close();
  });
}

test('form-proxy refuses a missing payload and a non-http url', async ({ request }) => {
  expect((await request.post('/api/widget/form-proxy', { data: { url: '' } })).status()).toBe(400);
  expect((await request.post('/api/widget/form-proxy', { data: { url: 'file:///etc/passwd', payload: { a: '1' } } })).status()).toBe(400);
});

test('form-proxy only forwards to a webhook domain the tenant uses in its forms', async ({ request }) => {
  const res = await request.post('/api/widget/form-proxy', {
    data: { url: 'http://169.254.169.254/latest/meta-data', payload: { a: '1' }, tenantId: T },
  });
  expect(res.status()).toBe(403);
});
