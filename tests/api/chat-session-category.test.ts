import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const prismaMock = vi.hoisted(() => ({
  chatSession: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
  user: { findUnique: vi.fn(), findMany: vi.fn() },
}));
const authMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }));
vi.mock('@/auth', () => ({ auth: authMock }));

import * as categoryRoute from '@/app/api/chat/sessions/[sessionId]/category/route';
import * as sessionsRoute from '@/app/api/chat/sessions/route';

const params = <T>(p: T) => ({ params: Promise.resolve(p) });
const patch = (body: unknown) =>
  new NextRequest('http://localhost/api/chat/sessions/s1/category', {
    method: 'PATCH',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const agentUser = {
  user: { id: 'u1', role: 'AGENT', tenantId: 't1', email: 'a@example.test' },
};

beforeEach(() => {
  Object.values(prismaMock).forEach((m) =>
    Object.values(m).forEach((fn) => (fn as ReturnType<typeof vi.fn>).mockReset())
  );
  authMock.mockReset();
});

describe('PATCH /api/chat/sessions/:id/category', () => {
  it('returns 401 without a session', async () => {
    authMock.mockResolvedValue(null);
    const res = await categoryRoute.PATCH(patch({ category: 'sales' }), params({ sessionId: 's1' }));
    expect(res.status).toBe(401);
    expect(prismaMock.chatSession.update).not.toHaveBeenCalled();
  });

  it.each([
    ['unknown string', { category: 'billing' }],
    ['number', { category: 3 }],
    ['empty object', {}],
    ['invalid JSON', 'not-json{'],
  ])('returns 400 for %s and writes nothing', async (_name, body) => {
    authMock.mockResolvedValue(agentUser);
    prismaMock.chatSession.findUnique.mockResolvedValue({ id: 's1', tenantId: 't1' });
    const res = await categoryRoute.PATCH(patch(body), params({ sessionId: 's1' }));
    expect(res.status).toBe(400);
    expect(prismaMock.chatSession.update).not.toHaveBeenCalled();
  });

  it('returns 404 for a session of another tenant and writes nothing', async () => {
    authMock.mockResolvedValue(agentUser);
    prismaMock.chatSession.findUnique.mockResolvedValue({ id: 's1', tenantId: 't2' });
    const res = await categoryRoute.PATCH(patch({ category: 'sales' }), params({ sessionId: 's1' }));
    expect(res.status).toBe(404);
    expect(prismaMock.chatSession.update).not.toHaveBeenCalled();
  });

  it('returns 404 when the session does not exist', async () => {
    authMock.mockResolvedValue(agentUser);
    prismaMock.chatSession.findUnique.mockResolvedValue(null);
    const res = await categoryRoute.PATCH(patch({ category: 'sales' }), params({ sessionId: 's1' }));
    expect(res.status).toBe(404);
    expect(prismaMock.chatSession.update).not.toHaveBeenCalled();
  });

  it('sets the category as an agent of the same tenant', async () => {
    authMock.mockResolvedValue(agentUser);
    prismaMock.chatSession.findUnique.mockResolvedValue({ id: 's1', tenantId: 't1' });
    const setAt = new Date('2026-12-16T10:00:00Z');
    prismaMock.chatSession.update.mockResolvedValue({
      id: 's1',
      category: 'sales',
      categorySetById: 'u1',
      categorySetAt: setAt,
    });
    prismaMock.user.findUnique.mockResolvedValue({ name: 'Agent One' });

    const res = await categoryRoute.PATCH(patch({ category: 'sales' }), params({ sessionId: 's1' }));
    expect(res.status).toBe(200);

    const arg = prismaMock.chatSession.update.mock.calls[0][0];
    expect(arg.where).toEqual({ id: 's1' });
    expect(arg.data).toMatchObject({ category: 'sales', categorySetById: 'u1' });
    expect(arg.data.categorySetAt).toBeInstanceOf(Date);

    const body = await res.json();
    expect(body).toEqual({
      id: 's1',
      category: 'sales',
      categorySetById: 'u1',
      categorySetByName: 'Agent One',
      categorySetAt: setAt.toISOString(),
    });
  });

  it('still succeeds with categorySetByName null when the setter-name lookup fails', async () => {
    authMock.mockResolvedValue(agentUser);
    prismaMock.chatSession.findUnique.mockResolvedValue({ id: 's1', tenantId: 't1' });
    const setAt = new Date('2026-12-16T10:00:00Z');
    prismaMock.chatSession.update.mockResolvedValue({
      id: 's1',
      category: 'sales',
      categorySetById: 'u1',
      categorySetAt: setAt,
    });
    prismaMock.user.findUnique.mockRejectedValue(new Error('db down'));

    const res = await categoryRoute.PATCH(patch({ category: 'sales' }), params({ sessionId: 's1' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: 's1',
      category: 'sales',
      categorySetById: 'u1',
      categorySetByName: null,
      categorySetAt: setAt.toISOString(),
    });
  });

  it('clears the category with null', async () => {
    authMock.mockResolvedValue(agentUser);
    prismaMock.chatSession.findUnique.mockResolvedValue({ id: 's1', tenantId: 't1' });
    prismaMock.chatSession.update.mockResolvedValue({
      id: 's1',
      category: null,
      categorySetById: 'u1',
      categorySetAt: new Date(),
    });
    prismaMock.user.findUnique.mockResolvedValue({ name: 'Agent One' });

    const res = await categoryRoute.PATCH(patch({ category: null }), params({ sessionId: 's1' }));
    expect(res.status).toBe(200);
    expect(prismaMock.chatSession.update.mock.calls[0][0].data.category).toBeNull();
    expect((await res.json()).category).toBeNull();
  });
});

describe('GET /api/chat/sessions category fields', () => {
  it('returns category, suggestedCategory and categorySetByName', async () => {
    authMock.mockResolvedValue(agentUser);
    prismaMock.chatSession.findMany.mockResolvedValue([
      {
        id: 's1',
        contactId: 'c1',
        channel: 'widget',
        status: 'agent',
        assignedAgentId: null,
        category: 'support',
        suggestedCategory: 'sales',
        categorySetById: 'u1',
        createdAt: new Date('2026-12-16T10:00:00Z'),
        messages: [],
      },
    ]);
    prismaMock.user.findMany.mockResolvedValue([{ id: 'u1', name: 'Agent One' }]);

    const res = await sessionsRoute.GET(new NextRequest('http://localhost/api/chat/sessions'));
    expect(res.status).toBe(200);
    const [item] = await res.json();
    expect(item).toMatchObject({
      id: 's1',
      category: 'support',
      suggestedCategory: 'sales',
      categorySetByName: 'Agent One',
    });
    expect(prismaMock.user.findMany).toHaveBeenCalledTimes(1);
  });

  it('returns null category fields for an uncategorized session', async () => {
    authMock.mockResolvedValue(agentUser);
    prismaMock.chatSession.findMany.mockResolvedValue([
      {
        id: 's2',
        contactId: 'c2',
        channel: 'widget',
        status: 'bot',
        assignedAgentId: null,
        category: null,
        suggestedCategory: null,
        categorySetById: null,
        createdAt: new Date(),
        messages: [],
      },
    ]);
    prismaMock.user.findMany.mockResolvedValue([]);

    const res = await sessionsRoute.GET(new NextRequest('http://localhost/api/chat/sessions'));
    const [item] = await res.json();
    expect(item.category).toBeNull();
    expect(item.suggestedCategory).toBeNull();
    expect(item.categorySetByName).toBeNull();
  });
});
