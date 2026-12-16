import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { TENANT, USERS, apiLogin, dictionary, sql, sqlInt } from './helpers';

// Agent inbox: list + selection, claim + reply, drafts, close, reassign, AGENT vs BUSINESS_PARTNER.
// Data: seed/20-inbox.sql (TENANT.inbox only), re-applied before every test.
// No realtime in this harness: changes made elsewhere are checked through the DB and a reload.

const T = dictionary('en').inbox;
const C = dictionary('en').common;
const ACTIVE_CONTACTS = ['Gita XSS', 'Dewi Saran', 'Fajar Support', 'Eko Teknis', 'Andi Agen', 'Hadi Tutup', 'Sari Antre', 'Budi Bot'];

function reseed() {
  execFileSync('docker', ['exec', '-i', 'billing-e2e-pg', 'psql', '-U', 'postgres', '-d', 'crm_app_e2e', '-v', 'ON_ERROR_STOP=1', '-q'], {
    input: fs.readFileSync(path.join(__dirname, 'seed', '20-inbox.sql')),
    stdio: ['pipe', 'ignore', 'inherit'],
  });
}

const row = (page: Page, contact: string) => page.getByRole('button', { name: new RegExp(`^${contact}\\b`) });
const header = (page: Page) => page.getByRole('heading', { level: 3 }).first();
const msg = (page: Page, text: string) => page.locator('.chat-html-content', { hasText: text });
const composer = (page: Page) => page.getByPlaceholder(T.typeMessage);

async function openInbox(page: Page, email: string, query = '') {
  await apiLogin(page, email);
  await page.goto(`/en/inbox${query}`);
  await expect(page.getByText(new RegExp(`^\\d+ ${T.activeConversations}$`))).toBeVisible();
}

const sessionRow = (id: string) => sql(`SELECT status, coalesce("assignedAgentId",''), ("closedAt" IS NOT NULL) FROM "crm_agent_ChatSession" WHERE id='${id}'`);

test.beforeEach(() => reseed());

test.describe('list and selection', () => {
  test('lists only this tenant’s active sessions; selecting a chat loads it into the URL and reload restores it', async ({ page }) => {
    // A session of another tenant, present only during this test.
    const foreign = 'inb-foreign-tmp';
    sql(`DELETE FROM "crm_agent_Message" WHERE "sessionId"='${foreign}'; DELETE FROM "crm_agent_ChatSession" WHERE id='${foreign}';
         INSERT INTO "crm_agent_ChatSession" (id,"tenantId","contactId",channel,status,"createdAt","updatedAt")
           VALUES ('${foreign}','${TENANT.auth}','Asing Tenant Lain','widget','queue',now() AT TIME ZONE 'utc',now() AT TIME ZONE 'utc');
         INSERT INTO "crm_agent_Message" (id,"sessionId","senderType",content,"createdAt")
           VALUES ('${foreign}-m','${foreign}','user','pesan rahasia tenant lain',now() AT TIME ZONE 'utc');`);
    try {
      await openInbox(page, USERS.inbox.agent1);
      await expect(page.getByText(`8 ${T.activeConversations}`)).toBeVisible();
      for (const contact of ACTIVE_CONTACTS) await expect(row(page, contact)).toBeVisible();
      await expect(row(page, 'Citra Selesai')).toHaveCount(0); // closed sessions are not listed
      await expect(row(page, 'Asing Tenant Lain')).toHaveCount(0);
      await expect(page.getByText('pesan rahasia tenant lain')).toHaveCount(0);

      const api = (await (await page.request.get('/api/chat/sessions')).json()) as { id: string }[];
      expect(api.map((s) => s.id)).toEqual(['inb-xss', 'inb-suggest', 'inb-support', 'inb-tech', 'inb-agent1', 'inb-close', 'inb-queue', 'inb-bot']);

      // No ?c=: the newest conversation opens.
      await expect(header(page)).toHaveText('Gita XSS');

      await row(page, 'Budi Bot').click();
      await expect(header(page)).toHaveText('Budi Bot');
      await expect(row(page, 'Budi Bot')).toHaveAttribute('aria-current', 'true');
      await expect(msg(page, 'Halo, jam buka kantor kapan?')).toBeVisible();
      await expect(msg(page, 'Kami buka Senin sampai Jumat pukul 08.00-17.00.')).toBeVisible();
      await expect(page).toHaveURL(/[?&]c=inb-bot\b/);

      await page.reload();
      await expect(header(page)).toHaveText('Budi Bot');
      await expect(row(page, 'Budi Bot')).toHaveAttribute('aria-current', 'true');
      await expect(msg(page, 'Halo, jam buka kantor kapan?')).toBeVisible();

      // A deep link to a session the user cannot see falls back to the newest one.
      await page.goto(`/en/inbox?c=${foreign}`);
      await expect(header(page)).toHaveText('Gita XSS');
    } finally {
      sql(`DELETE FROM "crm_agent_Message" WHERE "sessionId"='${foreign}'; DELETE FROM "crm_agent_ChatSession" WHERE id='${foreign}';`);
    }
  });

  test('status badges and header state match the session status', async ({ page }) => {
    await openInbox(page, USERS.inbox.agent1, '?c=inb-queue');
    await expect(row(page, 'Sari Antre')).toContainText('Handoff');
    await expect(row(page, 'Budi Bot')).toContainText('AI Bot');
    await expect(row(page, 'Andi Agen')).toContainText('Handled');
    await expect(header(page)).toHaveText('Sari Antre');
    await expect(page.getByText(T.waitingForAgent)).toBeVisible();
    await expect(page.getByRole('button', { name: T.takeConversation })).toBeVisible();

    await row(page, 'Budi Bot').click();
    await expect(page.getByRole('button', { name: T.aiIntervention })).toBeVisible();
    await expect(page.getByRole('button', { name: T.closeConversation })).toHaveCount(0);

    await row(page, 'Andi Agen').click();
    await expect(page.getByText(`${T.handledBy} Inbox Agent Satu`)).toBeVisible();
    await expect(page.getByRole('button', { name: T.closeConversation })).toBeVisible();
  });

  // Regression guard (was a bug): GET /api/chat/sessions maps every senderType other than 'user' to 'agent', so after a load
  // bot replies lose their "AI BOT" label and system notices render as agent bubbles
  // (src/app/api/chat/sessions/route.ts:68).
  test('bot replies and system notices keep their own look after a load', async ({ page }) => {
    await openInbox(page, USERS.inbox.agent1, '?c=inb-bot');
    const botBubble = page.locator('div.rounded-2xl', { hasText: 'Kami buka Senin sampai Jumat' });
    await expect(botBubble).toBeVisible();
    await expect(botBubble.getByText('🤖 AI BOT')).toBeVisible({ timeout: 3_000 });
  });
});

test.describe('claim and reply', () => {
  test('agent1 takes a waiting session and replies (Enter sends, Shift+Enter new line); stored and shown after reload', async ({ page }) => {
    await openInbox(page, USERS.inbox.agent1, '?c=inb-queue');
    await page.getByRole('button', { name: T.takeConversation }).click();
    await expect(page.getByText(`${T.handledBy} Inbox Agent Satu`)).toBeVisible();
    await expect(page.getByRole('button', { name: T.takeConversation })).toHaveCount(0);
    await expect.poll(() => sessionRow('inb-queue')).toBe('agent|u-inb-ag1|f');
    expect(sqlInt(`SELECT count(*) FROM "crm_agent_Message" WHERE "sessionId"='inb-queue' AND "senderType"='system' AND content LIKE 'Agen Inbox Agent Satu%'`)).toBe(1);

    // Empty / whitespace-only: the send button stays disabled and Enter does nothing.
    const box = composer(page);
    const send = page.getByRole('button', { name: C.send, exact: true });
    await expect(send).toBeDisabled();
    await box.fill('   ');
    await expect(send).toBeDisabled();
    await box.press('Enter');
    await expect(box).toHaveValue('   ');

    await box.fill('Baris satu');
    await box.press('Shift+Enter');
    await box.pressSequentially('Baris dua');
    await expect(box).toHaveValue('Baris satu\nBaris dua');
    expect(sqlInt(`SELECT count(*) FROM "crm_agent_Message" WHERE "sessionId"='inb-queue' AND "senderType"='agent'`)).toBe(0);
    await box.press('Enter');
    await expect(box).toHaveValue('');
    await expect
      .poll(() => sql(`SELECT content FROM "crm_agent_Message" WHERE "sessionId"='inb-queue' AND "senderType"='agent'`))
      .toBe('Baris satu\nBaris dua');
    const bubble = page.locator('.chat-html-content', { hasText: 'Baris satu' });
    await expect(bubble).toHaveText('Baris satu\nBaris dua');

    await page.reload();
    await expect(header(page)).toHaveText('Sari Antre');
    await expect(page.locator('.chat-html-content', { hasText: 'Baris satu' })).toHaveText('Baris satu\nBaris dua');
    await expect(page.getByText(`${T.handledBy} Inbox Agent Satu`)).toBeVisible();
  });

  test('replying to a bot session takes it over automatically', async ({ page }) => {
    await openInbox(page, USERS.inbox.agent1, '?c=inb-bot');
    await composer(page).fill('Saya agen, ada yang bisa dibantu?');
    await page.getByRole('button', { name: C.send, exact: true }).click();
    await expect.poll(() => sessionRow('inb-bot')).toBe('agent|u-inb-ag1|f');
    expect(sql(`SELECT "senderType" FROM "crm_agent_Message" WHERE "sessionId"='inb-bot' ORDER BY "createdAt" DESC, "senderType" LIMIT 2`).split('\n').sort()).toEqual(['agent', 'system']);
    await expect(row(page, 'Budi Bot')).toContainText('Handled');
    await expect(page.getByRole('button', { name: T.aiIntervention })).toHaveCount(0);
  });

  // Regression guard (was a bug): POST /api/chat/messages only checks `!content`, so a whitespace-only message is stored
  // (src/app/api/chat/messages/route.ts:18). The composer blocks it; the API should too.
  test('the messages API rejects a whitespace-only message', async ({ page }) => {
    await apiLogin(page, USERS.inbox.agent1);
    const res = await page.request.post('/api/chat/messages', { data: { sessionId: 'inb-agent1', content: '   ' } });
    expect(res.status()).toBe(400);
  });

  test('per-chat drafts survive switching chats', async ({ page }) => {
    await openInbox(page, USERS.inbox.agent1, '?c=inb-bot');
    await composer(page).fill('draf untuk Budi');
    await row(page, 'Dewi Saran').click();
    await expect(header(page)).toHaveText('Dewi Saran');
    await expect(composer(page)).toHaveValue('');
    await composer(page).fill('draf untuk Dewi');
    await row(page, 'Andi Agen').click();
    await expect(composer(page)).toHaveValue('');
    await row(page, 'Budi Bot').click();
    await expect(composer(page)).toHaveValue('draf untuk Budi');
    await row(page, 'Dewi Saran').click();
    await expect(composer(page)).toHaveValue('draf untuk Dewi');
    // Drafts are never sent by switching.
    expect(sqlInt(`SELECT count(*) FROM "crm_agent_Message" WHERE content LIKE 'draf untuk%'`)).toBe(0);
  });
});

test.describe('close and reassign', () => {
  test('agent closes their session after confirming; it is closed in the DB and leaves the list', async ({ page }) => {
    await openInbox(page, USERS.inbox.agent1, '?c=inb-close');
    const close = page.getByRole('button', { name: T.closeConversation });

    // Cancelling the confirm leaves the session open.
    page.once('dialog', (d) => d.dismiss());
    await close.click();
    await expect(close).toBeVisible();
    expect(sessionRow('inb-close')).toBe('agent|u-inb-ag1|f');

    page.once('dialog', (d) => {
      expect(d.type()).toBe('confirm');
      d.accept();
    });
    await close.click();
    await expect(page.getByText(T.conversationClosedInfo)).toBeVisible();
    await expect(composer(page)).toHaveCount(0);
    await expect(row(page, 'Hadi Tutup')).toContainText('Done');
    await expect.poll(() => sessionRow('inb-close')).toBe('closed|u-inb-ag1|t');
    expect(sqlInt(`SELECT count(*) FROM "crm_agent_Message" WHERE "sessionId"='inb-close' AND "senderType"='system'`)).toBe(1);

    await page.reload();
    await expect(page.getByText(`7 ${T.activeConversations}`)).toBeVisible();
    await expect(row(page, 'Hadi Tutup')).toHaveCount(0);
  });

  test('partner transfers agent1’s session to agent2; agent2 can reply, agent1 can only monitor', async ({ page }) => {
    await openInbox(page, USERS.inbox.partner, '?c=inb-agent1');
    const transfer = page.locator('select').filter({ has: page.locator('option', { hasText: T.transferTo }) });
    await expect(transfer).toHaveValue('u-inb-ag1');
    // Only users of this tenant are offered.
    await expect(transfer.locator('option:not([disabled])')).toHaveCount(3);
    expect((await transfer.locator('option:not([disabled])').allInnerTexts()).sort()).toEqual(['Inbox Agent Dua', 'Inbox Agent Satu', 'Inbox Partner']);
    await transfer.selectOption({ label: 'Inbox Agent Dua' });
    await expect(page.getByText('Conversation transferred to Inbox Agent Dua.')).toBeVisible();
    await expect(page.getByText(`${T.handledBy} Inbox Agent Dua`)).toBeVisible();
    await expect.poll(() => sessionRow('inb-agent1')).toBe('agent|u-inb-ag2|f');

    await page.context().clearCookies();
    await openInbox(page, USERS.inbox.agent2, '?c=inb-agent1');
    await expect(header(page)).toHaveText('Andi Agen');
    await expect(page.getByText(`${T.handledBy} Inbox Agent Dua`)).toBeVisible();
    await expect(page.getByText(T.monitorOnly)).toHaveCount(0);
    await composer(page).fill('Halo, saya Agen Dua yang melanjutkan.');
    await composer(page).press('Enter');
    await expect
      .poll(() => sqlInt(`SELECT count(*) FROM "crm_agent_Message" WHERE "sessionId"='inb-agent1' AND "senderType"='agent' AND content LIKE 'Halo, saya Agen Dua%'`))
      .toBe(1);

    await page.context().clearCookies();
    await openInbox(page, USERS.inbox.agent1, '?c=inb-agent1');
    await expect(page.getByText(T.handledByAnother)).toBeVisible();
    await expect(page.getByText(T.monitorOnly)).toBeVisible();
    await expect(composer(page)).toHaveCount(0);
    const res = await page.request.post('/api/chat/messages', { data: { sessionId: 'inb-agent1', content: 'menyelak' } });
    expect(res.status()).toBe(403);
  });
});

test.describe('AGENT vs BUSINESS_PARTNER', () => {
  test('an AGENT gets no transfer control and the reassign API refuses them', async ({ page }) => {
    await openInbox(page, USERS.inbox.agent1, '?c=inb-agent1');
    await expect(page.getByText(`${T.handledBy} Inbox Agent Satu`)).toBeVisible();
    await expect(page.locator('select').filter({ has: page.locator('option', { hasText: T.transferTo }) })).toHaveCount(0);
    const res = await page.request.post('/api/chat/sessions/inb-agent1/reassign', { data: { assignedAgentId: 'u-inb-ag2' } });
    expect(res.status()).toBe(403);
    expect(sessionRow('inb-agent1')).toBe('agent|u-inb-ag1|f');
  });

  test('a BUSINESS_PARTNER cannot transfer to a user of another tenant', async ({ page }) => {
    await apiLogin(page, USERS.inbox.partner);
    const res = await page.request.post('/api/chat/sessions/inb-agent1/reassign', { data: { assignedAgentId: 'u-ops-ag' } });
    expect(res.status()).toBe(400);
    expect(sessionRow('inb-agent1')).toBe('agent|u-inb-ag1|f');
  });

  // Regression guard (was a bug): the claim API reassigns any session of the tenant to the caller, even one another agent
  // already handles, so an AGENT can bypass the partner-only transfer
  // (src/app/api/chat/sessions/[sessionId]/claim/route.ts:32).
  test('an AGENT cannot take over a session another agent handles through the claim API', async ({ page }) => {
    await apiLogin(page, USERS.inbox.agent2);
    const res = await page.request.post('/api/chat/sessions/inb-agent1/claim');
    try {
      expect(sessionRow('inb-agent1')).toBe('agent|u-inb-ag1|f');
      expect([403, 409]).toContain(res.status());
    } finally {
      reseed();
    }
  });

  // Regression guard (was a bug): a session another agent handles is "monitor only" for the viewer, yet the header still
  // offers Close Conversation (src/app/[lang]/(dashboard)/inbox/page.tsx:850) and the close API
  // accepts it from any user of the tenant (src/app/api/chat/sessions/[sessionId]/close/route.ts:26).
  test('a monitor-only agent is not offered Close for another agent’s session', async ({ page }) => {
    await openInbox(page, USERS.inbox.agent1, '?c=inb-support');
    await expect(page.getByText(T.monitorOnly)).toBeVisible();
    await expect(page.getByRole('button', { name: T.closeConversation })).toHaveCount(0, { timeout: 3_000 });
  });
});
