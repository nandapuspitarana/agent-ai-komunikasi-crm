import { expect, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

// Seeded by seed/00-base.sql. Password for every account:
export const PASSWORD = 'E2e-Pass-123!';

export const TENANT = {
  auth: 'a0000000-0000-4000-8000-0000000000a1',
  inbox: 'b0000000-0000-4000-8000-0000000000b1',
  ops: 'c0000000-0000-4000-8000-0000000000c1',
  build: 'd0000000-0000-4000-8000-0000000000d1',
} as const;

export const USERS = {
  superAdmin: 'superadmin@app-e2e.local',
  auth: { partner: 'auth.partner@app-e2e.local', agent: 'auth.agent@app-e2e.local', inactive: 'auth.inactive@app-e2e.local' },
  inbox: { partner: 'inbox.partner@app-e2e.local', agent1: 'inbox.agent1@app-e2e.local', agent2: 'inbox.agent2@app-e2e.local' },
  ops: { partner: 'ops.partner@app-e2e.local', agent: 'ops.agent@app-e2e.local' },
  build: { partner: 'build.partner@app-e2e.local', agent: 'build.agent@app-e2e.local' },
} as const;

export const OUT_DIR = process.env.APP_E2E_OUT || path.join(os.tmpdir(), 'app-e2e-artifacts');

export async function shot(page: Page, name: string): Promise<string> {
  const dir = path.join(OUT_DIR, 'screenshots');
  fs.mkdirSync(dir, { recursive: true });
  const p = path.join(dir, `${name}.png`);
  await page.screenshot({ path: p, fullPage: true });
  return p;
}

// ── Local DB (database crm_app_e2e in the billing-e2e-pg container only) ─────
export function sql(query: string): string {
  return execFileSync(
    'docker',
    ['exec', '-i', 'billing-e2e-pg', 'psql', '-U', 'postgres', '-d', 'crm_app_e2e', '-tA', '-F', '|', '-v', 'ON_ERROR_STOP=1', '-c', `SET search_path=crm; ${query}`],
    { encoding: 'utf8' }
  )
    .split(/\r?\n/)
    .filter((l) => l !== '' && l !== 'SET')
    .join('\n');
}
export const sqlInt = (q: string) => Number(sql(q).trim());

// ── Auth ─────────────────────────────────────────────────────────────────────
/** Credentials sign-in through next-auth's endpoints (fast); cookies land in the page's context. */
export async function apiLogin(page: Page, email: string, password = PASSWORD) {
  const req = page.context().request;
  const csrf = (await (await req.get('/api/auth/csrf')).json()).csrfToken as string;
  const res = await req.post('/api/auth/callback/credentials', {
    form: { csrfToken: csrf, email, password, callbackUrl: '/en/inbox' },
    maxRedirects: 0,
  });
  expect([200, 302]).toContain(res.status());
  const session = await (await req.get('/api/auth/session')).json();
  expect(session?.user?.email).toBe(email);
  return session;
}

/** Messages of one locale, for expected UI strings (src/dictionaries/<locale>.json). */
export function dictionary(locale: string): Record<string, Record<string, string>> {
  return JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'dictionaries', `${locale}.json`), 'utf8'));
}
