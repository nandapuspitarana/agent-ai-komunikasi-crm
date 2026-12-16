/** Roles that may take over or close a conversation another agent handles (the inbox's "manage" roles). */
export function canTakeOverChats(role: string | null | undefined): boolean {
  return role === 'SUPER_ADMIN' || role === 'BUSINESS_PARTNER';
}

/** Whether a conversation is handled by someone other than this user (the viewer can only monitor it). */
export function isHandledByAnother(
  chat: { status: string; assignedAgentId?: string | null },
  userId: string | null | undefined
): boolean {
  return chat.status === 'agent' && !!chat.assignedAgentId && chat.assignedAgentId !== userId;
}
