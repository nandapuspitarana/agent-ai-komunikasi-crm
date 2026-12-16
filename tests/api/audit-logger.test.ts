import { describe, it, expect, vi, beforeEach } from 'vitest';

const prismaMock = vi.hoisted(() => ({ auditLog: { create: vi.fn() } }));
vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }));

import { logUserDeleted } from '@/lib/audit-logger';

describe('logUserDeleted', () => {
  beforeEach(() => prismaMock.auditLog.create.mockReset().mockResolvedValue({ id: 'a1' }));

  // The user row is already gone when the deletion is logged: AuditLog.userId is a foreign key to User,
  // so it must stay empty; the removed account is identified by entityId and the old values.
  it('does not point userId at the deleted account', async () => {
    await logUserDeleted('u-gone', 'u-admin', { email: 'gone@x.test', role: 'AGENT' });
    const data = prismaMock.auditLog.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      action: 'USER_DELETED',
      performedById: 'u-admin',
      entityType: 'User',
      entityId: 'u-gone',
      changes: { old: { email: 'gone@x.test', role: 'AGENT' } },
    });
    expect(data.userId).toBeUndefined();
  });
});
