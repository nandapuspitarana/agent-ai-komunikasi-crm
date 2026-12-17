import { createHash, randomBytes } from 'crypto';

/**
 * Password reset tokens. Only the SHA-256 hash of a token is stored (PasswordResetToken.token), so
 * someone who can read the table cannot use the rows to reset passwords. The raw token only travels in
 * the reset link; the reset route hashes what it receives and looks the row up by that hash.
 * A fast hash is enough here: the token is 256 random bits, so it cannot be guessed from its hash.
 */

export function hashResetToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

/** A new random token (64 hex chars) for the link, and the hash to store. */
export function generateResetToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('hex');
  return { token, tokenHash: hashResetToken(token) };
}
