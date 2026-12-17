import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { logPasswordResetCompleted } from '@/lib/audit-logger';

import { prisma } from '@/lib/prisma';
import { hashResetToken } from '@/lib/reset-token';

// POST /api/auth/reset-password - Reset password with token
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { token, newPassword, confirmPassword } = body;

    // Validation
    if (!token || !newPassword || !confirmPassword) {
      return NextResponse.json(
        { error: 'All fields are required' },
        { status: 400 }
      );
    }

    if (newPassword !== confirmPassword) {
      return NextResponse.json(
        { error: 'Passwords do not match' },
        { status: 400 }
      );
    }

    if (newPassword.length < 8) {
      return NextResponse.json(
        { error: 'Password must be at least 8 characters' },
        { status: 400 }
      );
    }

    // Find reset token (only its SHA-256 hash is stored)
    const resetToken = await prisma.passwordResetToken.findUnique({
      where: { token: hashResetToken(String(token)) },
      include: { user: true },
    });

    if (!resetToken) {
      return NextResponse.json(
        { error: 'Invalid or expired reset token' },
        { status: 400 }
      );
    }

    // Check if token is used
    if (resetToken.used) {
      return NextResponse.json(
        { error: 'Reset token has already been used' },
        { status: 400 }
      );
    }

    // Check if token is expired
    if (new Date() > resetToken.expiresAt) {
      return NextResponse.json(
        { error: 'Reset token has expired' },
        { status: 400 }
      );
    }

    // Hash new password
    const hashedPassword = await bcrypt.hash(newPassword, 10);

    // Mark the token as used and update the password together. The token is claimed with a
    // conditional update, so two simultaneous requests with the same token cannot both succeed.
    const claimed = await prisma.$transaction(async (tx) => {
      const claim = await tx.passwordResetToken.updateMany({
        where: { id: resetToken.id, used: false },
        data: { used: true, usedAt: new Date() },
      });
      if (claim.count !== 1) return false;
      await tx.user.update({
        where: { id: resetToken.userId },
        data: { password: hashedPassword },
      });
      return true;
    });

    if (!claimed) {
      return NextResponse.json(
        { error: 'Reset token has already been used' },
        { status: 400 }
      );
    }

    // Log audit
    await logPasswordResetCompleted(
      resetToken.userId,
      request.headers.get('x-forwarded-for') || undefined,
      request.headers.get('user-agent') || undefined
    );

    return NextResponse.json({
      success: true,
      message: 'Password has been reset successfully',
    });
  } catch (error) {
    console.error('Error resetting password:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
