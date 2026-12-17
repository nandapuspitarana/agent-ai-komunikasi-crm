import type { NextAuthConfig } from 'next-auth';

/**
 * Auth.js options shared by the two Auth.js instances (the "split config" from
 * https://authjs.dev/guides/edge-compatibility):
 *  - src/middleware.ts runs on the edge runtime and builds its own instance from this object only, so
 *    nothing here may use the database, bcrypt or other Node-only modules;
 *  - src/auth.ts (used everywhere else) adds the credentials provider and the per-request check that the
 *    user is still active.
 * Page access (which pages need a session, locale redirects) lives in src/middleware.ts.
 */
export const authConfig = {
  pages: {
    signIn: '/login',
  },
  session: { strategy: 'jwt' },
  secret: process.env.AUTH_SECRET,
  trustHost: true,
  providers: [],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id as string;
        token.role = user.role;
        token.tenantId = user.tenantId;
      }
      return token;
    },
    async session({ session, token }) {
      if (token && session.user) {
        session.user.id = token.id as string;
        session.user.role = token.role as string;
        session.user.tenantId = token.tenantId as string | null;
      }
      return session;
    },
  },
} satisfies NextAuthConfig;
