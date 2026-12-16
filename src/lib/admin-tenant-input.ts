/** Validation for "Super Admin creates a tenant + its Business Partner owner". Pure: no Prisma, no I/O. */

export type NewTenantInput = {
  tenantName: string;
  subscription: 'free' | 'pro';
  aiEnabled: boolean;
  owner: { name: string; email: string; password: string };
};

export type NewTenantField =
  | 'tenantName'
  | 'subscription'
  | 'aiEnabled'
  | 'owner.name'
  | 'owner.email'
  | 'owner.password';

export type ParseNewTenantResult =
  | { ok: true; value: NewTenantInput }
  | { ok: false; field: NewTenantField | 'body' };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_MAX = 254;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const inRange = (s: string, min: number, max: number) => s.length >= min && s.length <= max;

export function parseNewTenantInput(body: unknown): ParseNewTenantResult {
  if (!isRecord(body)) return { ok: false, field: 'body' };

  const tenantName = typeof body.tenantName === 'string' ? body.tenantName.trim() : '';
  if (!inRange(tenantName, 2, 100)) return { ok: false, field: 'tenantName' };

  const subscription = body.subscription ?? 'free';
  if (subscription !== 'free' && subscription !== 'pro') return { ok: false, field: 'subscription' };

  const aiEnabled = body.aiEnabled ?? true;
  if (typeof aiEnabled !== 'boolean') return { ok: false, field: 'aiEnabled' };

  // A missing or non-object owner is reported against the first owner field.
  const owner = isRecord(body.owner) ? body.owner : {};

  const name = typeof owner.name === 'string' ? owner.name.trim() : '';
  if (!inRange(name, 1, 100)) return { ok: false, field: 'owner.name' };

  const email = typeof owner.email === 'string' ? owner.email.trim().toLowerCase() : '';
  if (email.length > EMAIL_MAX || !EMAIL_PATTERN.test(email)) return { ok: false, field: 'owner.email' };

  const password = typeof owner.password === 'string' ? owner.password : '';
  if (!inRange(password, 8, 128)) return { ok: false, field: 'owner.password' };

  return {
    ok: true,
    value: { tenantName, subscription, aiEnabled, owner: { name, email, password } },
  };
}
