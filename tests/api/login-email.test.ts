import { describe, it, expect, vi, beforeEach } from 'vitest';

const prismaMock = vi.hoisted(() => ({ user: { findMany: vi.fn() } }));
vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }));

import { findUserByLoginEmail } from '@/lib/login-email';

const user = (email: string, id = email) => ({ id, email });

beforeEach(() => prismaMock.user.findMany.mockReset());

describe('findUserByLoginEmail', () => {
  it('finds a lowercase account when the email is typed in mixed case with spaces', async () => {
    prismaMock.user.findMany.mockResolvedValue([user('budi@acme.co.id')]);
    const found = await findUserByLoginEmail('  Budi@Acme.co.id ');
    expect(found?.email).toBe('budi@acme.co.id');
    expect(prismaMock.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { email: { equals: 'Budi@Acme.co.id', mode: 'insensitive' } },
        take: 2,
      })
    );
  });

  it('finds a mixed-case account when the email is typed in lowercase', async () => {
    prismaMock.user.findMany.mockResolvedValue([user('Budi@Acme.co.id')]);
    expect((await findUserByLoginEmail('budi@acme.co.id'))?.email).toBe('Budi@Acme.co.id');
  });

  it('prefers the exact match when two accounts differ only by case', async () => {
    prismaMock.user.findMany.mockResolvedValue([user('Budi@acme.com', 'u1'), user('budi@acme.com', 'u2')]);
    expect((await findUserByLoginEmail('budi@acme.com'))?.id).toBe('u2');
  });

  it('refuses an ambiguous match (two case variants, neither typed exactly)', async () => {
    prismaMock.user.findMany.mockResolvedValue([user('Budi@acme.com', 'u1'), user('budi@ACME.com', 'u2')]);
    expect(await findUserByLoginEmail('BUDI@acme.com')).toBeNull();
  });

  it('returns null when nothing matches', async () => {
    prismaMock.user.findMany.mockResolvedValue([]);
    expect(await findUserByLoginEmail('nobody@x.test')).toBeNull();
  });

  it.each([[''], ['   '], [undefined], [42]])('returns null without querying for %p', async (input) => {
    expect(await findUserByLoginEmail(input as unknown as string)).toBeNull();
    expect(prismaMock.user.findMany).not.toHaveBeenCalled();
  });
});
