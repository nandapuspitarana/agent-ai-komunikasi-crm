import { test, expect } from '@playwright/test';
import { USERS, apiLogin, sqlInt } from './helpers';

// Harness check: the local DB is seeded, the server is up, and every seeded account can sign in.
test('harness: seeded accounts sign in and land on the dashboard shell', async ({ page }) => {
  expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_Tenant"`)).toBeGreaterThanOrEqual(4);
  for (const email of [USERS.superAdmin, USERS.auth.partner, USERS.inbox.agent1, USERS.ops.partner, USERS.build.partner]) {
    await page.context().clearCookies();
    const session = await apiLogin(page, email);
    expect(session.user.email).toBe(email);
  }
  await page.goto('/en/inbox');
  await expect(page.getByRole('navigation').first()).toBeVisible();
});
