import { NextRequest, NextResponse } from 'next/server';
import { logPasswordResetRequested } from '@/lib/audit-logger';

import { prisma } from '@/lib/prisma';
import { findUserByLoginEmail } from '@/lib/login-email';
import { generateResetToken } from '@/lib/reset-token';

// POST /api/auth/forgot-password - Request password reset
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { email } = body;

    if (!email) {
      return NextResponse.json(
        { error: 'Email is required' },
        { status: 400 }
      );
    }

    // Find user
    const user = await findUserByLoginEmail(email);

    // Always return success to prevent email enumeration
    if (!user) {
      return NextResponse.json({
        success: true,
        message: 'If the email exists, a reset link will be sent',
      });
    }

    // Check if user is active
    if (!user.isActive) {
      return NextResponse.json({
        success: true,
        message: 'If the email exists, a reset link will be sent',
      });
    }

    // Generate reset token: the raw value goes into the link, only its SHA-256 hash is stored
    const { token, tokenHash } = generateResetToken();
    const expiresAt = new Date(Date.now() + 3600000); // 1 hour

    // Create password reset token
    await prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        token: tokenHash,
        expiresAt,
      },
    });

    // Log audit
    await logPasswordResetRequested(
      user.id,
      request.headers.get('x-forwarded-for') || undefined,
      request.headers.get('user-agent') || undefined
    );

    // TODO: Send email with reset link
    // For now, return the token (in production, this should be sent via email)
    // The raw token is a credential: log it only for local development, never in production logs.
    if (process.env.NODE_ENV === 'development') {
      const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || process.env.NEXTAUTH_URL || 'http://localhost:8201';
      console.log(`Reset link (development only): ${baseUrl}/reset-password?token=${token}`);
    }

    return NextResponse.json({
      success: true,
      message: 'If the email exists, a reset link will be sent',
      // Remove this in production
      token: process.env.NODE_ENV === 'development' ? token : undefined,
    });
  } catch (error) {
    console.error('Error requesting password reset:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
