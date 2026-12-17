import { NextResponse } from 'next/server';
import { auth } from '@/auth';

import { prisma } from '@/lib/prisma';
import { parseVisitorListParams, buildVisitorWhere } from '@/lib/visitor-list';

export async function GET(req: Request) {
  try {
    const session = await auth();
    if (!session || !session.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const tenantId = (session.user as any).tenantId;
    if (!tenantId) {
      return NextResponse.json({ error: 'Tenant ID required' }, { status: 400 });
    }

    const { searchParams } = new URL(req.url);
    const { page, limit, skip, search, classification, minScore } = parseVisitorListParams(searchParams);
    const where = buildVisitorWhere(tenantId, { search, classification, minScore });

    // Run query in parallel
    const [data, total] = await Promise.all([
      prisma.visitorProfile.findMany({
        where,
        // id breaks ties so pages never overlap or skip rows
        orderBy: [{ lastSeenAt: 'desc' }, { id: 'asc' }],
        skip,
        take: limit,
      }),
      prisma.visitorProfile.count({ where }),
    ]);

    // Calculate stats
    const [totalCount, hotLeadsCount, bookingReadyCount, scoreStats] = await Promise.all([
      prisma.visitorProfile.count({ where: { tenantId } }),
      prisma.visitorProfile.count({ where: { tenantId, leadClassification: 'hot_lead' } }),
      prisma.visitorProfile.count({ where: { tenantId, leadClassification: 'booking' } }),
      prisma.visitorProfile.aggregate({
        where: { tenantId, leadScore: { gt: 0 } },
        _avg: { leadScore: true }
      })
    ]);

    const stats = {
      total: totalCount,
      hot_leads: hotLeadsCount,
      booking_ready: bookingReadyCount,
      avg_score: Math.round(scoreStats._avg.leadScore || 0)
    };

    return NextResponse.json({
      data,
      total,
      page,
      limit,
      stats
    });
  } catch (error: any) {
    console.error('Error in GET /api/visitors:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
