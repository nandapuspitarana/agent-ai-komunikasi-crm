import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * Agent builder chat preview (POST /api/agent/test-chat) with the AI offline. chatWithAgent does not throw
 * when the proxy is unreachable: it returns intent 'offline_fallback'. The preview must then behave like the
 * widget: a matched intent answers with its own response, otherwise the agent's configured defaultResponse.
 */

const prismaMock = vi.hoisted(() => ({ flow: { findUnique: vi.fn() } }));
const authMock = vi.hoisted(() => vi.fn());
const chatMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }));
vi.mock('@/auth', () => ({ auth: authMock }));
vi.mock('@/lib/ai-agent', () => ({ chatWithAgent: chatMock }));

import { POST } from '@/app/api/agent/test-chat/route';

const OFFLINE = { session_id: 's', reply: 'Maaf, sistem AI kami sedang tidak tersedia.', intent: 'offline_fallback', sources: null };

const flow = (config: any = {}) => ({
  id: 'f1',
  tenantId: 'tA',
  config,
  intents: [
    { name: 'Sapaan', trainingPhrases: ['halo'], response: 'Halo juga! Ada yang bisa dibantu?', responseType: 'text', options: '' },
    { name: 'Bantuan', trainingPhrases: ['bantuan'], response: 'Saya hubungkan.', responseType: 'handoff', options: '' },
  ],
});

const ask = async (message: string, extra: any = {}) =>
  (await POST(new NextRequest('http://localhost/api/agent/test-chat', { method: 'POST', body: JSON.stringify({ flowId: 'f1', message, ...extra }) }))).json();

beforeEach(() => {
  prismaMock.flow.findUnique.mockReset();
  authMock.mockReset();
  chatMock.mockReset();
  authMock.mockResolvedValue({ user: { id: 'u1', role: 'BUSINESS_PARTNER', tenantId: 'tA' } });
});

describe('test-chat with the AI offline (offline_fallback reply)', () => {
  it('free text answers with the configured defaultResponse', async () => {
    prismaMock.flow.findUnique.mockResolvedValue(flow({ defaultResponse: 'Fallback builder: AI tidak tersedia', defaultResponseType: 'text' }));
    chatMock.mockResolvedValue(OFFLINE);
    const json = await ask('ceritakan sejarah perusahaan anda');
    expect(json).toMatchObject({ reply: 'Fallback builder: AI tidak tersedia', intent: 'offline', type: 'text' });
  });

  it('free text without a configured fallback keeps the generic offline notice', async () => {
    prismaMock.flow.findUnique.mockResolvedValue(flow());
    chatMock.mockResolvedValue(OFFLINE);
    const json = await ask('ceritakan sejarah perusahaan anda');
    expect(json.intent).toBe('offline');
    expect(json.reply).toMatch(/offline|tidak tersedia/i);
  });

  it('a matched text intent answers with its own response', async () => {
    prismaMock.flow.findUnique.mockResolvedValue(flow({ defaultResponse: 'Fallback builder' }));
    chatMock.mockResolvedValue(OFFLINE);
    const json = await ask('halo');
    expect(json).toMatchObject({ reply: 'Halo juga! Ada yang bisa dibantu?', intent: 'Sapaan', type: 'text' });
  });

  it('a matched handoff intent keeps the handoff marker', async () => {
    prismaMock.flow.findUnique.mockResolvedValue(flow());
    chatMock.mockResolvedValue(OFFLINE);
    const json = await ask('bantuan');
    expect(json.reply).toBe('Saya hubungkan. [HANDOFF_REQUESTED]');
    expect(json.intent).toBe('Bantuan');
  });

  it('an empty AI reply is treated as offline too', async () => {
    prismaMock.flow.findUnique.mockResolvedValue(flow({ defaultResponse: 'Fallback builder' }));
    chatMock.mockResolvedValue({ reply: '', intent: '' });
    expect((await ask('apa kabar dunia')).reply).toBe('Fallback builder');
  });
});

describe('test-chat when chatWithAgent throws', () => {
  it('a matched text intent answers with its own response', async () => {
    prismaMock.flow.findUnique.mockResolvedValue(flow({ defaultResponse: 'Fallback builder' }));
    chatMock.mockRejectedValue(new Error('boom'));
    expect((await ask('halo')).reply).toBe('Halo juga! Ada yang bisa dibantu?');
  });

  it('free text answers with the configured defaultResponse', async () => {
    prismaMock.flow.findUnique.mockResolvedValue(flow({ defaultResponse: 'Fallback builder', defaultResponseType: 'options', defaultResponseOptions: 'A|a' }));
    chatMock.mockRejectedValue(new Error('boom'));
    expect(await ask('apa kabar dunia')).toMatchObject({ reply: 'Fallback builder', intent: 'offline', type: 'options', options: 'A|a' });
  });
});

describe('test-chat with the AI online', () => {
  it('returns the AI reply for a matched text intent', async () => {
    prismaMock.flow.findUnique.mockResolvedValue(flow());
    chatMock.mockResolvedValue({ reply: 'Halo! Senang bertemu.', intent: 'greet', sources: [{ id: 'd' }] });
    expect(await ask('halo')).toMatchObject({ reply: 'Halo! Senang bertemu.', intent: 'Sapaan', type: 'text', sources: [{ id: 'd' }] });
  });

  it('returns the AI reply and intent for free text', async () => {
    prismaMock.flow.findUnique.mockResolvedValue(flow());
    chatMock.mockResolvedValue({ reply: 'Sejarah kami...', intent: 'history', sources: [] });
    expect(await ask('ceritakan sejarah')).toMatchObject({ reply: 'Sejarah kami...', intent: 'history', type: 'text' });
  });
});
