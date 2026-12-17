import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import bcrypt from 'bcryptjs';

const prismaMock = vi.hoisted(() => ({
  tenant: { create: vi.fn() },
  user: { findFirst: vi.fn(), create: vi.fn() },
  $transaction: vi.fn(),
}));
// The transaction client is a SEPARATE object: writes that bypass it (and so escape the transaction) fail the tests.
const txMock = vi.hoisted(() => ({
  tenant: { create: vi.fn() },
  user: { create: vi.fn() },
}));
const authMock = vi.hoisted(() => vi.fn());
const auditMock = vi.hoisted(() => ({ logUserCreated: vi.fn() }));

vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }));
vi.mock('@/auth', () => ({ auth: authMock }));
vi.mock('@/lib/audit-logger', () => auditMock);

import { parseNewTenantInput } from '@/lib/admin-tenant-input';
import * as route from '@/app/api/admin/tenants/route';

const validBody = () => ({
  tenantName: '  Acme Corp ',
  owner: { name: ' Jane Owner ', email: ' Owner@X.com ', password: 'supersecret1' },
});
const post = (body: unknown) =>
  new NextRequest('http://localhost/api/admin/tenants', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const admin = { user: { id: 'admin1', role: 'SUPER_ADMIN', tenantId: null, email: 'root@example.test' } };

beforeEach(() => {
  prismaMock.tenant.create.mockReset();
  prismaMock.user.findFirst.mockReset();
  prismaMock.user.create.mockReset();
  prismaMock.$transaction.mockReset();
  prismaMock.$transaction.mockImplementation(async (fn: (tx: typeof txMock) => unknown) => fn(txMock));
  txMock.tenant.create.mockReset();
  txMock.user.create.mockReset();
  authMock.mockReset();
  auditMock.logUserCreated.mockReset();
  auditMock.logUserCreated.mockResolvedValue(undefined);

  authMock.mockResolvedValue(admin);
  prismaMock.user.findFirst.mockResolvedValue(null);
  txMock.tenant.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    id: 'tenant-new',
    ...data,
  }));
  txMock.user.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    id: 'owner-new',
    ...data,
  }));
});

describe('parseNewTenantInput', () => {
  it('trims, lowercases the email and applies defaults', () => {
    const result = parseNewTenantInput(validBody());
    expect(result).toEqual({
      ok: true,
      value: {
        tenantName: 'Acme Corp',
        subscription: 'free',
        aiEnabled: true,
        owner: { name: 'Jane Owner', email: 'owner@x.com', password: 'supersecret1' },
      },
    });
  });

  it('keeps an explicit subscription and aiEnabled', () => {
    const result = parseNewTenantInput({ ...validBody(), subscription: 'pro', aiEnabled: false });
    expect(result.ok && result.value.subscription).toBe('pro');
    expect(result.ok && result.value.aiEnabled).toBe(false);
  });

  it.each([
    ['tenantName too short after trim', { tenantName: ' a ' }, 'tenantName'],
    ['tenantName too long', { tenantName: 'x'.repeat(101) }, 'tenantName'],
    ['tenantName not a string', { tenantName: 5 }, 'tenantName'],
    ['subscription unknown', { subscription: 'gold' }, 'subscription'],
    ['aiEnabled not boolean', { aiEnabled: 'yes' }, 'aiEnabled'],
    ['owner missing', { owner: undefined }, 'owner.name'],
    ['owner not an object', { owner: 'bob' }, 'owner.name'],
    ['owner.name blank', { owner: { name: '   ', email: 'a@b.co', password: 'supersecret1' } }, 'owner.name'],
    ['owner.email malformed', { owner: { name: 'J', email: 'nope', password: 'supersecret1' } }, 'owner.email'],
    [
      'owner.email too long',
      { owner: { name: 'J', email: `${'a'.repeat(250)}@b.co`, password: 'supersecret1' } },
      'owner.email',
    ],
    ['owner.password too short', { owner: { name: 'J', email: 'a@b.co', password: 'short77' } }, 'owner.password'],
    [
      'owner.password too long',
      { owner: { name: 'J', email: 'a@b.co', password: 'p'.repeat(129) } },
      'owner.password',
    ],
  ])('rejects %s', (_name, override, field) => {
    expect(parseNewTenantInput({ ...validBody(), ...override })).toEqual({ ok: false, field });
  });

  it.each([[null], [undefined], ['str'], [[]]])('rejects a non-object body (%j) as "body"', (body) => {
    expect(parseNewTenantInput(body)).toEqual({ ok: false, field: 'body' });
  });
});

describe('POST /api/admin/tenants', () => {
  it('returns 401 without a session', async () => {
    authMock.mockResolvedValue(null);
    const res = await route.POST(post(validBody()));
    expect(res.status).toBe(401);
    expect(prismaMock.tenant.create).not.toHaveBeenCalled();
  });

  it.each(['BUSINESS_PARTNER', 'AGENT'])('returns 403 for %s', async (role) => {
    authMock.mockResolvedValue({ user: { id: 'u1', role, tenantId: 't1', email: 'u@example.test' } });
    const res = await route.POST(post(validBody()));
    expect(res.status).toBe(403);
    expect(prismaMock.tenant.create).not.toHaveBeenCalled();
  });

  it('returns 400 INVALID_INPUT for a non-JSON body', async () => {
    const res = await route.POST(post('not-json{'));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('INVALID_INPUT');
    expect(prismaMock.tenant.create).not.toHaveBeenCalled();
  });

  it('returns 400 naming the field when validation fails', async () => {
    const res = await route.POST(post({ ...validBody(), owner: null }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'INVALID_INPUT', field: 'owner.name' });
    expect(prismaMock.tenant.create).not.toHaveBeenCalled();
  });

  it('returns 409 EMAIL_TAKEN when the email exists (case/whitespace-insensitive) and creates nothing', async () => {
    prismaMock.user.findFirst.mockResolvedValue({ id: 'existing' });
    const res = await route.POST(post(validBody()));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'EMAIL_TAKEN', field: 'email' });
    expect(prismaMock.user.findFirst).toHaveBeenCalledWith({
      where: { email: { equals: 'owner@x.com', mode: 'insensitive' } },
      select: { id: true },
    });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(txMock.tenant.create).not.toHaveBeenCalled();
    expect(txMock.user.create).not.toHaveBeenCalled();
  });

  it('returns 409 EMAIL_TAKEN when a legacy mixed-case row (Budi@Acme.com) matches the lowercased input', async () => {
    prismaMock.user.findFirst.mockResolvedValue({ id: 'legacy-budi' });
    const res = await route.POST(
      post({ ...validBody(), owner: { name: 'Budi', email: 'budi@acme.com', password: 'supersecret1' } })
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'EMAIL_TAKEN', field: 'email' });
    expect(prismaMock.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { email: { equals: 'budi@acme.com', mode: 'insensitive' } } })
    );
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(txMock.tenant.create).not.toHaveBeenCalled();
    expect(txMock.user.create).not.toHaveBeenCalled();
    expect(auditMock.logUserCreated).not.toHaveBeenCalled();
  });

  it('maps a P2002 unique-constraint race inside the transaction to 409 EMAIL_TAKEN', async () => {
    txMock.user.create.mockRejectedValue(Object.assign(new Error('dup'), { code: 'P2002' }));
    const res = await route.POST(post(validBody()));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'EMAIL_TAKEN', field: 'email' });
    expect(auditMock.logUserCreated).not.toHaveBeenCalled();
  });

  it('returns 500 without leaking details on an unexpected error', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    txMock.user.create.mockRejectedValue(new Error('db down'));
    const res = await route.POST(post(validBody()));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Internal server error' });
    expect(JSON.stringify(spy.mock.calls)).not.toContain('supersecret1');
    spy.mockRestore();
  });

  it('returns 500 and creates no owner or audit entry when the tenant insert inside the transaction fails', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    txMock.tenant.create.mockRejectedValue(new Error('tenant insert failed'));
    const res = await route.POST(post(validBody()));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Internal server error' });
    expect(txMock.user.create).not.toHaveBeenCalled();
    expect(prismaMock.user.create).not.toHaveBeenCalled();
    expect(auditMock.logUserCreated).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('creates tenant and BUSINESS_PARTNER owner, hashes the password, and never returns it', async () => {
    const res = await route.POST(post({ ...validBody(), subscription: 'pro', aiEnabled: false }));
    expect(res.status).toBe(201);

    // Both writes go through the transaction client, never the global one.
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(txMock.tenant.create).toHaveBeenCalledWith({
      data: { name: 'Acme Corp', subscription: 'pro', aiEnabled: false },
    });
    expect(txMock.user.create).toHaveBeenCalledTimes(1);
    expect(prismaMock.tenant.create).not.toHaveBeenCalled();
    expect(prismaMock.user.create).not.toHaveBeenCalled();

    const userData = txMock.user.create.mock.calls[0][0].data;
    expect(userData).toMatchObject({
      role: 'BUSINESS_PARTNER',
      tenantId: 'tenant-new',
      email: 'owner@x.com',
      name: 'Jane Owner',
      isActive: true,
    });
    expect(userData.password).not.toBe('supersecret1');
    expect(await bcrypt.compare('supersecret1', userData.password)).toBe(true);

    const json = await res.json();
    expect(json).toEqual({
      tenant: { id: 'tenant-new', name: 'Acme Corp', subscription: 'pro', aiEnabled: false },
      owner: { id: 'owner-new', name: 'Jane Owner', email: 'owner@x.com' },
    });
    expect(JSON.stringify(json)).not.toContain('password');

    expect(auditMock.logUserCreated).toHaveBeenCalledTimes(1);
    const [userId, performedById, audited] = auditMock.logUserCreated.mock.calls[0];
    expect(userId).toBe('owner-new');
    expect(performedById).toBe('admin1');
    expect(audited).not.toHaveProperty('password');
    expect(JSON.stringify(audited)).not.toContain('supersecret1');
  });

  it('still returns 201 when the audit log write fails', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    auditMock.logUserCreated.mockRejectedValue(new Error('audit down'));
    const res = await route.POST(post(validBody()));
    expect(res.status).toBe(201);
    spy.mockRestore();
  });
});
