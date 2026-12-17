import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ prisma: {} }));

import { planLimitsFor } from '@/middleware/usage';

describe('planLimitsFor', () => {
  it('gives the free limits for free, empty and unknown plans', () => {
    const free = planLimitsFor('free');
    expect(free.messages_per_month).toBe(100);
    expect(planLimitsFor(null)).toEqual(free);
    expect(planLimitsFor(undefined)).toEqual(free);
    expect(planLimitsFor('')).toEqual(free);
    expect(planLimitsFor('gold')).toEqual(free);
  });

  it("maps the product plan 'pro' (and legacy 'premium') to the professional limits", () => {
    const pro = planLimitsFor('pro');
    expect(pro).toBeDefined();
    expect(pro.messages_per_month).toBe(100000);
    expect(planLimitsFor('premium')).toEqual(pro);
    expect(planLimitsFor('professional')).toEqual(pro);
    expect(planLimitsFor(' PRO ')).toEqual(pro);
  });

  it('keeps the starter and enterprise tables', () => {
    expect(planLimitsFor('starter').messages_per_month).toBe(10000);
    expect(planLimitsFor('enterprise').messages_per_month).toBe(Infinity);
  });
});
