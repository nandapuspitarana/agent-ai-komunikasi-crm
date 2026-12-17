import { prisma } from '@/lib/prisma';
import type { ConversationCategory } from '@/lib/conversation-category';

/**
 * Stores an automatic team-category suggestion on a chat session.
 *
 * Only sessions whose `category` is still null are touched, so a category an agent
 * has already chosen is never overwritten. Best-effort: errors are logged and
 * swallowed so a failed suggestion can never fail the widget reply.
 */
export async function recordSuggestedCategory(
  sessionId: string,
  suggestion: ConversationCategory | null,
): Promise<void> {
  if (!suggestion) return;
  try {
    await prisma.chatSession.updateMany({
      // No-op writes are skipped: only touch the row when the suggestion actually changes.
      // The null case is spelled out because SQL `<>` excludes NULL rows.
      where: {
        id: sessionId,
        category: null,
        OR: [{ suggestedCategory: null }, { suggestedCategory: { not: suggestion } }],
      },
      data: { suggestedCategory: suggestion },
    });
  } catch (err) {
    console.error('[Conversation Category] Failed to record suggested category:', err);
  }
}
