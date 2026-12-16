import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { PASSWORD, USERS, apiLogin, dictionary, sql } from './helpers';

// Login page (src/app/[lang]/login/page.tsx), credentials provider (src/auth.ts), logout through the
// user menu (src/components/UserMenu.tsx). Seed: seed/10-auth.sql (re-applied before this file runs).

const en = dictionary('en');
// The login page is not localized: its strings are hard-coded (src/app/[lang]/login/page.tsx:35,99,135).
const LOGIN_ERROR = 'Email atau password salah';

function applyAuthSeed() {
  execFileSync('docker', ['exec', '-i', 'billing-e2e-pg', 'psql', '-U', 'postgres', '-d', 'crm_app_e2e', '-v', 'ON_ERROR_STOP=1', '-q'], {
    input: fs.readFileSync(path.join(__dirname, 'seed', '10-auth.sql')),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

async function sessionUser(page: Page) {
  const res = await page.context().request.get('/api/auth/session');
  const body = await res.json().catch(() => null);
  return body?.user ?? null;
}

/** Fill and submit the login form. Waits for hydration first so the form is handled by React, not a native GET. */
async function submitLogin(page: Page, email: string, password: string) {
  await page.goto('/en/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test.beforeAll(() => applyAuthSeed());
test.beforeEach(async ({ page }) => {
  await page.context().clearCookies();
});

test.describe('login form', () => {
  test('valid credentials sign in through the form and land on the inbox', async ({ page }) => {
    await submitLogin(page, USERS.auth.partner, PASSWORD);

    await expect(page).toHaveURL(/\/en\/inbox(\?|$)/);
    await expect(page.locator('#dashboard-sidebar nav')).toBeVisible();
    await expect(page.getByRole('button', { name: /Auth Partner/ })).toBeVisible();
    const user = await sessionUser(page);
    expect(user?.email).toBe(USERS.auth.partner);
    expect(user?.role).toBe('BUSINESS_PARTNER');
    // lastLoginAt is stamped on success (credentials authorize in src/auth.ts)
    expect(sql(`SELECT ("lastLoginAt" > (now() AT TIME ZONE 'UTC') - interval '5 minutes')::text FROM "crm_agent_User" WHERE id='u-auth-bp'`)).toBe('true');
  });

  test('email is matched case-insensitively (typed in capitals)', async ({ page }) => {
    await submitLogin(page, USERS.auth.agent.toUpperCase(), PASSWORD);
    await expect(page).toHaveURL(/\/en\/inbox(\?|$)/);
    expect((await sessionUser(page))?.email).toBe(USERS.auth.agent);
  });

  test('legacy mixed-case account signs in with the lowercased email', async ({ page }) => {
    await submitLogin(page, 'auth.legacy@app-e2e.local', PASSWORD);
    await expect(page).toHaveURL(/\/en\/inbox(\?|$)/);
    expect((await sessionUser(page))?.email).toBe('Auth.Legacy@App-E2E.local');
  });

  test('wrong password shows an error and creates no session', async ({ page }) => {
    await submitLogin(page, USERS.auth.partner, 'Wrong-Pass-999!');

    await expect(page.getByText(LOGIN_ERROR)).toBeVisible();
    await expect(page).toHaveURL(/\/en\/login(\?|$)/);
    // the form is usable again (no stuck spinner)
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    expect(await sessionUser(page)).toBeNull();
    // the password never ends up in the URL
    expect(page.url()).not.toContain('Wrong-Pass');
  });

  test('inactive user cannot sign in, even with the right password', async ({ page }) => {
    await submitLogin(page, USERS.auth.inactive, PASSWORD);

    await expect(page.getByText(LOGIN_ERROR)).toBeVisible();
    await expect(page).toHaveURL(/\/en\/login(\?|$)/);
    expect(await sessionUser(page)).toBeNull();
    await page.goto('/en/inbox');
    await expect(page).toHaveURL(/\/en\/login(\?|$)/);
  });

  test('unknown email shows the same error as a wrong password', async ({ page }) => {
    await submitLogin(page, 'nobody.here@app-e2e.local', PASSWORD);

    await expect(page.getByText(LOGIN_ERROR)).toBeVisible();
    await expect(page).toHaveURL(/\/en\/login(\?|$)/);
    expect(await sessionUser(page)).toBeNull();
  });

  test('empty fields are blocked by the browser before any request', async ({ page }) => {
    await page.goto('/en/login');
    await page.waitForLoadState('networkidle');
    let posted = false;
    page.on('request', (r) => {
      if (r.url().includes('/api/auth/callback/credentials')) posted = true;
    });
    await page.getByRole('button', { name: 'Sign in' }).click();
    const emailValid = await page.getByLabel('Email address').evaluate((el: HTMLInputElement) => el.validity.valid);
    expect(emailValid).toBe(false);
    await page.waitForTimeout(500);
    expect(posted).toBe(false);
    await expect(page).toHaveURL(/\/en\/login$/);
  });

  test('"Forgot password?" link opens the localized forgot-password page', async ({ page }) => {
    await page.goto('/en/login');
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await expect(page).toHaveURL(/\/en\/forgot-password$/);
    await expect(page.getByRole('heading', { name: 'Forgot Password?' })).toBeVisible();
  });

  test('a signed-in user who opens the login page is sent to the inbox', async ({ page }) => {
    await apiLogin(page, USERS.auth.partner);
    await page.goto('/en/login');
    await expect(page).toHaveURL(/\/en\/inbox(\?|$)/);
  });
});

test.describe('logout', () => {
  test('logout from the user menu ends the session; protected pages then redirect to login', async ({ page }) => {
    await apiLogin(page, USERS.auth.partner);
    await page.goto('/en/inbox');

    const menuButton = page.getByRole('button', { name: /Auth Partner/ });
    await menuButton.click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByText(USERS.auth.partner)).toBeVisible();
    await menu.getByRole('button', { name: en.common.logout }).click();

    await expect(page).toHaveURL(/\/en\/login(\?|$)/);
    expect(await sessionUser(page)).toBeNull();

    for (const p of ['/en/inbox', '/en/dashboard', '/en/settings']) {
      await page.goto(p);
      await expect(page, `${p} after logout`).toHaveURL(/\/en\/login(\?|$)/);
    }
    // the API is closed too
    const res = await page.context().request.get('/api/chat/sessions');
    expect(res.status()).toBe(401);
  });

  test('user menu shows the account and closes with Escape', async ({ page }) => {
    await apiLogin(page, USERS.auth.agent);
    await page.goto('/en/inbox');
    const menuButton = page.getByRole('button', { name: /Auth Agent/ });
    await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
    await menuButton.click();
    await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('menu').getByRole('link', { name: en.sidebar.settings })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    // still signed in: closing the menu is not a logout
    expect((await sessionUser(page))?.email).toBe(USERS.auth.agent);
  });
});
