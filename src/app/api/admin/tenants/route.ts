import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { requireUser } from '@/lib/api-guard';
import { prisma } from '@/lib/prisma';
import { logUserCreated } from '@/lib/audit-logger';
import { parseNewTenantInput } from '@/lib/admin-tenant-input';

export const dynamic = 'force-dynamic';

const invalidInput = (field: string) =>
  NextResponse.json({ error: 'Invalid input', code: 'INVALID_INPUT', field }, { status: 400 });

const emailTaken = () =>
  NextResponse.json(
    { error: 'Email is already registered', code: 'EMAIL_TAKEN', field: 'email' },
    { status: 409 }
  );

const isUniqueViolation = (error: unknown) =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';

/** Super Admin creates a tenant together with its Business Partner owner, atomically. */
export async function POST(request: NextRequest) {
  const guard = await requireUser({ roles: ['SUPER_ADMIN'], requireTenant: false });
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return invalidInput('body');
  }

  const parsed = parseNewTenantInput(body);
  if (!parsed.ok) return invalidInput(parsed.field);
  const { tenantName, subscription, aiEnabled, owner } = parsed.value;

  try {
    // Login matches email case-sensitively, so legacy mixed-case rows must also block a lowercased duplicate.
    const existing = await prisma.user.findFirst({
      where: { email: { equals: owner.email, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existing) {
      return emailTaken();
    }

    const passwordHash = await bcrypt.hash(owner.password, 10);

    const { tenant, user } = await prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: { name: tenantName, subscription, aiEnabled },
      });
      const user = await tx.user.create({
        data: {
          email: owner.email,
          password: passwordHash,
          name: owner.name,
          role: 'BUSINESS_PARTNER',
          tenantId: tenant.id,
          isActive: true,
        },
      });
      return { tenant, user };
    });

    try {
      await logUserCreated(
        user.id,
        guard.user.id,
        { email: owner.email, name: owner.name, role: 'BUSINESS_PARTNER', tenantId: tenant.id, isActive: true },
        request.headers.get('x-forwarded-for') || undefined,
        request.headers.get('user-agent') || undefined
      );
    } catch (auditError) {
      console.error('[admin/tenants] audit log failed', auditError);
    }

    return NextResponse.json(
      {
        tenant: {
          id: tenant.id,
          name: tenant.name,
          subscription: tenant.subscription,
          aiEnabled: tenant.aiEnabled,
        },
        owner: { id: user.id, name: user.name, email: user.email },
      },
      { status: 201 }
    );
  } catch (error) {
    if (isUniqueViolation(error)) return emailTaken();
    console.error('[admin/tenants] create failed', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
