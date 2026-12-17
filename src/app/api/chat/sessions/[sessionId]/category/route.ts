import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser, canAccessTenant, notFound } from '@/lib/api-guard';
import { isConversationCategory } from '@/lib/conversation-category';

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> }
) {
  try {
    const guard = await requireUser();
    if (!guard.ok) return guard.response;
    const { user } = guard;

    const { sessionId } = await params;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    const category = (body as { category?: unknown } | null)?.category;
    if (category !== null && !isConversationCategory(category)) {
      return NextResponse.json({ error: 'Invalid category' }, { status: 400 });
    }

    const chatSession = await prisma.chatSession.findUnique({
      where: { id: sessionId },
      select: { id: true, tenantId: true },
    });
    if (!chatSession || !canAccessTenant(user, chatSession.tenantId)) {
      return notFound('Session not found');
    }

    const updated = await prisma.chatSession.update({
      where: { id: sessionId },
      data: {
        category,
        categorySetById: user.id,
        categorySetAt: new Date(),
      },
      select: { id: true, category: true, categorySetById: true, categorySetAt: true },
    });

    // The category is already saved; a failed name lookup must not turn this into a 500.
    let setterName: string | null = null;
    try {
      const setter = await prisma.user.findUnique({
        where: { id: user.id as string },
        select: { name: true },
      });
      setterName = setter?.name ?? null;
    } catch (lookupError) {
      console.error('Error looking up category setter name:', lookupError);
    }

    return NextResponse.json({
      id: updated.id,
      category: updated.category,
      categorySetById: updated.categorySetById,
      categorySetByName: setterName,
      categorySetAt: updated.categorySetAt,
    });
  } catch (error) {
    console.error('Error updating conversation category:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
