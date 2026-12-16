import { NextRequest, NextResponse } from 'next/server';
import { requireUser, ROLES_MANAGE, type AppRole, type SessionUser } from '@/lib/api-guard';
import { redactTenantSecrets } from '@/lib/tenant-secrets';

import { prisma } from '@/lib/prisma';

/** The tenant the user works on; SUPER_ADMIN without a tenant falls back to the first tenant. */
async function resolveTenantId(user: SessionUser): Promise<string | null> {
  let tenantId = (user as any).tenantId as string | null | undefined;
  if (!tenantId && user.role === 'SUPER_ADMIN') {
    const firstTenant = await prisma.tenant.findFirst();
    tenantId = firstTenant?.id || null;
  }
  return tenantId || null;
}

export async function GET(req: NextRequest) {
  try {
    const guard = await requireUser({ requireTenant: false });
    if (!guard.ok) return guard.response;
    const user = guard.user;

    const tenantId = await resolveTenantId(user);

    if (!tenantId) {
      return NextResponse.json({ error: 'Unauthorized: No tenant assigned' }, { status: 401 });
    }

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      include: {
        handoffAgent: {
          select: {
            id: true,
            name: true,
            email: true,
          }
        },
        flows: {
          select: {
            id: true,
            name: true,
          }
        }
      }
    });

    if (!tenant) {
      return NextResponse.json({ error: 'Tenant not found' }, { status: 404 });
    }

    // Mail credentials (SMTP / Gmail passwords, Azure client secret) only go to users who manage the settings.
    const canManage = ROLES_MANAGE.includes(user.role as AppRole);
    return NextResponse.json({ tenant: canManage ? tenant : redactTenantSecrets(tenant) });
  } catch (error: any) {
    console.error('[Tenant GET Error]', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    // Only the tenant's BUSINESS_PARTNER (own tenant) or a SUPER_ADMIN may change tenant settings.
    const guard = await requireUser({ roles: ROLES_MANAGE, requireTenant: false });
    if (!guard.ok) return guard.response;

    const tenantId = await resolveTenantId(guard.user);

    if (!tenantId) {
      return NextResponse.json({ error: 'Unauthorized: No tenant assigned' }, { status: 401 });
    }

    const body = await req.json();
    const {
      name,
      aiSystemPrompt,
      humanHandoffEnabled,
      fallbackEmail,
      handoffAgentId,
      activeFlowId,
      themeBrandColor,
      themeUserBubbleColor,
      themeBotBubbleColor,
      themeBrandLogo,
      botAvatarUrl,
      widgetPosition,
      widgetIconUrl,
      visitorConfig,
    } = body;

    const updatedTenant = await prisma.tenant.update({
      where: { id: tenantId },
      data: {
        name,
        aiSystemPrompt,
        ...(humanHandoffEnabled !== undefined && { humanHandoffEnabled }),
        ...(fallbackEmail !== undefined && { fallbackEmail }),
        handoffAgentId,
        activeFlowId,
        themeBrandColor,
        themeUserBubbleColor,
        themeBotBubbleColor,
        themeBrandLogo,
        botAvatarUrl,
        widgetPosition,
        widgetIconUrl,
        ...(visitorConfig !== undefined && { visitorConfig }),
      },
    });

    return NextResponse.json({ tenant: updatedTenant });
  } catch (error: any) {
    console.error('[Tenant PUT Error]', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
