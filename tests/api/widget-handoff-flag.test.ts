import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * Every widget handoff that moves the session to the human queue must also set
 * ChatSession.handoffRequested, which GET /api/widget/message(s) reports to the widget.
 */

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

const tenant = (over: any = {}, intents: any[] = []) => ({
  id: 't1',
  name: 'CEOSUITE',
  aiEnabled: false,
  aiSystemPrompt: '',
  visitorConfig: { enabled: false },
  handoffAgent: null,
  activeFlowId: 'f1',
  activeFlow: { id: 'f1', name: 'Claire', config: { language: 'English' }, intents },
  flows: [],
  ...over,
});

const send = (message: string) =>
  POST(
    new NextRequest('http://localhost/api/widget/message', {
      method: 'POST',
      body: JSON.stringify({ tenantId: 't1', message, contactId: 'c1', channel: 'mobile_app' }),
    })
  );

const queueWrites = () =>
  prismaMock.chatSession.update.mock.calls.map((c: any) => c[0]).filter((a: any) => a.data?.status === 'queue');

beforeEach(() => {
  Object.values(prismaMock).forEach((m) => Object.values(m).forEach((fn: any) => fn.mockReset()));
  prismaMock.chatSession.findUnique.mockResolvedValue(null);
  prismaMock.chatSession.create.mockResolvedValue({ id: 's1', contactId: 'c1', status: 'bot' });
  prismaMock.chatSession.update.mockResolvedValue({});
  prismaMock.chatSession.updateMany.mockResolvedValue({ count: 1 });
  prismaMock.message.create.mockImplementation(async ({ data }: any) => ({ id: 'm', ...data }));
  prismaMock.message.findMany.mockResolvedValue([]);
  prismaMock.message.findFirst.mockResolvedValue(null);
  prismaMock.knowledgeDocument.findMany.mockResolvedValue([]);
});

describe('widget handoff sets ChatSession.handoffRequested', () => {
  it('handoff keyword ("talk to a human agent")', async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(tenant());
    const json = await (await send('talk to a human agent')).json();
    expect(json.status).toBe('queue');
    const writes = queueWrites();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toEqual({ where: { id: 's1' }, data: { status: 'queue', handoffRequested: true } });
  });

  it('a reply carrying [HANDOFF_REQUESTED] (handoff intent)', async () => {
    const handoffIntent = {
      name: 'CS: Speak to Human Agent / Live Support',
      trainingPhrases: ['CS: Speak to Human Agent / Live Support'],
      response: '[HANDOFF_REQUESTED]\nOur team has been notified.',
      responseType: 'text',
      options: '',
    };
    prismaMock.tenant.findUnique.mockResolvedValue(tenant({ aiEnabled: true }, [handoffIntent]));
    const json = await (await send('CS: Speak to Human Agent / Live Support')).json();
    expect(json.status).toBe('queue');
    const writes = queueWrites();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toEqual({ where: { id: 's1' }, data: { status: 'queue', handoffRequested: true } });
  });

  it('no flag is written when handoff is disabled (fallback email)', async () => {
    prismaMock.tenant.findUnique.mockResolvedValue(tenant({ humanHandoffEnabled: false, fallbackEmail: 'cs@example.test' }));
    const json = await (await send('talk to a human agent')).json();
    expect(json.status).toBe('bot');
    expect(prismaMock.chatSession.update).not.toHaveBeenCalled();
  });

  it('GET reports the stored flag', async () => {
    prismaMock.chatSession.findUnique.mockResolvedValue({ id: 's1', tenantId: 't1', contactId: 'c1', status: 'queue', assignedAgentId: null, handoffRequested: true });
    const res = await GET(new NextRequest('http://localhost/api/widget/message?sessionId=s1&tenantId=t1'));
    expect((await res.json()).handoffRequested).toBe(true);
  });
});
