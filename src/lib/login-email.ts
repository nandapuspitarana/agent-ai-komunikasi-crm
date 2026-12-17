import { prisma } from '@/lib/prisma';

/**
 * Finds the account for an email typed at login or password reset, ignoring case and
 * surrounding spaces. Emails are stored as they were entered (older accounts may be mixed
 * case), so an exact lookup locks people out when they type a different case.
 *
 * If two accounts differ only by case, the one typed exactly wins; when neither is typed
 * exactly the match is ambiguous and nothing is returned.
 */
export async function findUserByLoginEmail(email: unknown) {
  if (typeof email !== 'string') return null;
  const typed = email.trim();
  if (!typed) return null;

  const matches = await prisma.user.findMany({
    where: { email: { equals: typed, mode: 'insensitive' } },
    take: 2,
  });

  if (matches.length <= 1) return matches[0] ?? null;
  return matches.find((u) => u.email === typed) ?? null;
}

/** The form an email is stored in: trimmed and lowercased. Null for a non-string or blank value. */
export function normalizeEmail(email: unknown): string | null {
  if (typeof email !== 'string') return null;
  const normalized = email.trim().toLowerCase();
  return normalized || null;
}

/** Whether another account already uses this email, ignoring case. */
export async function isEmailTaken(email: string, exceptUserId?: string): Promise<boolean> {
  const where = exceptUserId
    ? { email: { equals: email, mode: 'insensitive' as const }, id: { not: exceptUserId } }
    : { email: { equals: email, mode: 'insensitive' as const } };
  return (await prisma.user.findFirst({ where, select: { id: true } })) !== null;
}
