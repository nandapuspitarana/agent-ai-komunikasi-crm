import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const prismaMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
  tenant: { create: vi.fn() },
}));
const authMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }));
vi.mock('@/auth', () => ({ auth: authMock }));
vi.mock('@/lib/audit-logger', () => ({
  logUserCreated: vi.fn(),
  logUserUpdated: vi.fn(),
  logUserDeleted: vi.fn(),
  logRoleChanged: vi.fn(),
  logStatusChanged: vi.fn(),
  getUserAuditLogs: vi.fn(),
}));

import * as usersRoute from '@/app/api/users/route';
import * as userRoute from '@/app/api/users/[id]/route';

const superAdmin = { user: { id: 'sa1', role: 'SUPER_ADMIN', tenantId: null } };
const post = (body: unknown) =>
  new NextRequest('http://localhost/api/users', { method: 'POST', body: JSON.stringify(body) });
const put = (body: unknown) =>
  new NextRequest('http://localhost/api/users/u1', { method: 'PUT', body: JSON.stringify(body) });
const params = { params: Promise.resolve({ id: 'u1' }) };

beforeEach(() => {
  Object.values(prismaMock).forEach((m) =>
    Object.values(m).forEach((fn) => (fn as ReturnType<typeof vi.fn>).mockReset())
  );
  authMock.mockReset();
  authMock.mockResolvedValue(superAdmin);
});

describe('POST /api/users email', () => {
  const body = { email: '  Budi@Acme.co.id ', password: 'secret123', name: 'Budi', role: 'AGENT', tenantId: 't1' };

  it('stores the email trimmed and lowercased', async () => {
    prismaMock.user.findFirst.mockResolvedValue(null);
    prismaMock.user.create.mockResolvedValue({ id: 'u9', email: 'budi@acme.co.id' });
    const res = await usersRoute.POST(post(body));
    expect(res.status).toBe(201);
    expect(prismaMock.user.create.mock.calls[0][0].data.email).toBe('budi@acme.co.id');
  });

  it('rejects an email that exists in another case and creates nothing', async () => {
    prismaMock.user.findFirst.mockResolvedValue({ id: 'u2' });
    const res = await usersRoute.POST(post(body));
    expect(res.status).toBe(400);
    expect(prismaMock.user.findFirst).toHaveBeenCalledWith({
      where: { email: { equals: 'budi@acme.co.id', mode: 'insensitive' } },
      select: { id: true },
    });
    expect(prismaMock.user.create).not.toHaveBeenCalled();
    expect(prismaMock.tenant.create).not.toHaveBeenCalled();
  });

  it('returns 400 for a blank email', async () => {
    const res = await usersRoute.POST(post({ ...body, email: '   ' }));
    expect(res.status).toBe(400);
    expect(prismaMock.user.create).not.toHaveBeenCalled();
  });
});

describe('PUT /api/users/:id email', () => {
  beforeEach(() => {
    prismaMock.user.findUnique.mockResolvedValue({ id: 'u1', email: 'old@acme.co.id', tenantId: 't1', role: 'AGENT', isActive: true });
    prismaMock.user.update.mockImplementation(async ({ data }) => ({ id: 'u1', ...data }));
  });

  it('stores a changed email lowercased', async () => {
    prismaMock.user.findFirst.mockResolvedValue(null);
    const res = await userRoute.PUT(put({ email: ' New@Acme.co.id ' }), params);
    expect(res.status).toBe(200);
    expect(prismaMock.user.update.mock.calls[0][0].data.email).toBe('new@acme.co.id');
  });

  it('rejects an email used by another account in another case', async () => {
    prismaMock.user.findFirst.mockResolvedValue({ id: 'u2' });
    const res = await userRoute.PUT(put({ email: 'Taken@Acme.co.id' }), params);
    expect(res.status).toBe(400);
    expect(prismaMock.user.findFirst).toHaveBeenCalledWith({
      where: { email: { equals: 'taken@acme.co.id', mode: 'insensitive' }, id: { not: 'u1' } },
      select: { id: true },
    });
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  it('does not check duplicates when only the case of the own email changes', async () => {
    const res = await userRoute.PUT(put({ email: 'OLD@acme.co.id' }), params);
    expect(res.status).toBe(200);
    expect(prismaMock.user.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.user.update.mock.calls[0][0].data.email).toBe('old@acme.co.id');
  });
});
