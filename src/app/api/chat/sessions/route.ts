import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';

import { prisma } from '@/lib/prisma';
import { messagePreview } from '@/lib/message-preview';
import { toInboxSender } from '@/lib/inbox-sender';

export async function GET(req: NextRequest) {
  try {
    const session = await auth();

    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Super admins can see all tenant chats, others see only their tenant's chats
    const whereClause = session.user.role === 'SUPER_ADMIN'
      ? {}
      : { tenantId: session.user.tenantId || 'default-tenant' };

    // Fetch active chat sessions
    const chatSessions = await prisma.chatSession.findMany({
      where: {
        ...whereClause,
        status: {
          in: ['bot', 'agent', 'queue'] // Active statuses
        }
      },
      include: {
        messages: {
          orderBy: {
            createdAt: 'asc'
          }
        }
      },
      orderBy: {
        createdAt: 'desc'
      }
    });

    // Fetch user names for assigned agents
    // (also the agents who set a conversation category, in the same query)
    const userIds = Array.from(new Set(
      chatSessions.flatMap(s => [s.assignedAgentId, s.categorySetById]).filter(Boolean) as string[]
    ));
    const agents = await prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, name: true }
    });
    const agentMap = new Map(agents.map(a => [a.id, a.name]));

    // Format the response for the frontend
    const formattedSessions = chatSessions.map(session => {
      const lastMessage = session.messages[session.messages.length - 1];
      return {
        id: session.id,
        contactId: session.contactId,
        channel: session.channel,
        status: session.status,
        assignedAgentId: session.assignedAgentId,
        assignedAgentName: session.assignedAgentId ? agentMap.get(session.assignedAgentId) || 'Unknown Agent' : null,
        category: session.category ?? null,
        suggestedCategory: session.suggestedCategory ?? null,
        categorySetByName: session.categorySetById ? agentMap.get(session.categorySetById) ?? null : null,
        createdAt: session.createdAt,
        messages: session.messages.map(msg => ({
          id: msg.id,
          text: msg.content,
          sender: toInboxSender(msg.senderType),
          timestamp: msg.createdAt
        })),
        preview: lastMessage ? messagePreview(lastMessage.content) : 'No messages yet',
        time: session.createdAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };
    });

    return NextResponse.json(formattedSessions);
  } catch (error) {
    console.error('Error fetching chat sessions:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}