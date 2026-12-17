import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const prismaMock = vi.hoisted(() => ({
  tenant: { findUnique: vi.fn() },
  chatSession: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  message: { create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
  knowledgeDocument: { findMany: vi.fn() },
  visitorProfile: { update: vi.fn() },
  user: { findUnique: vi.fn() },
}));
vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }));
vi.mock('@/lib/ai-agent', () => ({ chatWithAgent: vi.fn().mockResolvedValue({ reply: 'LLM reply' }) }));
vi.mock('@/lib/visitor-service', () => ({
  updateVisitorFromExtraction: vi.fn().mockResolvedValue(undefined),
  upsertVisitorProfile: vi.fn().mockResolvedValue(undefined),
  updateVisitorClassification: vi.fn().mockResolvedValue(undefined),
  shouldTriggerLeadForm: vi.fn().mockResolvedValue(false),
}));

import { POST, GET } from '@/app/api/widget/message/route';

const intent = (over: any = {}) => ({
  name: 'Rooms',
  trainingPhrases: ['rooms'],
  response: 'Pilih tipe ruang:',
  responseType: 'options',
  options: "Office|Private Office, Kids' room",
  ...over,
});

const tenant = (over: any = {}, intents: any[] = [intent()]) => ({
  id: 't1',
  name: 'CEOSUITE',
  aiEnabled: false,
  aiSystemPrompt: '',
  visitorConfig: { enabled: false },
  handoffAgent: null,
  activeFlowId: 'f1',
  activeFlow: { id: 'f1', name: 'Claire', config: {}, intents },
  flows: [],
  ...over,
});

const send = (message: string, channel?: string) =>
  POST(
    new NextRequest('http://localhost/api/widget/message', {
      method: 'POST',
      body: JSON.stringify({ tenantId: 't1', message, contactId: 'c1', ...(channel && { channel }) }),
    })
  );

beforeEach(() => {
  Object.values(prismaMock).forEach((m) => Object.values(m).forEach((fn: any) => fn.mockReset()));
  prismaMock.chatSession.findUnique.mockResolvedValue(null);
  prismaMock.chatSession.create.mockResolvedValue({ id: 's1', contactId: 'c1', status: 'bot' });
  prismaMock.chatSession.updateMany.mockResolvedValue({ count: 1 });
  prismaMock.message.create.mockImplementation(async ({ data }: any) => ({ id: 'm', ...data }));
  prismaMock.message.findMany.mockResolvedValue([]);
  prismaMock.message.findFirst.mockResolvedValue(null);
  prismaMock.knowledgeDocument.findMany.mockResolvedValue([]);
});

describe('POST /api/widget/message — quick reply options', () => {
  it('TEST-AI-F03a mobile_app: clean reply + structured options + responseType, nothing HTML in DB', async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(tenant());
    const json = await (await send('rooms', 'mobile_app')).json();

    expect(json.reply).toBe('Pilih tipe ruang:');
    expect(json.reply).not.toMatch(/<button|<div/);
    expect(json.responseType).toBe('options');
    expect(json.options).toEqual([
      { label: 'Office', value: 'Private Office' },
      { label: "Kids' room", value: "Kids' room" },
    ]);

    const saved = prismaMock.message.create.mock.calls.map((c: any) => c[0].data).find((d: any) => d.senderType === 'bot');
    expect(saved.content).toBe('Pilih tipe ruang:');
  });

  it('TEST-AI-R14 web widget keeps HTML buttons, escaped, and no separate options field (avoids double render)', async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(tenant());
    const json = await (await send('rooms')).json(); // default channel = widget

    expect(json.reply).toContain('<button');
    expect(json.reply).toContain('Kids&#39; room</button>');
    expect(json.reply).not.toContain("text: 'Kids' room'"); // the old, breakable form
    expect(json.options).toBeUndefined();
    expect(json.responseType).toBe('options'); // responseType is informational for widget
  });

  it('TEST-AI-F03b aiEnabled=true with option intent bypasses LLM and still returns options', async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(tenant({ aiEnabled: true }));
    const json = await (await send('rooms', 'mobile_app')).json();
    expect(json.reply).toBe('Pilih tipe ruang:');
    expect(json.options).toHaveLength(2);
  });

  it('no options intent -> responseType text and no options field', async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(tenant({}, [intent({ options: '', responseType: 'text' })]));
    const json = await (await send('rooms', 'mobile_app')).json();
    expect(json.responseType).toBe('text');
    expect(json.options).toBeUndefined();
  });

  it('form/card intents pass their responseType through', async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(
      tenant({}, [intent({ responseType: 'card', options: '', response: "<div class='card'>x</div>" })])
    );
    const json = await (await send('rooms', 'mobile_app')).json();
    expect(json.responseType).toBe('card');
  });

  it('TEST-AI-F04 handoff keyword short-circuits to queue in English when flow is English', async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(
      tenant({
        activeFlow: { id: 'f1', name: 'Claire', config: { language: 'English' }, intents: [] },
      })
    );
    const json = await (await send('talk to a human agent', 'mobile_app')).json();
    expect(json.status).toBe('queue');
    expect(json.handoffOccurred).toBe(true);
    expect(json.reply).toContain('Sure, I will connect you with our customer support team');
  });

  it('TEST-AI-F04-EMAIL when humanHandoffEnabled is false, redirects to fallback email without queueing', async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(
      tenant({
        humanHandoffEnabled: false,
        fallbackEmail: 'support@ceosuite.com',
        activeFlow: { id: 'f1', name: 'Claire', config: { language: 'English' }, intents: [] },
      })
    );
    const json = await (await send('talk to a human agent', 'mobile_app')).json();
    expect(json.status).toBe('bot');
    expect(json.handoffOccurred).toBe(false);
    expect(json.humanHandoffEnabled).toBe(false);
    expect(json.fallbackEmail).toBe('support@ceosuite.com');
    expect(json.reply).toContain('support@ceosuite.com');
    expect(json.reply.toLowerCase()).not.toContain('standby');
    expect(prismaMock.chatSession.update).not.toHaveBeenCalled();
  });

  it('TEST-AI-F04b structured flow command starting with CS: does not trigger handoff', async () => {
    const contactIntent = intent({
      name: 'CS: Contact Directory All Locations',
      trainingPhrases: ['CS: Contact Directory All Locations'],
      response: 'Regional Directory:',
      responseType: 'options',
      options: 'Jakarta|jkt, KL|kl',
    });
    prismaMock.tenant.findUnique.mockResolvedValue(tenant({}, [contactIntent]));
    const json = await (await send('CS: Contact Directory All Locations', 'mobile_app')).json();
    expect(json.status).toBe('bot');
    expect(json.handoffOccurred).toBe(false);
    expect(json.reply).toBe('Regional Directory:');
  });

  it('TEST-AI-F04c explicit handoff intent with hotlines bypasses LLM and returns custom response', async () => {
    const handoffIntent = intent({
      name: 'CS: Speak to Human Agent / Live Support',
      trainingPhrases: ['CS: Speak to Human Agent / Live Support'],
      response: '[HANDOFF_REQUESTED]\nOur team has been notified. Hotlines: +62 8111 508 481',
      responseType: 'text',
      options: '',
    });
    prismaMock.tenant.findUnique.mockResolvedValue(tenant({ aiEnabled: true }, [handoffIntent]));
    const json = await (await send('CS: Speak to Human Agent / Live Support', 'mobile_app')).json();
    expect(json.status).toBe('queue');
    expect(json.handoffOccurred).toBe(true);
    expect(json.reply).toContain('Our team has been notified. Hotlines: +62 8111 508 481');
    expect(json.reply).not.toContain('[HANDOFF_REQUESTED]');
  });
});

describe('POST /api/widget/message — fixed replies and fallback language', () => {
  const cityIntent = (metadata: any) =>
    intent({
      name: 'City Directory: Ho Chi Minh City',
      trainingPhrases: ['saigon'],
      response: 'Our centre in Ho Chi Minh City is below.',
      options: 'Vietcombank Tower|Centre: Vietcombank Tower',
      metadata,
    });

  it('TEST-AI-F05 typed phrase of a fixedReply intent skips the LLM even with AI on', async () => {
    const { chatWithAgent } = await import('@/lib/ai-agent');
    (chatWithAgent as any).mockClear();
    prismaMock.tenant.findUnique.mockResolvedValue(tenant({ aiEnabled: true }, [cityIntent({ fixedReply: true })]));
    const json = await (await send('saigon', 'mobile_app')).json();
    expect(chatWithAgent).not.toHaveBeenCalled();
    expect(json.reply).toBe('Our centre in Ho Chi Minh City is below.');
    expect(json.options).toEqual([{ label: 'Vietcombank Tower', value: 'Centre: Vietcombank Tower' }]);
  });

  it('TEST-AI-F05b typed phrase of an ordinary intent still goes to the LLM with AI on', async () => {
    const { chatWithAgent } = await import('@/lib/ai-agent');
    (chatWithAgent as any).mockClear();
    prismaMock.tenant.findUnique.mockResolvedValue(tenant({ aiEnabled: true }, [cityIntent({})]));
    await send('saigon', 'mobile_app');
    expect(chatWithAgent).toHaveBeenCalledTimes(1);
  });

  it('TEST-AI-F06 AI off, no match: the fallback follows the flow language (English)', async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(
      tenant({ activeFlow: { id: 'f1', name: 'Claire', config: { language: 'en' }, intents: [intent()] } })
    );
    const json = await (await send('what is the wifi password?', 'mobile_app')).json();
    expect(json.reply).toMatch(/^Sorry, I didn’t understand your message/);
    expect(json.reply).not.toMatch(/Maaf/);
  });

  it('TEST-AI-F06b AI off, no match: Indonesian flow keeps the Indonesian fallback', async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(
      tenant({ activeFlow: { id: 'f1', name: 'Claire', config: { language: 'id' }, intents: [intent()] } })
    );
    const json = await (await send('apa password wifi?', 'mobile_app')).json();
    expect(json.reply).toMatch(/^Maaf, saya belum mengerti pesan Anda/);
  });
});

describe('POST /api/widget/message — quick-reply label in the inbox', () => {
  const sendWithLabel = (message: string, displayText: unknown) =>
    POST(
      new NextRequest('http://localhost/api/widget/message', {
        method: 'POST',
        body: JSON.stringify({ tenantId: 't1', message, displayText, contactId: 'c1' }),
      })
    );
  const savedUser = () =>
    prismaMock.message.create.mock.calls.map((c: any) => c[0].data).find((d: any) => d.senderType === 'user');

  it('TEST-AI-R17 a button click stores the label the visitor saw, but still matches the intent by its value', async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(tenant({}, [intent({ name: 'City Directory: Jakarta', response: 'Jakarta centres' })]));
    const json = await (await sendWithLabel('City Directory: Jakarta', 'Jakarta')).json();

    expect(savedUser().content).toBe('Jakarta'); // the agent inbox shows what the visitor clicked
    expect(json.reply).toContain('Jakarta centres'); // the intent was still matched by its name
    // the duplicate check compares against what is stored
    expect(prismaMock.message.findFirst.mock.calls[0][0].where.content).toBe('Jakarta');
  });

  it('TEST-AI-R17b typed messages, and empty / non-string / oversized labels, store the message itself', async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(tenant());
    for (const label of [undefined, '   ', 42, 'x'.repeat(201)]) {
      prismaMock.message.create.mockClear();
      await sendWithLabel('rooms', label);
      expect(savedUser().content).toBe('rooms');
    }
  });
});

describe('POST /api/widget/message — suggested team category', () => {
  it('records a technical suggestion from the visitor text, never overwriting an agent-set category', async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(tenant());
    const res = await send('saya tidak bisa login', 'mobile_app');
    expect(res.status).toBe(200);
    expect(prismaMock.chatSession.updateMany).toHaveBeenCalledTimes(1);
    const arg = prismaMock.chatSession.updateMany.mock.calls[0][0];
    expect(arg.where).toEqual({
      id: 's1',
      category: null,
      OR: [{ suggestedCategory: null }, { suggestedCategory: { not: 'technical' } }],
    });
    expect(arg.data).toEqual({ suggestedCategory: 'technical' });
  });

  it('records a technical suggestion on the handoff-keyword path too (exactly once)', async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(tenant({ humanHandoffEnabled: true }, []));
    prismaMock.chatSession.update.mockResolvedValue({});
    const json = await (await send('error terus, mau bicara dengan agen', 'mobile_app')).json();
    expect(json.handoffOccurred).toBe(true);
    expect(prismaMock.chatSession.updateMany).toHaveBeenCalledTimes(1);
    const arg = prismaMock.chatSession.updateMany.mock.calls[0][0];
    expect(arg.where.id).toBe('s1');
    expect(arg.where.category).toBeNull();
    expect(arg.data).toEqual({ suggestedCategory: 'technical' });
  });

  it('records the suggestion when handoff is disabled (fallback path) too', async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(tenant({ humanHandoffEnabled: false }, []));
    const json = await (await send('error terus, mau bicara dengan agen', 'mobile_app')).json();
    expect(json.handoffOccurred).toBe(false);
    expect(prismaMock.chatSession.updateMany).toHaveBeenCalledTimes(1);
    expect(prismaMock.chatSession.updateMany.mock.calls[0][0].data).toEqual({ suggestedCategory: 'technical' });
  });

  it('does not write anything when the text gives no suggestion', async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(tenant());
    await send('rooms', 'mobile_app');
    expect(prismaMock.chatSession.updateMany).not.toHaveBeenCalled();
  });

  it('a failing suggestion write does not fail the widget reply', async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(tenant());
    prismaMock.chatSession.updateMany.mockRejectedValue(new Error('db down'));
    const res = await send('saya tidak bisa login', 'mobile_app');
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.reply).toMatch(/^Maaf, saya belum mengerti pesan Anda|^Sorry, I didn/);
  });
});

describe('GET /api/widget/message — polling and sync', () => {
  it('returns 400 when sessionId is missing', async () => {
    const res = await GET(new NextRequest('http://localhost/api/widget/message'));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain('sessionId');
  });

  it('returns 404 when session does not exist', async () => {
    prismaMock.chatSession.findUnique.mockResolvedValue(null);
    const res = await GET(new NextRequest('http://localhost/api/widget/message?sessionId=non-existent'));
    expect(res.status).toBe(404);
  });

  it('returns session status, assigned agent name, and messages for valid session', async () => {
    prismaMock.chatSession.findUnique.mockResolvedValue({
      id: 's1',
      status: 'agent',
      handoffRequested: false,
      assignedAgentId: 'agent-123',
    });
    prismaMock.user.findUnique.mockResolvedValue({ name: 'Nanda Support' });
    prismaMock.message.findMany.mockResolvedValue([
      {
        id: 'm1',
        sessionId: 's1',
        senderType: 'user',
        content: 'Halo saya butuh bantuan',
        createdAt: new Date('2026-10-06T07:50:00Z'),
      },
      {
        id: 'm2',
        sessionId: 's1',
        senderType: 'agent',
        content: 'Halo, saya Nanda siap membantu.',
        createdAt: new Date('2026-10-06T07:51:00Z'),
      },
    ]);

    const res = await GET(new NextRequest('http://localhost/api/widget/message?sessionId=s1'));
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.success).toBe(true);
    expect(json.status).toBe('agent');
    expect(json.assignedAgentName).toBe('Nanda Support');
    expect(json.messages).toHaveLength(2);
    expect(json.messages[1].senderType).toBe('agent');
    expect(json.messages[1].senderName).toBe('Nanda Support');
    expect(json.messages[1].content).toBe('Halo, saya Nanda siap membantu.');
  });

  it('TEST-AI-DEDUP prevents duplicate processing when identical user message arrives within 2 seconds', async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(tenant());
    prismaMock.message.findFirst
      .mockResolvedValueOnce({
        id: 'user_prev',
        sessionId: 's1',
        senderType: 'user',
        content: 'rooms',
        createdAt: new Date(),
      })
      .mockResolvedValueOnce({
        id: 'bot_prev',
        sessionId: 's1',
        senderType: 'bot',
        content: 'Pilih tipe ruang:',
        createdAt: new Date(),
      });

    const json = await (await send('rooms', 'mobile_app')).json();
    expect(json.messageId).toBe('bot_prev');
    expect(json.reply).toBe('Pilih tipe ruang:');
    // Ensure message.create was not called again for the duplicate
    expect(prismaMock.message.create).not.toHaveBeenCalled();
  });
});

