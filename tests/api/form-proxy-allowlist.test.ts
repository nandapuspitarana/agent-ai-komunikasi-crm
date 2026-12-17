import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const prismaMock = vi.hoisted(() => ({
  chatSession: { findUnique: vi.fn() },
  intent: { findMany: vi.fn() },
  message: { create: vi.fn() },
}));

vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }));
vi.mock('@/lib/visitor-service', () => ({ updateVisitorFromExtraction: vi.fn() }));

import { POST } from '@/app/api/widget/form-proxy/route';
import { webhookOriginsIn } from '@/lib/form-webhook-allowlist';

const N8N = 'https://n8n.example.com/webhook/abc?venue=Axiata+Tower';
const BUILDER_FORM = `<form class='form-card' onsubmit="event.preventDefault(); fetch('https://hooks.example.org/f/1',{method:'POST'})"></form>`;
const FLOW_FORM = `<div class='form-card'><button onclick="window.postMessage({type:'widget_form_submit',url:'${N8N}',payload:d}, '*');">Send</button></div>`;

const send = (body: unknown) =>
  POST(new NextRequest('http://localhost/api/widget/form-proxy', { method: 'POST', body: JSON.stringify(body) }));

const fetchMock = vi.fn();

beforeEach(() => {
  Object.values(prismaMock).forEach((m) => Object.values(m).forEach((fn) => fn.mockReset()));
  prismaMock.chatSession.findUnique.mockResolvedValue({ tenantId: 't1', contactId: null });
  prismaMock.intent.findMany.mockResolvedValue([{ response: FLOW_FORM }, { response: BUILDER_FORM }]);
  prismaMock.message.create.mockResolvedValue({ id: 'm1' });
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('webhookOriginsIn', () => {
  it('collects the origins of builder and flow form webhooks only', () => {
    const html = `${FLOW_FORM}${BUILDER_FORM}<a href="https://www.example.com/page">link</a>`;
    expect(Array.from(webhookOriginsIn(html)).sort()).toEqual(['https://hooks.example.org', 'https://n8n.example.com']);
  });

  it('ignores markup without a form webhook', () => {
    expect(webhookOriginsIn('Visit https://example.com today').size).toBe(0);
  });
});

describe('POST /api/widget/form-proxy webhook allowlist', () => {
  it("forwards to a webhook whose domain is in the tenant's own forms", async () => {
    const res = await send({ url: 'https://n8n.example.com/webhook/abc?venue=Q+Sentral', payload: { Name: 'Budi' }, sessionId: 's1' });
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://n8n.example.com/webhook/abc?venue=Q+Sentral');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', redirect: 'manual' });
    expect(prismaMock.intent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ flow: { tenantId: 't1' } }) })
    );
  });

  it('refuses a domain that no form of the tenant uses, without fetching or saving', async () => {
    const res = await send({ url: 'http://169.254.169.254/latest/meta-data', payload: { a: '1' }, sessionId: 's1' });
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(prismaMock.message.create).not.toHaveBeenCalled();
  });

  it('refuses a look-alike host and a different port of an allowed domain', async () => {
    for (const url of ['https://n8n.example.com.evil.test/x', 'https://n8n.example.com:8443/x', 'http://n8n.example.com/x']) {
      const res = await send({ url, payload: { a: '1' }, sessionId: 's1' });
      expect(res.status).toBe(403);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses the session's tenant, not the tenantId the client sends", async () => {
    prismaMock.chatSession.findUnique.mockResolvedValue({ tenantId: 't2', contactId: null });
    prismaMock.intent.findMany.mockResolvedValue([]);
    const res = await send({ url: N8N, payload: { a: '1' }, sessionId: 's1', tenantId: 't1' });
    expect(res.status).toBe(403);
    expect(prismaMock.intent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ flow: { tenantId: 't2' } }) })
    );
  });

  it('refuses a webhook when no tenant can be determined', async () => {
    prismaMock.chatSession.findUnique.mockResolvedValue(null);
    const res = await send({ url: N8N, payload: { a: '1' }, sessionId: 'missing' });
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('records a form without a webhook without fetching anything', async () => {
    const res = await send({ url: '', payload: { Name: 'Budi' }, sessionId: 's1' });
    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(prismaMock.message.create).toHaveBeenCalledTimes(1);
  });

  it('refuses a url carrying credentials', async () => {
    const res = await send({ url: 'https://user:pw@n8n.example.com/webhook/abc', payload: { a: '1' }, sessionId: 's1' });
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
