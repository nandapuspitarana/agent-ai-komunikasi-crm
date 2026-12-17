// Pure helpers for the dashboard inbox: merging realtime messages into a thread
// and deciding whether the thread should follow new messages.

export interface InboxMessage {
  id: string;
  text: string;
  sender: string;
  timestamp: string;
  /** Optimistic message sent from this dashboard that the server has not confirmed yet. */
  pending?: boolean;
  /** Stable React key: the optimistic id survives the swap to the server id, so the bubble is not remounted. */
  key?: string;
}

/**
 * Add a message that arrived over realtime. Duplicates are recognised by id, so two
 * identical texts in a row ("ok", "ok") both stay. When it is the echo of a message this
 * dashboard sent optimistically, it replaces that pending copy instead of appearing twice.
 */
export function mergeIncomingMessage(messages: InboxMessage[], incoming: InboxMessage): InboxMessage[] {
  if (messages.some((m) => m.id === incoming.id)) return messages;
  const pendingIdx = messages.findIndex(
    (m) => m.pending && m.sender === incoming.sender && m.text === incoming.text
  );
  if (pendingIdx !== -1) {
    const next = messages.slice();
    const pending = messages[pendingIdx];
    next[pendingIdx] = { ...incoming, key: pending.key ?? pending.id, pending: false };
    return next;
  }
  return [...messages, incoming];
}

/**
 * The server confirmed an optimistic message. If realtime already delivered it (same id),
 * the pending copy is dropped; otherwise the pending copy takes the server's id.
 */
export function confirmPendingMessage(
  messages: InboxMessage[],
  tempId: string,
  confirmed: { id?: string; timestamp?: string } | null | undefined
): InboxMessage[] {
  const realId = confirmed?.id;
  if (realId && messages.some((m) => m.id === realId)) {
    return messages.filter((m) => m.id !== tempId);
  }
  return messages.map((m) =>
    m.id === tempId
      ? { ...m, key: m.key ?? m.id, id: realId || m.id, timestamp: confirmed?.timestamp || m.timestamp, pending: false }
      : m
  );
}

/** Remove an optimistic message the server rejected. */
export function dropPendingMessage(messages: InboxMessage[], tempId: string): InboxMessage[] {
  return messages.filter((m) => m.id !== tempId);
}

/** Distance from the bottom (px) under which the reader counts as "at the latest message". */
export const STICK_TO_BOTTOM_THRESHOLD = 80;

export function isNearBottom(
  el: { scrollHeight: number; scrollTop: number; clientHeight: number },
  threshold: number = STICK_TO_BOTTOM_THRESHOLD
): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= threshold;
}
