import { test as base, expect } from '@playwright/test';

// The seed (seed.sql) and the stub fixtures (fixtures/*.json) are fixed in November 2026.
// "This month" / "Last month" must keep meaning November / October 2026 whenever the suite runs:
// - server: env.sh sets BILLING_E2E_NOW to this instant (read by billingNow() in src/lib/admin-billing.ts);
// - browser: every page gets a fixed Date.now() / new Date() (timers keep running).
export const E2E_NOW = process.env.BILLING_E2E_NOW || '2026-11-20T10:00:00+07:00';

export const test = base.extend<{ frozenClock: void }>({
  frozenClock: [
    async ({ page }, use) => {
      await page.clock.setFixedTime(new Date(E2E_NOW));
      await use();
    },
    { auto: true },
  ],
});

export { expect };
