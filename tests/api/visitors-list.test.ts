import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * GET /api/visitors: paging, the "Score > N" filter (strictly greater), tenant scoping,
 * and the drawer's Technology line formatting.
 */

const prismaMock = vi.hoisted(() => ({
  visitorProfile: { findMany: vi.fn(), count: vi.fn(), aggregate: vi.fn() },
}));
const authMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }));
vi.mock('@/auth', () => ({ auth: authMock }));

import { GET } from '@/app/api/visitors/route';
import { parseVisitorListParams, buildVisitorWhere, formatVisitorTechnology, VISITOR_PAGE_SIZE, VISITOR_MAX_PAGE_SIZE, VISITOR_MAX_PAGE } from '@/lib/visitor-list';

const get = (qs = '') => GET(new Request(`http://localhost/api/visitors${qs}`));

describe('parseVisitorListParams', () => {
  const parse = (qs: string) => parseVisitorListParams(new URLSearchParams(qs));

  it('defaults to page 1 of the default page size', () => {
    expect(parse('')).toMatchObject({ page: 1, limit: VISITOR_PAGE_SIZE, skip: 0, search: '', classification: '', minScore: 0 });
  });

  it('computes skip from page and limit', () => {
    expect(parse('page=3&limit=10')).toMatchObject({ page: 3, limit: 10, skip: 20 });
  });

  it('clamps nonsense paging input instead of passing NaN/negative values to the DB', () => {
    expect(parse('page=0&limit=-5')).toMatchObject({ page: 1, limit: 1, skip: 0 });
    expect(parse('page=abc&limit=xyz')).toMatchObject({ page: 1, limit: VISITOR_PAGE_SIZE, skip: 0 });
    expect(parse('limit=100000')).toMatchObject({ limit: VISITOR_MAX_PAGE_SIZE });
    expect(parse('limit=100').limit).toBe(100);
  });

  it('ignores a non-numeric minScore', () => {
    expect(parse('minScore=abc').minScore).toBe(0);
  });

  it('caps huge page numbers so skip stays a small 32-bit integer (Prisma would throw -> 500)', () => {
    const p = parse('page=99999999999999999999999&limit=100');
    expect(p.page).toBe(VISITOR_MAX_PAGE);
    expect(p.skip).toBe((VISITOR_MAX_PAGE - 1) * 100);
    expect(p.skip).toBeLessThan(2 ** 31);
    expect(parse(`page=${VISITOR_MAX_PAGE}`).page).toBe(VISITOR_MAX_PAGE);
  });

  it('clamps minScore to the 0..100 lead-score range', () => {
    expect(parse('minScore=99999999999999999999999').minScore).toBe(100);
    expect(parse('minScore=101').minScore).toBe(100);
    expect(parse('minScore=-7').minScore).toBe(0);
    expect(parse('minScore=90').minScore).toBe(90);
  });
});

describe('buildVisitorWhere', () => {
  it('"Score > N" means strictly greater than N', () => {
    expect(buildVisitorWhere('tA', { search: '', classification: '', minScore: 75 })).toEqual({
      tenantId: 'tA',
      leadScore: { gt: 75 },
    });
  });

  it('always scopes to the tenant and adds search/classification', () => {
    const where = buildVisitorWhere('tA', { search: 'budi', classification: 'hot_lead', minScore: 0 });
    expect(where.tenantId).toBe('tA');
    expect(where.leadClassification).toBe('hot_lead');
    expect(where.OR).toHaveLength(3);
    expect(where.leadScore).toBeUndefined();
  });
});

describe('GET /api/visitors', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authMock.mockResolvedValue({ user: { id: 'u1', tenantId: 'tA' } });
    prismaMock.visitorProfile.findMany.mockResolvedValue([]);
    prismaMock.visitorProfile.count.mockResolvedValue(0);
    prismaMock.visitorProfile.aggregate.mockResolvedValue({ _avg: { leadScore: null } });
  });

  it('401 without a session', async () => {
    authMock.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
  });

  it('minScore=75 queries leadScore > 75 (not >=)', async () => {
    await get('?minScore=75');
    const args = prismaMock.visitorProfile.findMany.mock.calls[0][0];
    expect(args.where).toEqual({ tenantId: 'tA', leadScore: { gt: 75 } });
  });

  it('pages: page=2 skips the first page and reports page/limit/total', async () => {
    prismaMock.visitorProfile.count.mockResolvedValue(26);
    const res = await get('?page=2');
    const args = prismaMock.visitorProfile.findMany.mock.calls[0][0];
    expect(args).toMatchObject({ skip: VISITOR_PAGE_SIZE, take: VISITOR_PAGE_SIZE, orderBy: [{ lastSeenAt: 'desc' }, { id: 'asc' }] });
    const body = await res.json();
    expect(body).toMatchObject({ page: 2, limit: VISITOR_PAGE_SIZE, total: 26 });
  });

  it('caps the page size', async () => {
    await get('?limit=5000');
    expect(prismaMock.visitorProfile.findMany.mock.calls[0][0].take).toBe(VISITOR_MAX_PAGE_SIZE);
  });
});

describe('formatVisitorTechnology', () => {
  it('shows "browser on os" when both are known', () => {
    expect(formatVisitorTechnology('Chrome', 'Windows', 'Unknown')).toBe('Chrome on Windows');
  });
  it('shows the one that is known', () => {
    expect(formatVisitorTechnology('Chrome', null, 'Unknown')).toBe('Chrome');
    expect(formatVisitorTechnology(undefined, 'iOS', 'Unknown')).toBe('iOS');
  });
  it('falls back to the unknown label, never a bare " on "', () => {
    expect(formatVisitorTechnology(null, null, 'Unknown')).toBe('Unknown');
    expect(formatVisitorTechnology('  ', '', 'Unknown')).toBe('Unknown');
  });
});
