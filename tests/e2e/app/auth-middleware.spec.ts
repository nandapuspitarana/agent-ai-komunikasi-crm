import { test, expect, type APIRequestContext } from '@playwright/test';
import { USERS, apiLogin, sql } from './helpers';

// Route protection and locale prefixing done by src/middleware.ts (pages only: its matcher skips /api).
// Pages are protected by default; only login, forgot-password, reset-password and the locale root are public
// (src/lib/route-access.ts).
// "Server-side" checks request the page without following redirects, so they see exactly what the
// middleware answers; "browser" checks load the page in Chromium.

const EN = { 'Accept-Language': 'en-US,en;q=0.9' };

async function firstHop(request: APIRequestContext, url: string, headers: Record<string, string> = EN) {
  const res = await request.get(url, { maxRedirects: 0, headers });
  return { status: res.status(), location: res.headers()['location'] ?? null };
}

const pathOf = (location: string | null) => (location ? new URL(location, 'http://localhost').pathname + new URL(location, 'http://localhost').search : null);

test.describe('logged-out access to protected pages', () => {
  for (const p of ['inbox', 'dashboard', 'agent', 'integration', 'settings']) {
    test(`/en/${p} redirects to /en/login (server-side)`, async ({ request }) => {
      const hop = await firstHop(request, `/en/${p}`);
      expect(hop.status).toBe(307);
      expect(pathOf(hop.location)).toBe('/en/login');
    });
  }

  test('sub-pages of protected sections redirect too (/en/agent/…, /en/settings/…)', async ({ request }) => {
    for (const p of ['/en/agent/some-flow', '/en/settings/users']) {
      const hop = await firstHop(request, p);
      expect(hop.status, p).toBe(307);
      expect(pathOf(hop.location), p).toBe('/en/login');
    }
  });

  test('browser: opening /en/inbox logged out ends on the login form', async ({ page }) => {
    await page.context().clearCookies();
    await page.goto('/en/inbox');
    await expect(page).toHaveURL(/\/en\/login$/);
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  });

  for (const p of ['admin', 'visitors', 'knowledge']) {
    test(`/en/${p} redirects to /en/login (server-side)`, async ({ request }) => {
      // Regression guard (was a bug): /admin, /visitors, /knowledge are not in isProtectedRoute, logged-out users get the page shell with 200 (src/middleware.ts:49)
      const hop = await firstHop(request, `/en/${p}`);
      expect(hop.status).toBe(307);
      expect(pathOf(hop.location)).toBe('/en/login');
    });
  }

  test('browser: /en/admin, /en/visitors and /en/knowledge still end on the login page (client-side fallback)', async ({ page }) => {
    await page.context().clearCookies();
    for (const p of ['/en/admin', '/en/visitors', '/en/knowledge']) {
      await page.goto(p);
      await expect(page, p).toHaveURL(/\/en\/login$/);
    }
  });

  test('a protected page under another locale redirects to that locale\'s login page', async ({ request }) => {
    // Regression guard (was a bug): the redirect uses the cookie / Accept-Language locale instead of the locale in the path, so /id/inbox sends an English browser to /en/login (src/middleware.ts:65, same at :59 for /<locale>/login when signed in)
    for (const [url, login] of [['/id/inbox', '/id/login'], ['/ko/visitors', '/ko/login'], ['/zh/settings/users', '/zh/login']]) {
      const hop = await firstHop(request, url, { ...EN, Cookie: 'NEXT_LOCALE=th' });
      expect(hop.status, url).toBe(307);
      expect(pathOf(hop.location), url).toBe(login);
    }
  });

  test('pages that do not exist (yet) are protected too', async ({ request }) => {
    const hop = await firstHop(request, '/en/no-such-section');
    expect(hop.status).toBe(307);
    expect(pathOf(hop.location)).toBe('/en/login');
  });

  test('the locale root (widget demo page) stays public', async ({ request }) => {
    expect((await firstHop(request, '/en')).status).toBe(200);
  });

  test('files from public/ are served without a locale redirect', async ({ request }) => {
    for (const p of ['/manifest.json', '/notification.mp3', '/icon-192.png']) {
      const hop = await firstHop(request, p);
      expect(hop.status, p).toBe(200);
    }
  });

  test('public pages stay reachable logged out (login, forgot/reset password)', async ({ request }) => {
    for (const p of ['/en/login', '/en/forgot-password', '/en/reset-password?token=x']) {
      const hop = await firstHop(request, p);
      expect(hop.status, p).toBe(200);
    }
  });
});

test.describe('signed-in users on the login page', () => {
  test('are sent to the inbox of the locale they are browsing in', async ({ page }) => {
    // Regression guard (was a bug): the redirect used the cookie / Accept-Language locale, so /id/login sent an English browser to /en/inbox (src/middleware.ts:59)
    await page.context().clearCookies();
    await apiLogin(page, USERS.auth.agent);
    const req = page.context().request;
    for (const [url, inbox] of [['/id/login', '/id/inbox'], ['/en/login', '/en/inbox'], ['/th/login', '/th/inbox']]) {
      const hop = await firstHop(req, url);
      expect(hop.status, url).toBe(307);
      expect(pathOf(hop.location), url).toBe(inbox);
    }
  });
});

test.describe('deactivated while signed in', () => {
  const DEACT = { id: 'u-auth-deact', email: 'auth.deact@app-e2e.local' };
  const setActive = (on: boolean) => sql(`UPDATE "crm_agent_User" SET "isActive"=${on} WHERE id='${DEACT.id}'`);

  test('is signed out on the next request: APIs answer 401, the session ends, pages go to login', async ({ page }) => {
    setActive(true);
    await page.context().clearCookies();
    await apiLogin(page, DEACT.email);
    const req = page.context().request;
    expect((await req.get('/api/visitors')).status()).toBe(200);
    expect((await firstHop(req, '/en/inbox')).status).toBe(200);
    try {
      setActive(false);
      expect((await req.get('/api/visitors')).status()).toBe(401);
      expect(await (await req.get('/api/auth/session')).json()).toBeNull();
      // the session cookie was cleared, so the middleware treats the browser as signed out
      const hop = await firstHop(req, '/en/inbox');
      expect(hop.status).toBe(307);
      expect(pathOf(hop.location)).toBe('/en/login');
      // the browser ends on the login form
      await page.goto('/en/inbox');
      await expect(page).toHaveURL(/\/en\/login$/);
    } finally {
      setActive(true);
    }
  });

  test('a reactivated user signs in again normally', async ({ page }) => {
    setActive(true);
    await page.context().clearCookies();
    await apiLogin(page, DEACT.email);
    expect((await page.context().request.get('/api/visitors')).status()).toBe(200);
  });
});

test.describe('locale prefix', () => {
  test('/ gets the default locale', async ({ request }) => {
    const hop = await firstHop(request, '/');
    expect(hop.status).toBe(307);
    expect(pathOf(hop.location)).toBe('/en/');
  });

  test('a path without locale gets one, keeping the query string', async ({ request }) => {
    const hop = await firstHop(request, '/settings?tab=profile');
    expect(hop.status).toBe(307);
    expect(pathOf(hop.location)).toBe('/en/settings?tab=profile');
  });

  test('the NEXT_LOCALE cookie picks the locale', async ({ request }) => {
    const hop = await firstHop(request, '/inbox', { ...EN, Cookie: 'NEXT_LOCALE=id' });
    expect(pathOf(hop.location)).toBe('/id/inbox');
  });

  test('Accept-Language picks the locale when there is no cookie', async ({ request }) => {
    const hop = await firstHop(request, '/login', { 'Accept-Language': 'id-ID,id;q=0.9' });
    expect(pathOf(hop.location)).toBe('/id/login');
  });

  test('browser: /login without locale ends on /en/login and /inbox (logged out) on /en/login', async ({ page }) => {
    await page.context().clearCookies();
    await page.goto('/login');
    await expect(page).toHaveURL(/\/en\/login$/);
    await page.goto('/inbox');
    await expect(page).toHaveURL(/\/en\/login$/);
  });

  test('browser: signed in, a path without locale lands on the localized page', async ({ page }) => {
    await page.context().clearCookies();
    await apiLogin(page, USERS.auth.agent);
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/en\/dashboard$/);
    await expect(page.locator('#dashboard-sidebar nav')).toBeVisible();
  });
});

test.describe('tenant header', () => {
  test('a signed-in page response does not expose x-tenant-id, even when the browser sends one', async ({ page }) => {
    // Regression guard (was a bug): the middleware put the tenant id on the RESPONSE headers; it now only goes on the
    // forwarded request, and a client-sent x-tenant-id is dropped.
    await page.context().clearCookies();
    await apiLogin(page, USERS.auth.agent);
    const res = await page.context().request.get('/en/inbox', { headers: { 'x-tenant-id': 'spoofed-tenant' }, maxRedirects: 0 });
    expect(res.status()).toBe(200);
    expect(res.headers()['x-tenant-id']).toBeUndefined();
  });
});
