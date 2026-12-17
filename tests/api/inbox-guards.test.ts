import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const prismaMock = vi.hoisted(() => ({
  chatSession: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  message: { create: vi.fn() },
  user: { findUnique: vi.fn(), findMany: vi.fn() },
}));
const authMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }));
vi.mock('@/auth', () => ({ auth: authMock }));
vi.mock('@/modules/chat-engine/router', () => ({ messageRouter: {} }));

import { toInboxSender } from '@/lib/inbox-sender';
import * as sessionsRoute from '@/app/api/chat/sessions/route';
import * as messagesRoute from '@/app/api/chat/messages/route';
import * as claimRoute from '@/app/api/chat/sessions/[sessionId]/claim/route';
import * as closeRoute from '@/app/api/chat/sessions/[sessionId]/close/route';

const as = (id: string, role: string) => ({ user: { id, role, tenantId: 't1', name: id } });
const params = { params: Promise.resolve({ sessionId: 's1' }) };
const post = (url: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
const chat = (over: Record<string, unknown> = {}) => ({
  id: 's1', tenantId: 't1', status: 'agent', assignedAgentId: 'ag1', ...over,
});

beforeEach(() => {
  Object.values(prismaMock).forEach((m) =>
    Object.values(m).forEach((fn) => (fn as ReturnType<typeof vi.fn>).mockReset())
  );
  authMock.mockReset();
  prismaMock.user.findUnique.mockResolvedValue({ name: 'Agent', avatarUrl: null });
  prismaMock.message.create.mockResolvedValue({ id: 'm1' });
});

describe('toInboxSender', () => {
  it.each([
    ['user', 'user'],
    ['agent', 'agent'],
    ['bot', 'bot'],
    ['flow', 'bot'],
    ['system', 'system'],
    ['something-else', 'agent'],
  ])('%s -> %s', (input, expected) => {
    expect(toInboxSender(input)).toBe(expected);
  });
});

describe('GET /api/chat/sessions', () => {
  it('keeps bot, flow and system messages apart from agent messages', async () => {
    authMock.mockResolvedValue(as('ag1', 'AGENT'));
    prismaMock.chatSession.findMany.mockResolvedValue([
      {
        ...chat({ status: 'bot', assignedAgentId: null }),
        contactId: 'c1', channel: 'widget', category: null, suggestedCategory: null, categorySetById: null,
        createdAt: new Date(),
        messages: ['user', 'bot', 'flow', 'system', 'agent'].map((senderType, i) => ({
          id: `m${i}`, senderType, content: senderType, createdAt: new Date(),
        })),
      },
    ]);
    prismaMock.user.findMany.mockResolvedValue([]);
    const [item] = await (await sessionsRoute.GET(new NextRequest('http://localhost/api/chat/sessions'))).json();
    expect(item.messages.map((m: { sender: string }) => m.sender)).toEqual(['user', 'bot', 'bot', 'system', 'agent']);
  });
});

describe('POST /api/chat/messages', () => {
  it.each([['   '], ['\n\t'], [42]])('rejects content %p with 400 and stores nothing', async (content) => {
    authMock.mockResolvedValue(as('ag1', 'AGENT'));
    const res = await messagesRoute.POST(post('/api/chat/messages', { sessionId: 's1', content }));
    expect(res.status).toBe(400);
    expect(prismaMock.message.create).not.toHaveBeenCalled();
  });

  it('stores a message with surrounding whitespace as typed', async () => {
    authMock.mockResolvedValue(as('ag1', 'AGENT'));
    prismaMock.chatSession.findUnique.mockResolvedValue(chat());
    const res = await messagesRoute.POST(post('/api/chat/messages', { sessionId: 's1', content: 'Baris satu\nBaris dua' }));
    expect(res.status).toBe(200);
    expect(prismaMock.message.create.mock.calls[0][0].data.content).toBe('Baris satu\nBaris dua');
  });
});

describe('POST /api/chat/sessions/:id/claim', () => {
  it('refuses an AGENT taking over a session another agent handles', async () => {
    authMock.mockResolvedValue(as('ag2', 'AGENT'));
    prismaMock.chatSession.findUnique.mockResolvedValue(chat());
    prismaMock.chatSession.updateMany.mockResolvedValue({ count: 0 });
    const res = await claimRoute.POST(post('/api/chat/sessions/s1/claim'), params);
    expect(res.status).toBe(409);
    expect(prismaMock.message.create).not.toHaveBeenCalled();
  });

  it('claims a waiting session only while it is still free (atomic condition)', async () => {
    authMock.mockResolvedValue(as('ag2', 'AGENT'));
    prismaMock.chatSession.findUnique.mockResolvedValue(chat({ status: 'queue', assignedAgentId: null }));
    prismaMock.chatSession.updateMany.mockResolvedValue({ count: 1 });
    const res = await claimRoute.POST(post('/api/chat/sessions/s1/claim'), params);
    expect(res.status).toBe(200);
    const { where, data } = prismaMock.chatSession.updateMany.mock.calls[0][0];
    expect(data).toEqual({ status: 'agent', assignedAgentId: 'ag2' });
    expect(where).toMatchObject({ id: 's1', tenantId: 't1' });
    expect(where.OR).toEqual(
      expect.arrayContaining([{ assignedAgentId: null }, { assignedAgentId: 'ag2' }])
    );
    expect(prismaMock.message.create).toHaveBeenCalledTimes(1);
  });

  it('lets a BUSINESS_PARTNER take over another agent’s session', async () => {
    authMock.mockResolvedValue(as('bp1', 'BUSINESS_PARTNER'));
    prismaMock.chatSession.findUnique.mockResolvedValue(chat());
    prismaMock.chatSession.updateMany.mockResolvedValue({ count: 1 });
    const res = await claimRoute.POST(post('/api/chat/sessions/s1/claim'), params);
    expect(res.status).toBe(200);
    expect(prismaMock.chatSession.updateMany.mock.calls[0][0].where).toEqual({ id: 's1', tenantId: 't1' });
  });

  it('does not add a second "joined" notice when the agent already handles it', async () => {
    authMock.mockResolvedValue(as('ag1', 'AGENT'));
    prismaMock.chatSession.findUnique.mockResolvedValue(chat());
    const res = await claimRoute.POST(post('/api/chat/sessions/s1/claim'), params);
    expect(res.status).toBe(200);
    expect(prismaMock.chatSession.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.message.create).not.toHaveBeenCalled();
  });
});

describe('POST /api/chat/sessions/:id/close', () => {
  it('refuses an AGENT closing another agent’s session', async () => {
    authMock.mockResolvedValue(as('ag2', 'AGENT'));
    prismaMock.chatSession.findUnique.mockResolvedValue(chat());
    const res = await closeRoute.POST(post('/api/chat/sessions/s1/close'), params);
    expect(res.status).toBe(403);
    expect(prismaMock.chatSession.update).not.toHaveBeenCalled();
    expect(prismaMock.message.create).not.toHaveBeenCalled();
  });

  it.each([
    ['the assigned agent', as('ag1', 'AGENT'), chat()],
    ['a BUSINESS_PARTNER', as('bp1', 'BUSINESS_PARTNER'), chat()],
    ['an AGENT on a waiting session', as('ag2', 'AGENT'), chat({ status: 'queue', assignedAgentId: null })],
  ])('lets %s close it', async (_who, user, session) => {
    authMock.mockResolvedValue(user);
    prismaMock.chatSession.findUnique.mockResolvedValue(session);
    prismaMock.chatSession.update.mockResolvedValue({ ...session, status: 'closed' });
    const res = await closeRoute.POST(post('/api/chat/sessions/s1/close'), params);
    expect(res.status).toBe(200);
  });
});
