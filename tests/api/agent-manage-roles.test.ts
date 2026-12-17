import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * Changing an agent (flow) is manager-only (ROLES_MANAGE), like POST /api/flows and knowledge upload/delete.
 * The flow import and the "link a library document to an agent" endpoints must enforce the same rule.
 */

const prismaMock = vi.hoisted(() => ({
  tenant: { findFirst: vi.fn(), create: vi.fn() },
  user: { update: vi.fn() },
  flow: { findFirst: vi.fn(), create: vi.fn() },
  intent: { createMany: vi.fn() },
  knowledgeDocument: { findFirst: vi.fn(), create: vi.fn() },
  $transaction: vi.fn(),
  $queryRawUnsafe: vi.fn(),
}));
const authMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }));
vi.mock('@/auth', () => ({ auth: authMock }));
vi.mock('@/lib/audit-logger', () => ({ logDataImported: vi.fn() }));

import * as importRoute from '@/app/api/agent/flow/import/route';
import * as linkRoute from '@/app/api/agent/documents/link/route';

const as = (role: string | null, tenantId: string | null = 'tA') =>
  authMock.mockResolvedValue(role ? { user: { id: `u-${role}`, role, tenantId, email: 'x@example.test' } } : null);
const req = (url: string, body: any) => new NextRequest(url, { method: 'POST', body: JSON.stringify(body) });
const importBody = { type: 'agent_flow', data: { name: 'Impor', intents: [] } };
const linkBody = { sourceDocumentId: 'doc-1', flowId: 'f1' };

beforeEach(() => {
  Object.values(prismaMock).forEach((m: any) =>
    typeof m === 'function' ? m.mockReset() : Object.values(m).forEach((fn: any) => fn.mockReset())
  );
  authMock.mockReset();
  prismaMock.$transaction.mockImplementation(async (fn: any) => fn(prismaMock));
  prismaMock.flow.create.mockResolvedValue({ id: 'new', name: 'Impor (Imported)' });
  prismaMock.flow.findFirst.mockResolvedValue({ id: 'f1' });
  prismaMock.knowledgeDocument.findFirst
    .mockResolvedValueOnce({ id: 'doc-1', proxyDocId: 'p1', metaName: 'Doc', tags: [], filename: 'a.md', fileType: 'md', status: 'ready', chunkCount: 1 })
    .mockResolvedValueOnce(null);
  prismaMock.knowledgeDocument.create.mockResolvedValue({ id: 'copy' });
});

describe('POST /api/agent/flow/import', () => {
  it('401 without a session', async () => {
    as(null);
    expect((await importRoute.POST(req('http://localhost/api/agent/flow/import', importBody))).status).toBe(401);
  });

  it('403 for an AGENT and creates nothing', async () => {
    as('AGENT');
    expect((await importRoute.POST(req('http://localhost/api/agent/flow/import', importBody))).status).toBe(403);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(prismaMock.flow.create).not.toHaveBeenCalled();
    expect(prismaMock.tenant.create).not.toHaveBeenCalled();
  });

  it('a BUSINESS_PARTNER can import into their tenant', async () => {
    as('BUSINESS_PARTNER');
    const res = await importRoute.POST(req('http://localhost/api/agent/flow/import', importBody));
    expect(res.status).toBe(200);
    expect(prismaMock.flow.create.mock.calls[0][0].data.tenantId).toBe('tA');
  });
});

describe('POST /api/agent/documents/link', () => {
  it('401 without a session', async () => {
    as(null);
    expect((await linkRoute.POST(req('http://localhost/api/agent/documents/link', linkBody))).status).toBe(401);
  });

  it('403 for an AGENT and links nothing', async () => {
    as('AGENT');
    expect((await linkRoute.POST(req('http://localhost/api/agent/documents/link', linkBody))).status).toBe(403);
    expect(prismaMock.knowledgeDocument.create).not.toHaveBeenCalled();
  });

  it('a BUSINESS_PARTNER can link a document of their tenant', async () => {
    as('BUSINESS_PARTNER');
    const res = await linkRoute.POST(req('http://localhost/api/agent/documents/link', linkBody));
    expect(res.status).toBe(200);
    expect(prismaMock.knowledgeDocument.create).toHaveBeenCalledTimes(1);
  });

  it('still 404s when the target agent belongs to another tenant', async () => {
    as('BUSINESS_PARTNER');
    prismaMock.flow.findFirst.mockResolvedValue(null);
    expect((await linkRoute.POST(req('http://localhost/api/agent/documents/link', linkBody))).status).toBe(404);
  });
});
