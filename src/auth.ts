import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import bcrypt from 'bcryptjs';
import { authConfig } from './auth.config';
import { logUserLogin } from '@/lib/audit-logger';
import { prisma } from '@/lib/prisma';
import { findUserByLoginEmail } from '@/lib/login-email';
import { keepSessionIfActive } from '@/lib/active-session';

// The Auth.js instance for the Node runtime (route handlers, server components, server actions).
// src/middleware.ts (edge) builds its own instance from authConfig and never touches the database.
export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  callbacks: {
    ...authConfig.callbacks,
    async jwt(params) {
      const token = await authConfig.callbacks.jwt(params);
      // At sign-in `authorize` has just checked the account.
      if (params.user) return token;
      // Every later session read: a deactivated or deleted user is treated as signed out on their next
      // request (auth() returns null, so APIs answer 401); the session cookie itself is only cleared when
      // the browser reads /api/auth/session (auth() in route handlers / server components does not touch it).
      // An active user gets their current role and tenant copied onto the token, so a demotion or a
      // tenant move applies on the next request without signing in again (src/lib/active-session.ts).
      return keepSessionIfActive(token, (id) =>
        prisma.user.findUnique({ where: { id }, select: { isActive: true, role: true, tenantId: true } })
      );
    },
  },
  providers: [
    Credentials({
      async authorize(credentials) {
        const { email, password } = credentials as {
          email: string;
          password: string;
        };

        if (!email || !password) {
          return null;
        }

        // Case-insensitive; refuses an ambiguous case-only match (src/lib/login-email.ts).
        const user = await findUserByLoginEmail(email);

        if (!user || !user.isActive) {
          return null;
        }

        const isPasswordValid = await bcrypt.compare(password, user.password);

        if (!isPasswordValid) {
          return null;
        }

        // Update last login time
        await prisma.user.update({
          where: { id: user.id },
          data: { lastLoginAt: new Date() },
        });

        // Log login activity
        await logUserLogin(user.id);

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          tenantId: user.tenantId,
        };
      },
    }),
  ],
});
