export type InboxSender = 'user' | 'agent' | 'bot' | 'system';

/**
 * How the inbox shows a stored message's senderType. Flow replies are bot replies; anything
 * unknown is shown as an agent message.
 */
export function toInboxSender(senderType: string): InboxSender {
  switch (senderType) {
    case 'user':
    case 'bot':
    case 'system':
      return senderType;
    case 'flow':
      return 'bot';
    default:
      return 'agent';
  }
}
