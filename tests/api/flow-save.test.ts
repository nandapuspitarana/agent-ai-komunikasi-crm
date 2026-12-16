import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { canvasFromBody, mergeFlowMetadata, intentMetadataForSave } from '@/lib/flow-save';

/**
 * Saving a flow from the agent builder (POST /api/flows) must not drop data the builder does not edit:
 * the flow's metadata keys (sourceHash, source, focus) and each intent's metadata keys (fixedReply, centre,
 * category, city, topic, source). Only nodes/edges and customPayload come from the request.
 */

describe('canvasFromBody', () => {
  it('reads nodes/edges from body.metadata, where the builder sends them', () => {
    expect(canvasFromBody({ metadata: { nodes: [1], edges: [2] } })).toEqual({ nodes: [1], edges: [2] });
  });

  it('still accepts top-level nodes/edges', () => {
    expect(canvasFromBody({ nodes: [1], edges: [2] })).toEqual({ nodes: [1], edges: [2] });
  });

  it('returns undefined for missing values and ignores other metadata keys', () => {
    expect(canvasFromBody({ metadata: { sourceHash: 'evil' } })).toEqual({ nodes: undefined, edges: undefined });
    expect(canvasFromBody(null)).toEqual({ nodes: undefined, edges: undefined });
  });
});

describe('mergeFlowMetadata', () => {
  it('keeps existing keys and replaces nodes/edges', () => {
    const existing = { sourceHash: 'sha', source: 'repo.json', focus: 'sales', nodes: ['old'], edges: ['old'] };
    expect(mergeFlowMetadata(existing, { nodes: ['n'], edges: ['e'] })).toEqual({
      sourceHash: 'sha', source: 'repo.json', focus: 'sales', nodes: ['n'], edges: ['e'],
    });
  });

  it('does not overwrite nodes/edges with undefined', () => {
    expect(mergeFlowMetadata({ sourceHash: 'sha', nodes: ['old'] }, { nodes: undefined, edges: undefined })).toEqual({
      sourceHash: 'sha', nodes: ['old'],
    });
  });

  it('treats a missing or non-object existing value as empty', () => {
    expect(mergeFlowMetadata(null, { nodes: [], edges: [] })).toEqual({ nodes: [], edges: [] });
    expect(mergeFlowMetadata([1, 2] as any, { nodes: [] })).toEqual({ nodes: [] });
    expect(mergeFlowMetadata('x' as any, {})).toEqual({});
  });
});

describe('intentMetadataForSave', () => {
  const existing = [
    { id: 'i1', name: 'City Directory: Jakarta', metadata: { fixedReply: true, centre: 'Jakarta Pusat', category: 'sales', customPayload: 'old' } },
    { id: 'i2', name: 'Sapaan', metadata: { topic: 'greeting' } },
  ];

  it('keeps existing metadata of an intent matched by id (even when renamed) and updates customPayload', () => {
    const [m] = intentMetadataForSave(existing, [{ id: 'i1', name: 'Jakarta (renamed)', customPayload: '{"a":1}' }]);
    expect(m).toEqual({ fixedReply: true, centre: 'Jakarta Pusat', category: 'sales', customPayload: '{"a":1}' });
  });

  it('falls back to matching by name when the id is unknown', () => {
    const [m] = intentMetadataForSave(existing, [{ id: '1700000000000', name: 'Sapaan', customPayload: '' }]);
    expect(m).toEqual({ topic: 'greeting', customPayload: '' });
  });

  it('a new intent only gets customPayload', () => {
    const [m] = intentMetadataForSave(existing, [{ id: 'new', name: 'Jam Buka', customPayload: '{"action":"open_hours"}' }]);
    expect(m).toEqual({ customPayload: '{"action":"open_hours"}' });
  });

  it('keeps the existing customPayload when the request does not send one', () => {
    const [m] = intentMetadataForSave(existing, [{ id: 'i1', name: 'City Directory: Jakarta' }]);
    expect(m.customPayload).toBe('old');
  });

  it('does not let one existing intent be claimed twice (id match wins, name match only for unclaimed)', () => {
    const out = intentMetadataForSave(existing, [
      { id: 'i2', name: 'Sapaan', customPayload: '' },
      { id: 'tmp', name: 'Sapaan', customPayload: '' },
    ]);
    expect(out[0]).toEqual({ topic: 'greeting', customPayload: '' });
    expect(out[1]).toEqual({ customPayload: '' });
  });

  it('copes with intents without metadata and no existing intents', () => {
    expect(intentMetadataForSave([{ id: 'a', name: 'A', metadata: null }], [{ id: 'a', name: 'A', customPayload: 'p' }])).toEqual([{ customPayload: 'p' }]);
    expect(intentMetadataForSave(undefined, [{ name: 'B' }])).toEqual([{}]);
  });
});

// ---- POST /api/flows wiring ----

const prismaMock = vi.hoisted(() => ({
  flow: { findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
  intent: { deleteMany: vi.fn(), create: vi.fn() },
  $transaction: vi.fn(),
}));
const authMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }));
vi.mock('@/auth', () => ({ auth: authMock }));
vi.mock('@/lib/audit-logger', () => ({
  logAIAgentCreated: vi.fn(),
  logAIAgentUpdated: vi.fn(),
  logAIAgentDeleted: vi.fn(),
}));

import * as flows from '@/app/api/flows/route';

const post = (body: any) => flows.POST(new NextRequest('http://localhost/api/flows', { method: 'POST', body: JSON.stringify(body) }));

describe('POST /api/flows keeps metadata', () => {
  beforeEach(() => {
    Object.values(prismaMock).forEach((m: any) =>
      typeof m === 'function' ? m.mockReset() : Object.values(m).forEach((fn: any) => fn.mockReset())
    );
    authMock.mockReset();
    authMock.mockResolvedValue({ user: { id: 'u1', role: 'BUSINESS_PARTNER', tenantId: 'tA', email: 'p@example.test' } });
    prismaMock.flow.update.mockImplementation((a: any) => ({ op: 'update', ...a }));
    prismaMock.intent.deleteMany.mockImplementation((a: any) => ({ op: 'deleteMany', ...a }));
    prismaMock.intent.create.mockImplementation((a: any) => ({ op: 'create', ...a }));
    prismaMock.$transaction.mockResolvedValue([{ id: 'f1' }]);
  });

  it('update: merges canvas into the flow metadata and keeps intent metadata', async () => {
    prismaMock.flow.findUnique
      .mockResolvedValueOnce({
        tenantId: 'tA',
        metadata: { sourceHash: 'sha-uji-123', source: 'repo.json' },
        intents: [{ id: 'i1', name: 'City Directory: Jakarta', metadata: { fixedReply: true, centre: 'Jakarta Pusat', category: 'sales' } }],
      })
      .mockResolvedValueOnce({ id: 'f1', intents: [] });

    const res = await post({
      id: 'f1',
      name: 'Bot',
      config: {},
      metadata: { nodes: [{ id: 'q-i1' }], edges: [] },
      intents: [{ id: 'i1', name: 'City Directory: Jakarta', trainingPhrases: ['jakarta'], answerType: 'options', answer: 'x', options: 'A|a', customPayload: '' }],
    });
    expect(res.status).toBe(200);

    const update = prismaMock.flow.update.mock.calls[0][0];
    expect(update.data.metadata).toEqual({ sourceHash: 'sha-uji-123', source: 'repo.json', nodes: [{ id: 'q-i1' }], edges: [] });
    const created = prismaMock.intent.create.mock.calls[0][0];
    expect(created.data.metadata).toEqual({ fixedReply: true, centre: 'Jakarta Pusat', category: 'sales', customPayload: '' });
    expect(created.data.name).toBe('City Directory: Jakarta');
  });

  it('create: stores the canvas sent inside metadata', async () => {
    prismaMock.flow.create.mockResolvedValue({ id: 'new', intents: [] });
    prismaMock.flow.findUnique.mockResolvedValue({ id: 'new', intents: [] });
    prismaMock.intent.create.mockResolvedValue({});
    const res = await post({ name: 'Baru', metadata: { nodes: ['n'], edges: ['e'], sourceHash: 'client' }, intents: [{ name: 'A', customPayload: 'p' }] });
    expect(res.status).toBe(201);
    expect(prismaMock.flow.create.mock.calls[0][0].data.metadata).toEqual({ nodes: ['n'], edges: ['e'] });
    expect(prismaMock.intent.create.mock.calls[0][0].data.metadata).toEqual({ customPayload: 'p' });
  });
});
