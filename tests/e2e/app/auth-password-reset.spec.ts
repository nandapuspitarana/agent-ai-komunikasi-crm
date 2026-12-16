import { test, expect, request as pwRequest, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { PASSWORD, USERS, sql, sqlInt } from './helpers';

// Forgot / reset password: pages src/app/[lang]/forgot-password, src/app/[lang]/reset-password and APIs
// src/app/api/auth/forgot-password, src/app/api/auth/reset-password.
// Only the SHA-256 hex of a token is stored in crm_agent_PasswordResetToken.token (src/lib/reset-token.ts);
// seed/10-auth.sql seeds the hashes of a valid, an expired and a used token (raw values in TOKENS below) for
// auth.reset@app-e2e.local. The seed is re-applied before every test, which also restores that account's
// password after a successful reset. A freshly requested raw token is taken from the forgot-password API
// response, which carries it under `next dev` (NODE_ENV=development) only.
// No mail goes out in this harness (Azure disabled; the route only logs the link anyway, see its TODO).

const RESET_USER = 'auth.reset@app-e2e.local';
const TOKENS = {
  valid: 'e2eauthvalidtoken000000000000000000000000000000000000000000000001',
  expired: 'e2eauthexpiredtoken0000000000000000000000000000000000000000000002',
  used: 'e2eauthusedtoken000000000000000000000000000000000000000000000003',
};
const NEW_PASSWORD = 'Baru-Pass-456!';

function applyAuthSeed() {
  execFileSync('docker', ['exec', '-i', 'billing-e2e-pg', 'psql', '-U', 'postgres', '-d', 'crm_app_e2e', '-v', 'ON_ERROR_STOP=1', '-q'], {
    input: fs.readFileSync(path.join(__dirname, 'seed', '10-auth.sql')),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

const tokenCount = (userId: string) => sqlInt(`SELECT COUNT(*) FROM "crm_agent_PasswordResetToken" WHERE "userId"='${userId}'`);

/** Credentials sign-in through next-auth's endpoints in a throwaway cookie jar; returns the session email or null. */
async function credentialsWork(email: string, password: string): Promise<string | null> {
  const req = await pwRequest.newContext({ baseURL: test.info().project.use.baseURL });
  try {
    const csrf = (await (await req.get('/api/auth/csrf')).json()).csrfToken as string;
    await req.post('/api/auth/callback/credentials', { form: { csrfToken: csrf, email, password }, maxRedirects: 0 });
    const session = await (await req.get('/api/auth/session')).json().catch(() => null);
    return session?.user?.email ?? null;
  } finally {
    await req.dispose();
  }
}

async function openReset(page: Page, token?: string) {
  await page.goto(token === undefined ? '/en/reset-password' : `/en/reset-password?token=${token}`);
  await page.waitForLoadState('networkidle');
}

async function fillReset(page: Page, pw: string, confirm = pw) {
  await page.getByLabel('New Password').fill(pw);
  await page.getByLabel('Confirm Password').fill(confirm);
}

test.beforeEach(async ({ page }) => {
  applyAuthSeed();
  await page.context().clearCookies();
});

test.describe('forgot password', () => {
  test('known email: confirmation screen and a new 1-hour token for that user', async ({ page }) => {
    const before = tokenCount('u-auth-reset');
    await page.goto('/en/forgot-password');
    await page.waitForLoadState('networkidle');
    await page.getByLabel('Email address').fill(RESET_USER);
    await page.getByRole('button', { name: 'Send Reset Link' }).click();

    await expect(page.getByRole('heading', { name: 'Check Your Email' })).toBeVisible();
    await expect(page.getByText(`If an account exists for ${RESET_USER}, you will receive a password reset link shortly.`)).toBeVisible();
    expect(tokenCount('u-auth-reset')).toBe(before + 1);
    const row = sql(`SELECT token, used::text, round(extract(epoch FROM ("expiresAt" - "createdAt")))::int FROM "crm_agent_PasswordResetToken"
      WHERE "userId"='u-auth-reset' ORDER BY "createdAt" DESC LIMIT 1`).split('|');
    expect(row[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(row[1]).toBe('false');
    expect(Number(row[2])).toBeGreaterThanOrEqual(3599);
    expect(Number(row[2])).toBeLessThanOrEqual(3601);

    await page.getByRole('link', { name: 'Back to Login' }).click();
    await expect(page).toHaveURL(/\/en\/login$/);
  });

  test('unknown email: same confirmation screen, nothing reveals that the account does not exist', async ({ page }) => {
    const unknown = 'nobody.here@app-e2e.local';
    await page.goto('/en/forgot-password');
    await page.waitForLoadState('networkidle');
    await page.getByLabel('Email address').fill(unknown);
    await page.getByRole('button', { name: 'Send Reset Link' }).click();
    await expect(page.getByRole('heading', { name: 'Check Your Email' })).toBeVisible();
    await expect(page.getByText(`If an account exists for ${unknown}, you will receive a password reset link shortly.`)).toBeVisible();
    // (Next's route announcer also has role=alert, so check the page's own error text instead.)
    await expect(page.getByText('Failed to send reset email')).toHaveCount(0);
    await expect(page.getByText('Development Mode - Reset Token:')).toHaveCount(0);

    // API: same status and same public fields for an existing, an inactive and an unknown account.
    // (`token` is only added when NODE_ENV=development, which is the case under `next dev`; it is excluded here.)
    const req = page.context().request;
    const answers = [];
    for (const email of [RESET_USER, USERS.auth.inactive, unknown]) {
      const res = await req.post('/api/auth/forgot-password', { data: { email } });
      const body = await res.json();
      delete body.token;
      answers.push({ status: res.status(), body });
    }
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    expect(answers[0]).toEqual({ status: 200, body: { success: true, message: 'If the email exists, a reset link will be sent' } });
  });

  test('inactive account gets no reset token', async ({ page }) => {
    const before = tokenCount('u-auth-off');
    const res = await page.context().request.post('/api/auth/forgot-password', { data: { email: USERS.auth.inactive } });
    expect(res.status()).toBe(200);
    expect(tokenCount('u-auth-off')).toBe(before);
  });

  test('email is matched case-insensitively', async ({ page }) => {
    const before = tokenCount('u-auth-reset');
    const res = await page.context().request.post('/api/auth/forgot-password', { data: { email: RESET_USER.toUpperCase() } });
    expect(res.status()).toBe(200);
    expect(tokenCount('u-auth-reset')).toBe(before + 1);
  });

  test('missing email is rejected with 400', async ({ page }) => {
    const res = await page.context().request.post('/api/auth/forgot-password', { data: {} });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toBe('Email is required');
  });

  test('reset tokens are not stored in plain text', async ({ page }) => {
    // Regression guard (was a bug): the raw reset token is stored as-is, so anyone who can read the table can reset any password (src/app/api/auth/forgot-password/route.ts:47; lookup by raw token in src/app/api/auth/reset-password/route.ts:36)
    const res = await page.context().request.post('/api/auth/forgot-password', { data: { email: RESET_USER } });
    const raw = (await res.json()).token as string | undefined;
    // The raw value is only visible in development (the response carries it there).
    const latest = sql(`SELECT token FROM "crm_agent_PasswordResetToken" WHERE "userId"='u-auth-reset' ORDER BY "createdAt" DESC LIMIT 1`);
    expect(raw, 'dev server returns the raw token').toMatch(/^[0-9a-f]{64}$/);
    expect(latest).not.toBe(raw);
    expect(latest).toBe(sha256(raw!));
    // no row holds the raw value, and the raw value (not its hash) is what resets the password
    expect(sqlInt(`SELECT COUNT(*) FROM "crm_agent_PasswordResetToken" WHERE token='${raw}'`)).toBe(0);
    const byHash = await page.context().request.post('/api/auth/reset-password', { data: { token: latest, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD } });
    expect(byHash.status()).toBe(400);
    expect((await byHash.json()).error).toBe('Invalid or expired reset token');
    const byRaw = await page.context().request.post('/api/auth/reset-password', { data: { token: raw, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD } });
    expect(byRaw.status()).toBe(200);
  });

  test('the seeded tokens are stored hashed', async () => {
    expect(sql(`SELECT token FROM "crm_agent_PasswordResetToken" WHERE id='prt-auth-valid'`)).toBe(sha256(TOKENS.valid));
  });
});

test.describe('reset password', () => {
  test('valid token: password changes, token is spent, user can sign in with the new password only', async ({ page }) => {
    await openReset(page, TOKENS.valid);
    await fillReset(page, NEW_PASSWORD);
    for (const label of ['At least 8 characters', 'Contains uppercase letter', 'Contains lowercase letter', 'Contains number']) {
      await expect(page.getByText(label)).toHaveClass(/text-green-600/);
    }
    await page.getByRole('button', { name: 'Reset Password' }).click();

    await expect(page.getByRole('heading', { name: 'Password Reset Successful!' })).toBeVisible();
    expect(sql(`SELECT used::text, ("usedAt" IS NOT NULL)::text FROM "crm_agent_PasswordResetToken" WHERE id='prt-auth-valid'`)).toBe('true|true');
    // redirects to the login page after 3 s
    await expect(page).toHaveURL(/\/en\/login$/, { timeout: 10_000 });

    await page.waitForLoadState('networkidle');
    await page.getByLabel('Email address').fill(RESET_USER);
    await page.getByLabel('Password', { exact: true }).fill(NEW_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/en\/inbox(\?|$)/);

    expect(await credentialsWork(RESET_USER, PASSWORD)).toBeNull();
    expect(await credentialsWork(RESET_USER, NEW_PASSWORD)).toBe(RESET_USER);
  });

  test('a token cannot be used twice', async ({ page }) => {
    await openReset(page, TOKENS.valid);
    await fillReset(page, NEW_PASSWORD);
    await page.getByRole('button', { name: 'Reset Password' }).click();
    await expect(page.getByRole('heading', { name: 'Password Reset Successful!' })).toBeVisible();

    const again = await page.context().request.post('/api/auth/reset-password', {
      data: { token: TOKENS.valid, newPassword: 'Lagi-Pass-789!', confirmPassword: 'Lagi-Pass-789!' },
    });
    expect(again.status()).toBe(400);
    expect((await again.json()).error).toBe('Reset token has already been used');
    expect(await credentialsWork(RESET_USER, NEW_PASSWORD)).toBe(RESET_USER);
  });

  test('expired token is refused and the password stays the same', async ({ page }) => {
    const hashBefore = sql(`SELECT password FROM "crm_agent_User" WHERE id='u-auth-reset'`);
    await openReset(page, TOKENS.expired);
    await fillReset(page, NEW_PASSWORD);
    await page.getByRole('button', { name: 'Reset Password' }).click();
    await expect(page.getByText('Reset token has expired')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Reset Password' })).toBeVisible();
    expect(sql(`SELECT password FROM "crm_agent_User" WHERE id='u-auth-reset'`)).toBe(hashBefore);
    expect(sql(`SELECT used::text FROM "crm_agent_PasswordResetToken" WHERE id='prt-auth-expired'`)).toBe('false');
  });

  test('already-used token is refused', async ({ page }) => {
    await openReset(page, TOKENS.used);
    await fillReset(page, NEW_PASSWORD);
    await page.getByRole('button', { name: 'Reset Password' }).click();
    await expect(page.getByText('Reset token has already been used')).toBeVisible();
    expect(await credentialsWork(RESET_USER, PASSWORD)).toBe(RESET_USER);
  });

  test('unknown token is refused', async ({ page }) => {
    await openReset(page, 'f'.repeat(64));
    await fillReset(page, NEW_PASSWORD);
    await page.getByRole('button', { name: 'Reset Password' }).click();
    await expect(page.getByText('Invalid or expired reset token')).toBeVisible();
  });

  test('link without a token shows "Invalid reset link"', async ({ page }) => {
    await openReset(page);
    await expect(page.getByText('Invalid reset link')).toBeVisible();
  });

  test('mismatched or too-short passwords cannot be submitted', async ({ page }) => {
    await openReset(page, TOKENS.valid);
    const submit = page.getByRole('button', { name: 'Reset Password' });

    await fillReset(page, NEW_PASSWORD, NEW_PASSWORD + 'x');
    await expect(page.getByText('Passwords do not match')).toBeVisible();
    await expect(submit).toBeDisabled();

    await fillReset(page, 'Ab1', 'Ab1');
    await expect(page.getByText('At least 8 characters')).not.toHaveClass(/text-green-600/);
    await expect(submit).toBeDisabled();

    // The API enforces the same rules on its own
    const req = page.context().request;
    const mismatch = await req.post('/api/auth/reset-password', { data: { token: TOKENS.valid, newPassword: NEW_PASSWORD, confirmPassword: 'other-1234' } });
    expect(mismatch.status()).toBe(400);
    const short = await req.post('/api/auth/reset-password', { data: { token: TOKENS.valid, newPassword: 'Ab1', confirmPassword: 'Ab1' } });
    expect(short.status()).toBe(400);
    expect(sql(`SELECT used::text FROM "crm_agent_PasswordResetToken" WHERE id='prt-auth-valid'`)).toBe('false');
  });

  test('end to end: request a link, open it, set a new password, sign in', async ({ page }) => {
    await page.goto('/en/forgot-password');
    await page.waitForLoadState('networkidle');
    await page.getByLabel('Email address').fill(RESET_USER);
    const answer = page.waitForResponse((r) => r.url().endsWith('/api/auth/forgot-password') && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Send Reset Link' }).click();
    await expect(page.getByRole('heading', { name: 'Check Your Email' })).toBeVisible();

    // The link would arrive by mail; the DB only has the token's hash, so take the raw token from the
    // API response (included under `next dev` only).
    const token = (await (await answer).json()).token as string;
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(sql(`SELECT token FROM "crm_agent_PasswordResetToken" WHERE "userId"='u-auth-reset' ORDER BY "createdAt" DESC LIMIT 1`)).toBe(sha256(token));
    await openReset(page, token);
    await fillReset(page, NEW_PASSWORD);
    await page.getByRole('button', { name: 'Reset Password' }).click();
    await expect(page.getByRole('heading', { name: 'Password Reset Successful!' })).toBeVisible();
    await page.getByRole('link', { name: 'Go to Login' }).click();
    await expect(page).toHaveURL(/\/en\/login$/);
    expect(await credentialsWork(RESET_USER, NEW_PASSWORD)).toBe(RESET_USER);
  });
});
