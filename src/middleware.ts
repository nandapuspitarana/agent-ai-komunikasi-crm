import NextAuth from 'next-auth';
import { NextResponse } from 'next/server';
import { authConfig } from '@/auth.config';
import {
  LOCALES,
  DEFAULT_LOCALE,
  getPathLocale,
  stripLocale,
  isAuthPage,
  isProtectedPage,
  isPublicFilePath,
} from '@/lib/route-access';

// Runs on the edge runtime: use an Auth.js instance built from the edge-safe shared config only (no
// database). It reads the session from the JWT cookie and may re-issue (refresh) that cookie WITHOUT the
// isActive / role / tenant check of src/auth.ts, so a deactivated user can still be let through to pages
// here. That is acceptable because every API route re-checks the session through src/auth.ts (which
// treats a deactivated user as signed out and refreshes role / tenant), and /api/auth/session clears the
// cookie of a deactivated user.
const { auth } = NextAuth(authConfig);

/** Locale for a path that has none: NEXT_LOCALE cookie, then Accept-Language, then the default. */
function getPreferredLocale(request: any) {
  const cookieLocale = request.cookies.get('NEXT_LOCALE')?.value;
  if (cookieLocale && (LOCALES as readonly string[]).includes(cookieLocale)) {
    return cookieLocale;
  }
  const acceptLang = request.headers.get('accept-language');
  if (acceptLang) {
    if (acceptLang.includes('id')) return 'id';
    if (acceptLang.includes('zh')) return 'zh';
    if (acceptLang.includes('ko')) return 'ko';
    if (acceptLang.includes('th')) return 'th';
  }
  return DEFAULT_LOCALE;
}

export default auth((req) => {
  const { nextUrl } = req;
  const pathname = nextUrl.pathname;
  const isLoggedIn = !!req.auth;
  const pathLocale = getPathLocale(pathname);

  // Files from public/ (manifest, icons, notification sound) are served as they are
  if (!pathLocale && isPublicFilePath(pathname)) return NextResponse.next();

  // If missing locale, redirect to localized URL
  if (!pathLocale && !pathname.startsWith('/api') && !pathname.startsWith('/widget-ui')) {
    const locale = getPreferredLocale(req);
    return NextResponse.redirect(new URL(`/${locale}${pathname}${nextUrl.search}`, nextUrl));
  }

  // Pages outside the localized app (e.g. /widget-ui) are not access-controlled here.
  if (!pathLocale) return NextResponse.next();

  const pathWithoutLocale = stripLocale(pathname);

  // Redirect logged-in users away from login page, keeping the locale they are browsing in
  if (isAuthPage(pathWithoutLocale) && isLoggedIn) {
    return NextResponse.redirect(new URL(`/${pathLocale}/inbox`, nextUrl));
  }

  // Redirect unauthenticated users to the login page of the same locale
  if (isProtectedPage(pathWithoutLocale) && !isLoggedIn) {
    return NextResponse.redirect(new URL(`/${pathLocale}/login`, nextUrl));
  }

  // Tenant context for downstream server code goes on the forwarded REQUEST (never the response, which the
  // browser sees). A client-sent x-tenant-id is always dropped so it can never be spoofed.
  const requestHeaders = new Headers(req.headers);
  requestHeaders.delete('x-tenant-id');
  if (req.auth?.user?.tenantId) {
    requestHeaders.set('x-tenant-id', req.auth.user.tenantId);
  }

  return NextResponse.next({ request: { headers: requestHeaders } });
});

export const config = {
  matcher: [
    '/((?!api|_next/static|_next/image|favicon.ico|widget.js).*)',
  ],
};
