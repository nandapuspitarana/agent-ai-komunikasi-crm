import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import bcrypt from 'bcryptjs';
import {
  logUserUpdated,
  logUserDeleted,
  logRoleChanged,
  logStatusChanged,
  getUserAuditLogs,
} from '@/lib/audit-logger';
import { canAccessAdminPanel } from '@/lib/auth-utils';
import { isEmailTaken, normalizeEmail } from '@/lib/login-email';

import { prisma } from '@/lib/prisma';

type Actor = { id: string; role: string; tenantId?: string | null };
type Target = { id: string; role: string; tenantId: string | null };

/**
 * Whether `actor` may act on the account `target`.
 *  - SUPER_ADMIN: anyone.
 *  - BUSINESS_PARTNER: only with a tenant of their own, and then only the AGENTs of that tenant, plus
 *    themselves when `allowSelf` (never another partner or an admin: a partner who could change another
 *    partner's email could take over that account through a password reset).
 *  - Everyone else: themselves when `allowSelf`.
 * Tenants are never compared when the actor has none, so a tenantless account cannot match tenantless rows.
 */
function canActOnUser(actor: Actor, target: Target, { allowSelf }: { allowSelf: boolean }): boolean {
  if (actor.role === 'SUPER_ADMIN') return true;
  if (actor.role === 'BUSINESS_PARTNER') {
    if (!actor.tenantId) return false;
    if (allowSelf && actor.id === target.id) return true;
    return target.role === 'AGENT' && target.tenantId === actor.tenantId;
  }
  return allowSelf && actor.id === target.id;
}

// GET /api/users/[id] - Get single user with audit logs
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();

    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const userId = (await params).id;

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
        updatedAt: true,
        tenantId: true,
        tenant: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    // Check access
    if (!canActOnUser(session.user, user, { allowSelf: true })) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // Get audit logs (only for Super Admin or own profile)
    let auditLogs: any[] = [];
    if (canAccessAdminPanel(session.user.role) || session.user.id === userId) {
      auditLogs = await getUserAuditLogs(userId, 50);
    }

    return NextResponse.json({ user, auditLogs });
  } catch (error) {
    console.error('Error fetching user:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// PUT /api/users/[id] - Update user
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();

    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const userId = (await params).id;

    const body = await request.json();
    const { name, role, tenantId, isActive, avatarUrl } = body;
    const email = normalizeEmail(body.email);

    // Get existing user
    const existingUser = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!existingUser) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    // Check access
    if (!canActOnUser(session.user, existingUser, { allowSelf: true })) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // Check if email is being changed and already exists
    // A case-only change of the user's own email is not a conflict.
    if (email && email !== existingUser.email.toLowerCase()) {
      if (await isEmailTaken(email, userId)) {
        return NextResponse.json(
          { error: 'Email already in use' },
          { status: 400 }
        );
      }
    }

    // Prepare update data
    const updateData: any = {};

    if (name) updateData.name = name;
    if (email) updateData.email = email;
    if (avatarUrl !== undefined) updateData.avatarUrl = avatarUrl;

    // Only Super Admin can change role and tenantId
    // Business Partner can only change isActive status of their agents (not their own account)
    if (session.user.role === 'SUPER_ADMIN') {
      if (role !== undefined) updateData.role = role;
      if (isActive !== undefined) updateData.isActive = isActive;
      if (tenantId !== undefined) updateData.tenantId = tenantId;
    } else if (session.user.role === 'BUSINESS_PARTNER' && existingUser.role === 'AGENT' && session.user.id !== userId) {
      if (isActive !== undefined) updateData.isActive = isActive;
    }

    // Update user
    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: updateData,
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        tenantId: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    // Log audit
    await logUserUpdated(
      userId,
      session.user.id,
      {
        name: existingUser.name,
        email: existingUser.email,
        role: existingUser.role,
        isActive: existingUser.isActive,
        tenantId: existingUser.tenantId,
      },
      {
        name: updatedUser.name,
        email: updatedUser.email,
        role: updatedUser.role,
        isActive: updatedUser.isActive,
        tenantId: updatedUser.tenantId,
      },
      request.headers.get('x-forwarded-for') || undefined,
      request.headers.get('user-agent') || undefined
    );

    // Log specific changes
    if (existingUser.role !== updatedUser.role) {
      await logRoleChanged(
        userId,
        session.user.id,
        existingUser.role,
        updatedUser.role,
        request.headers.get('x-forwarded-for') || undefined,
        request.headers.get('user-agent') || undefined
      );
    }

    if (existingUser.isActive !== updatedUser.isActive) {
      await logStatusChanged(
        userId,
        session.user.id,
        existingUser.isActive,
        updatedUser.isActive,
        request.headers.get('x-forwarded-for') || undefined,
        request.headers.get('user-agent') || undefined
      );
    }

    return NextResponse.json({ user: updatedUser });
  } catch (error) {
    console.error('Error updating user:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// DELETE /api/users/[id] - Delete user
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();

    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const userId = (await params).id;

    // Prevent self-deletion
    if (session.user.id === userId) {
      return NextResponse.json(
        { error: 'Cannot delete your own account' },
        { status: 400 }
      );
    }

    // Get user before deletion
    const user = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    // Check access: a Business Partner may only remove the agents of their own tenant (they can only
    // create agents, too); self-deletion was refused above.
    if (!canActOnUser(session.user, user, { allowSelf: false })) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // Delete user
    await prisma.user.delete({
      where: { id: userId },
    });

    // Log audit
    await logUserDeleted(
      userId,
      session.user.id,
      {
        email: user.email,
        name: user.name,
        role: user.role,
        tenantId: user.tenantId,
      },
      request.headers.get('x-forwarded-for') || undefined,
      request.headers.get('user-agent') || undefined
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting user:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
