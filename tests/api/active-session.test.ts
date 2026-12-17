import { describe, it, expect, vi } from 'vitest';
import { keepSessionIfActive } from '@/lib/active-session';

const token = { id: 'u1', role: 'AGENT', tenantId: 't1', email: 'a@b.c' } as any;

describe('keepSessionIfActive', () => {
  it('keeps the token of an active user', async () => {
    const find = vi.fn().mockResolvedValue({ isActive: true, role: 'AGENT', tenantId: 't1' });
    await expect(keepSessionIfActive(token, find)).resolves.toEqual(token);
    expect(find).toHaveBeenCalledWith('u1');
  });

  it('copies the current role onto the token (a demotion takes effect without re-login)', async () => {
    const bp = { ...token, role: 'BUSINESS_PARTNER' };
    const out = await keepSessionIfActive(bp, async () => ({ isActive: true, role: 'AGENT', tenantId: 't1' }));
    expect(out).toMatchObject({ id: 'u1', email: 'a@b.c', role: 'AGENT', tenantId: 't1' });
  });

  it('copies the current tenant onto the token (a tenant move takes effect immediately)', async () => {
    const out = await keepSessionIfActive(token, async () => ({ isActive: true, role: 'AGENT', tenantId: 't2' }));
    expect(out?.tenantId).toBe('t2');
  });

  it('clears the tenant on the token when the user no longer has one', async () => {
    const out = await keepSessionIfActive(token, async () => ({ isActive: true, role: 'SUPER_ADMIN', tenantId: null }));
    expect(out).toMatchObject({ role: 'SUPER_ADMIN', tenantId: null });
  });

  it('ends the session of a deactivated user', async () => {
    await expect(
      keepSessionIfActive(token, async () => ({ isActive: false, role: 'AGENT', tenantId: 't1' }))
    ).resolves.toBeNull();
  });

  it('ends the session of a deleted user', async () => {
    await expect(keepSessionIfActive(token, async () => null)).resolves.toBeNull();
  });

  it('ends a session whose token has no user id, without a lookup', async () => {
    const find = vi.fn();
    await expect(keepSessionIfActive({ role: 'AGENT' } as any, find)).resolves.toBeNull();
    expect(find).not.toHaveBeenCalled();
  });

  it('keeps the token unchanged when the lookup itself fails (a DB blip must not sign everyone out)', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const before = { ...token };
    await expect(keepSessionIfActive(token, async () => { throw new Error('db down'); })).resolves.toEqual(before);
    err.mockRestore();
  });
});
