import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * Role checks behind Settings: who may read / write tenant settings, create, update and delete users.
 */

const prismaMock = vi.hoisted(() => ({
  tenant: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
  user: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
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
  getUserAuditLogs: vi.fn().mockResolvedValue([]),
  getAllAuditLogs: vi.fn().mockResolvedValue({ logs: [], total: 0 }),
}));

import * as tenantRoute from '@/app/api/tenant/route';
import * as usersRoute from '@/app/api/users/route';
import * as userRoute from '@/app/api/users/[id]/route';
import * as auditRoute from '@/app/api/audit-logs/route';
import { redactTenantSecrets } from '@/lib/tenant-secrets';

const as = (role: string, id = `u-${role}`, tenantId: string | null = 'tA') => ({ user: { id, role, tenantId, email: `${id}@x.test` } });
const req = (url: string, method: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, { method, ...(body !== undefined && { body: JSON.stringify(body) }) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

const SECRET_CONFIG = {
  language: 'en',
  emailConfig: {
    provider: 'custom',
    azure: { tenantId: 'az-t', clientId: 'az-c', clientSecret: 'azure-secret-1', senderEmail: 'a@x.test' },
    gmail: { user: 'g@x.test', appPassword: 'gmail-secret-2' },
    custom: { host: 'smtp.x.test', port: 587, user: 'ops', pass: 'smtp-secret-3', senderEmail: 'c@x.test' },
  },
};
const tenantRow = () => ({ id: 'tA', name: 'Tenant A', visitorConfig: structuredClone(SECRET_CONFIG), handoffAgent: null, flows: [] });

beforeEach(() => {
  Object.values(prismaMock).forEach((m) => Object.values(m).forEach((fn) => (fn as ReturnType<typeof vi.fn>).mockReset()));
  authMock.mockReset();
});

describe('PUT /api/tenant', () => {
  it('refuses an AGENT (403) and writes nothing', async () => {
    authMock.mockResolvedValue(as('AGENT'));
    const res = await tenantRoute.PUT(req('/api/tenant', 'PUT', { activeFlowId: 'f-other', aiSystemPrompt: 'agent-was-here' }));
    expect(res.status).toBe(403);
    expect(prismaMock.tenant.update).not.toHaveBeenCalled();
  });

  it('lets a BUSINESS_PARTNER update their own tenant', async () => {
    authMock.mockResolvedValue(as('BUSINESS_PARTNER'));
    prismaMock.tenant.update.mockResolvedValue({ id: 'tA' });
    const res = await tenantRoute.PUT(req('/api/tenant', 'PUT', { activeFlowId: 'f1', tenantId: 'tB' }));
    expect(res.status).toBe(200);
    expect(prismaMock.tenant.update.mock.calls[0][0].where).toEqual({ id: 'tA' });
    expect(prismaMock.tenant.update.mock.calls[0][0].data.activeFlowId).toBe('f1');
  });

  it('lets a SUPER_ADMIN update', async () => {
    authMock.mockResolvedValue(as('SUPER_ADMIN', 'sa', null));
    prismaMock.tenant.findFirst.mockResolvedValue({ id: 'tFirst' });
    prismaMock.tenant.update.mockResolvedValue({ id: 'tFirst' });
    const res = await tenantRoute.PUT(req('/api/tenant', 'PUT', { name: 'X' }));
    expect(res.status).toBe(200);
    expect(prismaMock.tenant.update.mock.calls[0][0].where).toEqual({ id: 'tFirst' });
  });

  it('rejects anonymous callers', async () => {
    authMock.mockResolvedValue(null);
    const res = await tenantRoute.PUT(req('/api/tenant', 'PUT', { name: 'X' }));
    expect(res.status).toBe(401);
    expect(prismaMock.tenant.update).not.toHaveBeenCalled();
  });
});

describe('GET /api/tenant mail secrets', () => {
  it('does not send mail credentials to an AGENT', async () => {
    authMock.mockResolvedValue(as('AGENT'));
    prismaMock.tenant.findUnique.mockResolvedValue(tenantRow());
    const res = await tenantRoute.GET(req('/api/tenant', 'GET'));
    expect(res.status).toBe(200);
    const text = await res.text();
    for (const s of ['azure-secret-1', 'gmail-secret-2', 'smtp-secret-3']) expect(text).not.toContain(s);
    const body = JSON.parse(text);
    // non-secret parts stay
    expect(body.tenant.visitorConfig.language).toBe('en');
    expect(body.tenant.visitorConfig.emailConfig.custom.host).toBe('smtp.x.test');
  });

  it('still sends them to the BUSINESS_PARTNER who manages the tenant (the settings form round-trips them)', async () => {
    authMock.mockResolvedValue(as('BUSINESS_PARTNER'));
    prismaMock.tenant.findUnique.mockResolvedValue(tenantRow());
    const body = await (await tenantRoute.GET(req('/api/tenant', 'GET'))).json();
    expect(body.tenant.visitorConfig.emailConfig.custom.pass).toBe('smtp-secret-3');
  });
});

describe('redactTenantSecrets', () => {
  it('leaves tenants without an emailConfig alone and does not mutate its input', () => {
    const t = { id: 'x', visitorConfig: { language: 'id' } };
    expect(redactTenantSecrets(t)).toEqual(t);
    const withSecrets = tenantRow();
    redactTenantSecrets(withSecrets);
    expect(withSecrets.visitorConfig.emailConfig.custom.pass).toBe('smtp-secret-3');
    expect(redactTenantSecrets({ id: 'y', visitorConfig: null })).toEqual({ id: 'y', visitorConfig: null });
  });
});

describe('POST /api/users password rule', () => {
  const body = (password: unknown) => ({ name: 'N', email: 'n@x.test', password, role: 'AGENT' });

  it.each(['a', '1234567', 12345678])('rejects %j with 400 and creates nothing', async (pw) => {
    authMock.mockResolvedValue(as('BUSINESS_PARTNER'));
    prismaMock.user.findFirst.mockResolvedValue(null);
    const res = await usersRoute.POST(req('/api/users', 'POST', body(pw)));
    expect(res.status).toBe(400);
    expect(prismaMock.user.create).not.toHaveBeenCalled();
  });

  it('accepts 8 characters', async () => {
    authMock.mockResolvedValue(as('BUSINESS_PARTNER'));
    prismaMock.user.findFirst.mockResolvedValue(null);
    prismaMock.user.create.mockResolvedValue({ id: 'new' });
    const res = await usersRoute.POST(req('/api/users', 'POST', body('12345678')));
    expect(res.status).toBe(201);
  });
});

describe('PUT /api/users/[id] isActive', () => {
  const agent = { id: 'ag1', role: 'AGENT', tenantId: 'tA', email: 'ag@x.test', name: 'Ag', isActive: true };
  const echo = () => prismaMock.user.update.mockImplementation(async ({ data }: any) => ({ ...agent, ...data }));

  it('a BUSINESS_PARTNER can deactivate an agent of their tenant', async () => {
    authMock.mockResolvedValue(as('BUSINESS_PARTNER'));
    prismaMock.user.findUnique.mockResolvedValue(agent);
    echo();
    const res = await userRoute.PUT(req('/api/users/ag1', 'PUT', { isActive: false }), params('ag1'));
    expect(res.status).toBe(200);
    expect(prismaMock.user.update.mock.calls[0][0].data.isActive).toBe(false);
  });

  it('a BUSINESS_PARTNER cannot deactivate themselves (isActive ignored)', async () => {
    authMock.mockResolvedValue(as('BUSINESS_PARTNER', 'bp1'));
    prismaMock.user.findUnique.mockResolvedValue({ ...agent, id: 'bp1', role: 'BUSINESS_PARTNER' });
    echo();
    const res = await userRoute.PUT(req('/api/users/bp1', 'PUT', { name: 'Me', isActive: false }), params('bp1'));
    expect(res.status).toBe(200);
    expect(prismaMock.user.update.mock.calls[0][0].data).not.toHaveProperty('isActive');
  });
});

describe('DELETE /api/users/[id]', () => {
  it('a BUSINESS_PARTNER deletes an agent of their tenant', async () => {
    authMock.mockResolvedValue(as('BUSINESS_PARTNER'));
    prismaMock.user.findUnique.mockResolvedValue({ id: 'ag1', role: 'AGENT', tenantId: 'tA' });
    const res = await userRoute.DELETE(req('/api/users/ag1', 'DELETE'), params('ag1'));
    expect(res.status).toBe(200);
    expect(prismaMock.user.delete).toHaveBeenCalledWith({ where: { id: 'ag1' } });
  });

  it('a BUSINESS_PARTNER cannot delete another partner of the same tenant', async () => {
    authMock.mockResolvedValue(as('BUSINESS_PARTNER'));
    prismaMock.user.findUnique.mockResolvedValue({ id: 'bp2', role: 'BUSINESS_PARTNER', tenantId: 'tA' });
    const res = await userRoute.DELETE(req('/api/users/bp2', 'DELETE'), params('bp2'));
    expect(res.status).toBe(403);
    expect(prismaMock.user.delete).not.toHaveBeenCalled();
  });

  it('a BUSINESS_PARTNER cannot delete an agent of another tenant', async () => {
    authMock.mockResolvedValue(as('BUSINESS_PARTNER'));
    prismaMock.user.findUnique.mockResolvedValue({ id: 'ag9', role: 'AGENT', tenantId: 'tB' });
    const res = await userRoute.DELETE(req('/api/users/ag9', 'DELETE'), params('ag9'));
    expect(res.status).toBe(403);
    expect(prismaMock.user.delete).not.toHaveBeenCalled();
  });

  it('an AGENT cannot delete anyone', async () => {
    authMock.mockResolvedValue(as('AGENT'));
    prismaMock.user.findUnique.mockResolvedValue({ id: 'ag2', role: 'AGENT', tenantId: 'tA' });
    const res = await userRoute.DELETE(req('/api/users/ag2', 'DELETE'), params('ag2'));
    expect(res.status).toBe(403);
    expect(prismaMock.user.delete).not.toHaveBeenCalled();
  });
});

describe('GET /api/audit-logs', () => {
  it.each(['AGENT', 'BUSINESS_PARTNER'])('is forbidden for %s', async (role) => {
    authMock.mockResolvedValue(as(role));
    expect((await auditRoute.GET(req('/api/audit-logs', 'GET'))).status).toBe(403);
  });

  it('is allowed for SUPER_ADMIN', async () => {
    authMock.mockResolvedValue(as('SUPER_ADMIN', 'sa', null));
    expect((await auditRoute.GET(req('/api/audit-logs', 'GET'))).status).toBe(200);
  });
});
