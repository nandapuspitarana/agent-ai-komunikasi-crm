/**
 * Which localized pages need a signed-in user. Pure and edge-safe: src/middleware.ts runs on the
 * edge runtime, so nothing here may touch the database or Node-only modules.
 *
 * Pages are protected by default: only the pages listed in PUBLIC_PAGES are reachable logged out, so a
 * new dashboard section cannot be forgotten. tests/api/route-access.test.ts checks this list against
 * the pages under src/app/[lang]. API routes are not covered here (the middleware matcher skips /api;
 * every API route authenticates itself, see src/lib/api-guard.ts).
 */

export const LOCALES = ['en', 'id', 'zh', 'ko', 'th'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

/** Pages (path without locale) reachable without signing in; each also covers its sub-paths. */
const PUBLIC_PAGES = ['/login', '/forgot-password', '/reset-password'];

const isLocale = (s: string): s is Locale => (LOCALES as readonly string[]).includes(s);

/** The supported locale in the first path segment, or null when the path has none. */
export function getPathLocale(pathname: string): Locale | null {
  const first = pathname.split('/')[1] ?? '';
  return isLocale(first) ? first : null;
}

/** The path without its locale segment ('/id/inbox' -> '/inbox', '/en' -> '/'). */
export function stripLocale(pathname: string): string {
  const locale = getPathLocale(pathname);
  if (!locale) return pathname;
  const rest = pathname.slice(locale.length + 1);
  return rest === '' || rest === '/' ? '/' : rest;
}

/** True when `path` is `page` itself or one of its sub-paths. */
const isUnder = (path: string, page: string) => path === page || path.startsWith(`${page}/`);

/** The sign-in page (path without locale), from which a signed-in user is sent on to the app. */
export function isAuthPage(pathWithoutLocale: string): boolean {
  return isUnder(pathWithoutLocale, '/login');
}

/** Whether a page (path without locale) requires a signed-in user. The locale root '/' is the public demo page. */
export function isProtectedPage(pathWithoutLocale: string): boolean {
  if (pathWithoutLocale === '/' || pathWithoutLocale === '') return false;
  return !PUBLIC_PAGES.some((page) => isUnder(pathWithoutLocale, page));
}

/**
 * A root-level file such as /manifest.json or /notification.mp3 (served from public/). These must not get
 * a locale prefix ('/en/manifest.json' does not exist) nor a login redirect.
 */
export function isPublicFilePath(pathname: string): boolean {
  return /^\/[^/]+\.[A-Za-z0-9]+$/.test(pathname);
}
