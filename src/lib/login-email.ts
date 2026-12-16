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
