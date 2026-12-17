import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { generateResetToken, hashResetToken } from '@/lib/reset-token';

describe('reset tokens', () => {
  it('generates a 64-hex raw token and stores only its SHA-256 hash', () => {
    const { token, tokenHash } = generateResetToken();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenHash).not.toBe(token);
    expect(tokenHash).toBe(createHash('sha256').update(token, 'utf8').digest('hex'));
  });

  it('hashes deterministically so the raw token from the link finds its row', () => {
    const { token, tokenHash } = generateResetToken();
    expect(hashResetToken(token)).toBe(tokenHash);
  });

  it('generates a different token every time', () => {
    const a = generateResetToken();
    const b = generateResetToken();
    expect(a.token).not.toBe(b.token);
    expect(a.tokenHash).not.toBe(b.tokenHash);
  });

  it('known vector (the e2e seed relies on it)', () => {
    expect(hashResetToken('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
