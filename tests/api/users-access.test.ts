import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

// Who may read / edit / delete which account through /api/users/[id].
// A BUSINESS_PARTNER manages the AGENTs of their own tenant (and their own profile) only.

const prismaMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn(), delete: vi.fn() },
}));
const authMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }));
vi.mock('@/auth', () => ({ auth: authMock }));
vi.mock('@/lib/audit-logger', () => ({
  logUserUpdated: vi.fn(),
  logUserDeleted: vi.fn(),
  logRoleChanged: vi.fn(),
  logStatusChanged: vi.fn(),
  getUserAuditLogs: vi.fn().mockResolvedValue([]),
}));

import * as userRoute from '@/app/api/users/[id]/route';

const users: Record<string, { id: string; email: string; name: string; role: string; tenantId: string | null; isActive: boolean }> = {
  sa1: { id: 'sa1', email: 'sa@x.io', name: 'SA', role: 'SUPER_ADMIN', tenantId: null, isActive: true },
  sa2: { id: 'sa2', email: 'sa2@x.io', name: 'SA2', role: 'SUPER_ADMIN', tenantId: null, isActive: true },
  bp1: { id: 'bp1', email: 'bp1@t1.io', name: 'BP1', role: 'BUSINESS_PARTNER', tenantId: 't1', isActive: true },
  bp2: { id: 'bp2', email: 'bp2@t1.io', name: 'BP2', role: 'BUSINESS_PARTNER', tenantId: 't1', isActive: true },
  ag1: { id: 'ag1', email: 'ag1@t1.io', name: 'AG1', role: 'AGENT', tenantId: 't1', isActive: true },
  ag2: { id: 'ag2', email: 'ag2@t1.io', name: 'AG2', role: 'AGENT', tenantId: 't1', isActive: true },
  ag9: { id: 'ag9', email: 'ag9@t9.io', name: 'AG9', role: 'AGENT', tenantId: 't9', isActive: true },
  agNull: { id: 'agNull', email: 'agnull@x.io', name: 'AGN', role: 'AGENT', tenantId: null, isActive: true },
};

const as = (id: string, overrides: Record<string, unknown> = {}) => {
  const u = users[id] ?? { id, role: 'BUSINESS_PARTNER', tenantId: null };
  return { user: { id: u.id, role: u.role, tenantId: u.tenantId, ...overrides } };
};
const req = (id: string, method: string, body?: unknown) =>
  new NextRequest(`http://localhost/api/users/${id}`, {
    method,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

const get = (target: string) => userRoute.GET(req(target, 'GET'), params(target));
const put = (target: string, body: unknown) => userRoute.PUT(req(target, 'PUT', body), params(target));
const del = (target: string) => userRoute.DELETE(req(target, 'DELETE'), params(target));

beforeEach(() => {
  Object.values(prismaMock.user).forEach((fn) => fn.mockReset());
  authMock.mockReset();
  prismaMock.user.findUnique.mockImplementation(async ({ where }: any) => users[where.id] ?? null);
  prismaMock.user.findFirst.mockResolvedValue(null);
  prismaMock.user.update.mockImplementation(async ({ where, data }: any) => ({ ...users[where.id], ...data }));
  prismaMock.user.delete.mockResolvedValue({});
});

describe('PUT /api/users/[id] access', () => {
  it('a BUSINESS_PARTNER cannot change the email of another partner of their tenant (403, nothing written)', async () => {
    authMock.mockResolvedValue(as('bp1'));
    const res = await put('bp2', { email: 'attacker@evil.io' });
    expect(res.status).toBe(403);
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  it('a BUSINESS_PARTNER cannot edit a SUPER_ADMIN of their tenant', async () => {
    authMock.mockResolvedValue(as('bp1'));
    prismaMock.user.findUnique.mockResolvedValue({ ...users.sa1, tenantId: 't1' });
    const res = await put('sa1', { name: 'x' });
    expect(res.status).toBe(403);
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  it('a BUSINESS_PARTNER can edit an agent of their tenant', async () => {
    authMock.mockResolvedValue(as('bp1'));
    const res = await put('ag1', { name: 'Renamed', email: 'new@t1.io' });
    expect(res.status).toBe(200);
    expect(prismaMock.user.update.mock.calls[0][0].data).toMatchObject({ name: 'Renamed', email: 'new@t1.io' });
  });

  it('a BUSINESS_PARTNER cannot edit an agent of another tenant', async () => {
    authMock.mockResolvedValue(as('bp1'));
    const res = await put('ag9', { name: 'x' });
    expect(res.status).toBe(403);
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  it('a BUSINESS_PARTNER can edit their own profile but not their own role / isActive', async () => {
    authMock.mockResolvedValue(as('bp1'));
    const res = await put('bp1', { name: 'Me', role: 'SUPER_ADMIN', isActive: false, tenantId: 't9' });
    expect(res.status).toBe(200);
    expect(prismaMock.user.update.mock.calls[0][0].data).toEqual({ name: 'Me' });
  });

  it('a tenantless BUSINESS_PARTNER cannot edit tenantless accounts (no null === null match)', async () => {
    authMock.mockResolvedValue(as('bpX', { role: 'BUSINESS_PARTNER', tenantId: null }));
    for (const target of ['sa1', 'agNull']) {
      const res = await put(target, { email: 'attacker@evil.io' });
      expect(res.status).toBe(403);
    }
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  it('an AGENT can edit only themselves', async () => {
    authMock.mockResolvedValue(as('ag1'));
    expect((await put('ag2', { name: 'x' })).status).toBe(403);
    expect((await put('ag1', { name: 'Me', isActive: false })).status).toBe(200);
    expect(prismaMock.user.update).toHaveBeenCalledTimes(1);
    expect(prismaMock.user.update.mock.calls[0][0].data).toEqual({ name: 'Me' });
  });

  it('a SUPER_ADMIN can edit anyone, including role / isActive / tenant', async () => {
    authMock.mockResolvedValue(as('sa1'));
    const res = await put('bp2', { role: 'AGENT', isActive: false, tenantId: 't9' });
    expect(res.status).toBe(200);
    expect(prismaMock.user.update.mock.calls[0][0].data).toEqual({ role: 'AGENT', isActive: false, tenantId: 't9' });
    expect((await put('sa2', { name: 'x' })).status).toBe(200);
  });
});

describe('GET /api/users/[id] access', () => {
  it('a BUSINESS_PARTNER can read themselves and the agents of their tenant', async () => {
    authMock.mockResolvedValue(as('bp1'));
    expect((await get('bp1')).status).toBe(200);
    expect((await get('ag1')).status).toBe(200);
  });

  it('a BUSINESS_PARTNER cannot read another partner, a foreign agent or a SUPER_ADMIN', async () => {
    authMock.mockResolvedValue(as('bp1'));
    expect((await get('bp2')).status).toBe(403);
    expect((await get('ag9')).status).toBe(403);
    expect((await get('sa1')).status).toBe(403);
  });

  it('a tenantless BUSINESS_PARTNER cannot read tenantless accounts', async () => {
    authMock.mockResolvedValue(as('bpX', { role: 'BUSINESS_PARTNER', tenantId: null }));
    expect((await get('sa1')).status).toBe(403);
    expect((await get('agNull')).status).toBe(403);
  });

  it('an AGENT reads only themselves; a SUPER_ADMIN reads anyone', async () => {
    authMock.mockResolvedValue(as('ag1'));
    expect((await get('ag1')).status).toBe(200);
    expect((await get('ag2')).status).toBe(403);
    authMock.mockResolvedValue(as('sa1'));
    expect((await get('bp2')).status).toBe(200);
  });
});

describe('DELETE /api/users/[id] access', () => {
  it('a tenantless BUSINESS_PARTNER cannot delete a tenantless agent', async () => {
    authMock.mockResolvedValue(as('bpX', { role: 'BUSINESS_PARTNER', tenantId: null }));
    const res = await del('agNull');
    expect(res.status).toBe(403);
    expect(prismaMock.user.delete).not.toHaveBeenCalled();
  });

  it('a BUSINESS_PARTNER still deletes an agent of their tenant', async () => {
    authMock.mockResolvedValue(as('bp1'));
    expect((await del('ag1')).status).toBe(200);
    expect(prismaMock.user.delete).toHaveBeenCalledWith({ where: { id: 'ag1' } });
  });
});
