import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';

import { prisma } from '@/lib/prisma';
import { canTakeOverChats } from '@/lib/inbox-permissions';

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user?.id || !session?.user?.tenantId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const sessionId = (await params).sessionId;
    const tenantId = session.user.tenantId;
    const userId = session.user.id;

    // Check if session exists and belongs to the agent's tenant
    const chatSession = await prisma.chatSession.findUnique({
      where: { id: sessionId },
    });

    if (!chatSession || chatSession.tenantId !== tenantId) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }

    // Already handled by the caller: nothing to change, no second "joined" notice.
    if (chatSession.status === 'agent' && chatSession.assignedAgentId === userId) {
      return NextResponse.json({ success: true, status: 'agent', assignedAgentId: userId });
    }

    // An agent may only take a session nobody handles yet; taking one over from another agent is a
    // transfer, which is for partners and admins. The condition is part of the update, so two agents
    // claiming the same waiting session at once cannot both win.
    const where = canTakeOverChats(session.user.role)
      ? { id: sessionId, tenantId }
      : {
          id: sessionId,
          tenantId,
          OR: [{ status: { not: 'agent' } }, { assignedAgentId: null }, { assignedAgentId: userId }],
        };
    const { count } = await prisma.chatSession.updateMany({
      where,
      data: { status: 'agent', assignedAgentId: userId },
    });
    if (count === 0) {
      return NextResponse.json({ error: 'This chat is handled by another agent.' }, { status: 409 });
    }

    // Fetch agent's real name from the database
    const agentUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { name: true }
    });
    const agentName = agentUser?.name || session.user.name || 'Agent';

    // Create system message about agent joining
    await prisma.message.create({
      data: {
        sessionId,
        senderType: 'system',
        content: `Agen ${agentName} bergabung ke percakapan.`,
      },
    });

    // Supabase Realtime notifies the widget and the inbox.

    return NextResponse.json({
      success: true,
      status: 'agent',
      assignedAgentId: userId,
    });
  } catch (error) {
    console.error('Error claiming chat session:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
