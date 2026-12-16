/**
 * Query parsing for GET /api/visitors and small display helpers for the Visitors page.
 */

export const VISITOR_PAGE_SIZE = 20;
export const VISITOR_MAX_PAGE_SIZE = 100;
/** Highest page number accepted: keeps `skip` far below the 32-bit limit Prisma enforces (else a 500). */
export const VISITOR_MAX_PAGE = 1_000_000;
/** Lead scores are 0..100; a larger minScore would only overflow the Int column filter. */
export const VISITOR_MAX_SCORE = 100;

export interface VisitorListParams {
  page: number;
  limit: number;
  skip: number;
  search: string;
  classification: string;
  /** Only visitors whose lead score is strictly greater than this ("Score > N"). 0 = no filter. */
  minScore: number;
}

const toInt = (value: string | null, fallback: number) => {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
};

export function parseVisitorListParams(searchParams: URLSearchParams): VisitorListParams {
  const page = Math.min(VISITOR_MAX_PAGE, Math.max(1, toInt(searchParams.get('page'), 1)));
  const limit = Math.min(VISITOR_MAX_PAGE_SIZE, Math.max(1, toInt(searchParams.get('limit'), VISITOR_PAGE_SIZE)));
  return {
    page,
    limit,
    skip: (page - 1) * limit,
    search: searchParams.get('search') || '',
    classification: searchParams.get('classification') || '',
    minScore: Math.min(VISITOR_MAX_SCORE, Math.max(0, toInt(searchParams.get('minScore'), 0))),
  };
}

export function buildVisitorWhere(
  tenantId: string,
  { search, classification, minScore }: Pick<VisitorListParams, 'search' | 'classification' | 'minScore'>
) {
  const where: Record<string, any> = { tenantId };
  if (search) {
    where.OR = [
      { name: { contains: search, mode: 'insensitive' } },
      { email: { contains: search, mode: 'insensitive' } },
      { phone: { contains: search, mode: 'insensitive' } },
    ];
  }
  if (classification) where.leadClassification = classification;
  // The UI labels these options "Score > 50/75/90": strictly greater than.
  if (minScore > 0) where.leadScore = { gt: minScore };
  return where;
}

/** "Chrome on Windows", or whichever part is known, or the unknown label. */
export function formatVisitorTechnology(
  browserName: string | null | undefined,
  os: string | null | undefined,
  unknownLabel: string
): string {
  const browser = browserName?.trim();
  const system = os?.trim();
  if (browser && system) return `${browser} on ${system}`;
  return browser || system || unknownLabel;
}
