import { describe, it, expect } from 'vitest';
import {
  confirmPendingMessage,
  dropPendingMessage,
  isNearBottom,
  mergeIncomingMessage,
  type InboxMessage,
} from '@/lib/inbox-state';

const msg = (id: string, text: string, sender = 'user', extra: Partial<InboxMessage> = {}): InboxMessage => ({
  id,
  text,
  sender,
  timestamp: '2026-12-16T10:00:00.000Z',
  ...extra,
});

describe('mergeIncomingMessage', () => {
  it('appends a new message', () => {
    expect(mergeIncomingMessage([msg('1', 'hi')], msg('2', 'there')).map((m) => m.id)).toEqual(['1', '2']);
  });

  it('ignores a message whose id is already in the thread', () => {
    const thread = [msg('1', 'hi')];
    expect(mergeIncomingMessage(thread, msg('1', 'hi'))).toBe(thread);
  });

  it('keeps two identical texts from the same sender (regression: "ok", "ok")', () => {
    const thread = mergeIncomingMessage([msg('1', 'ok')], msg('2', 'ok'));
    expect(thread.map((m) => m.id)).toEqual(['1', '2']);
  });

  it('replaces the optimistic copy with the realtime echo instead of duplicating it', () => {
    const thread = [msg('1', 'hi'), msg('temp-1', 'hello', 'agent', { pending: true })];
    const merged = mergeIncomingMessage(thread, msg('srv-9', 'hello', 'agent'));
    expect(merged.map((m) => m.id)).toEqual(['1', 'srv-9']);
    expect(merged[1].pending).toBe(false);
    expect(merged[1].key).toBe('temp-1');
  });

  it('does not treat a confirmed message as the echo target', () => {
    const thread = [msg('srv-1', 'hello', 'agent')];
    expect(mergeIncomingMessage(thread, msg('srv-2', 'hello', 'agent')).map((m) => m.id)).toEqual(['srv-1', 'srv-2']);
  });
});

describe('confirmPendingMessage', () => {
  it('gives the pending copy the server id', () => {
    const thread = [msg('temp-1', 'hello', 'agent', { pending: true })];
    const next = confirmPendingMessage(thread, 'temp-1', { id: 'srv-1' });
    expect(next).toEqual([{ ...thread[0], id: 'srv-1', key: 'temp-1', pending: false }]);
  });

  it('drops the pending copy when realtime already delivered the same id', () => {
    const thread = [msg('srv-1', 'hello', 'agent'), msg('temp-1', 'hello', 'agent', { pending: true })];
    expect(confirmPendingMessage(thread, 'temp-1', { id: 'srv-1' }).map((m) => m.id)).toEqual(['srv-1']);
  });

  it('still clears the pending flag when the server returns no id', () => {
    const thread = [msg('temp-1', 'hello', 'agent', { pending: true })];
    expect(confirmPendingMessage(thread, 'temp-1', null)[0]).toMatchObject({ id: 'temp-1', pending: false });
  });
});

describe('dropPendingMessage', () => {
  it('removes only the rejected optimistic message', () => {
    const thread = [msg('1', 'hi'), msg('temp-1', 'hello', 'agent', { pending: true })];
    expect(dropPendingMessage(thread, 'temp-1').map((m) => m.id)).toEqual(['1']);
  });
});

describe('isNearBottom', () => {
  it('is true at the bottom and within the threshold', () => {
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 600, clientHeight: 400 })).toBe(true);
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 530, clientHeight: 400 })).toBe(true);
  });

  it('is false when the reader scrolled up into history', () => {
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 200, clientHeight: 400 })).toBe(false);
  });
});
