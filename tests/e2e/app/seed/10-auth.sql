-- App E2E seed for the AUTH / ACCESS CONTROL / ADMIN TENANTS area. LOCAL ONLY (crm_app_e2e in the
-- billing-e2e-pg container). Re-runnable on its own: deletes this area's rows, then inserts them again.
-- Touches only: tenant PT Auth Uji (a0…a1) and its users, the area's second tenant PT Auth Lain (a0…a2,
-- used as "another tenant" for isolation checks), and tenants / owners created by admin-tenants.spec.ts
-- (names 'E2E Auth New %', owner emails 'auth.new.%@app-e2e.local').
-- Password for every account: E2e-Pass-123!  (bcryptjs, cost 10)
-- Reset tokens are stored as the SHA-256 hex of the raw token (src/lib/reset-token.ts), so the seed
-- stores sha256(raw) and the raw values below are what the reset page takes from ?token=.
SET search_path = crm;
BEGIN;

-- 1. Tenants + owners created through "Add tenant" by earlier runs
DELETE FROM "crm_agent_AuditLog" WHERE "userId" IN (SELECT id FROM "crm_agent_User" WHERE lower(email) LIKE 'auth.new.%@app-e2e.local')
   OR "performedById" IN (SELECT id FROM "crm_agent_User" WHERE lower(email) LIKE 'auth.new.%@app-e2e.local');
DELETE FROM "crm_agent_PasswordResetToken" WHERE "userId" IN (SELECT id FROM "crm_agent_User" WHERE lower(email) LIKE 'auth.new.%@app-e2e.local');
DELETE FROM "crm_agent_User" WHERE lower(email) LIKE 'auth.new.%@app-e2e.local';
DELETE FROM "crm_agent_User" WHERE "tenantId" IN (SELECT id FROM "crm_agent_Tenant" WHERE name LIKE 'E2E Auth New %');
DELETE FROM "crm_agent_Tenant" WHERE name LIKE 'E2E Auth New %';

-- 2. Chat / visitor data of this area's two tenants
DELETE FROM "crm_agent_Message" WHERE "sessionId" IN (SELECT id FROM "crm_agent_ChatSession"
  WHERE "tenantId" IN ('a0000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-0000000000a2'));
DELETE FROM "crm_agent_ChatSession" WHERE "tenantId" IN ('a0000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-0000000000a2');
DELETE FROM "crm_agent_VisitorProfile" WHERE "tenantId" IN ('a0000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-0000000000a2');

-- 3. Reset tokens and audit rows of this area's users (logins / resets write audit rows)
DELETE FROM "crm_agent_PasswordResetToken" WHERE "userId" IN (SELECT id FROM "crm_agent_User"
  WHERE "tenantId" IN ('a0000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-0000000000a2'));
DELETE FROM "crm_agent_AuditLog" WHERE "userId" IN ('u-auth-reset', 'u-auth-legacy', 'u-auth2-bp')
   OR "performedById" IN ('u-auth-reset', 'u-auth-legacy', 'u-auth2-bp');
DELETE FROM "crm_agent_User" WHERE id IN ('u-auth-reset', 'u-auth-legacy', 'u-auth2-bp');

-- 4. Tenants (restore PT Auth Uji to its base values, create PT Auth Lain)
INSERT INTO "crm_agent_Tenant" (id, name, subscription, "aiEnabled", "createdAt", "updatedAt") VALUES
 ('a0000000-0000-4000-8000-0000000000a1', 'PT Auth Uji',  'pro',  false, now(), now()),
 ('a0000000-0000-4000-8000-0000000000a2', 'PT Auth Lain', 'free', false, now(), now())
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, subscription = EXCLUDED.subscription, "aiEnabled" = EXCLUDED."aiEnabled", "updatedAt" = now();

-- 5. Users. The three base-seed accounts are restored (password, role, active flag) in case a test changed them.
INSERT INTO "crm_agent_User" (id, email, password, name, role, "tenantId", "isActive", "createdAt", "updatedAt") VALUES
 ('u-auth-bp',     'auth.partner@app-e2e.local',  '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW', 'Auth Partner',  'BUSINESS_PARTNER', 'a0000000-0000-4000-8000-0000000000a1', true,  now(), now()),
 ('u-auth-ag',     'auth.agent@app-e2e.local',    '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW', 'Auth Agent',    'AGENT',            'a0000000-0000-4000-8000-0000000000a1', true,  now(), now()),
 ('u-auth-off',    'auth.inactive@app-e2e.local', '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW', 'Auth Inactive', 'AGENT',            'a0000000-0000-4000-8000-0000000000a1', false, now(), now()),
 -- password-reset target (its password is changed by auth-password-reset.spec.ts)
 ('u-auth-reset',  'auth.reset@app-e2e.local',    '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW', 'Auth Reset',    'AGENT',            'a0000000-0000-4000-8000-0000000000a1', true,  now(), now()),
 -- legacy account stored with a mixed-case email (rows created before emails were lowercased)
 ('u-auth-legacy', 'Auth.Legacy@App-E2E.local',   '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW', 'Auth Legacy',   'AGENT',            'a0000000-0000-4000-8000-0000000000a1', true,  now(), now()),
 -- deactivated while signed in by auth-middleware.spec.ts (restored here)
 ('u-auth-deact',  'auth.deact@app-e2e.local',    '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW', 'Auth Deact',    'AGENT',            'a0000000-0000-4000-8000-0000000000a1', true,  now(), now()),
 -- owner of the "other" tenant
 ('u-auth2-bp',    'auth.other@app-e2e.local',    '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW', 'Auth Other',    'BUSINESS_PARTNER', 'a0000000-0000-4000-8000-0000000000a2', true,  now(), now())
ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, password = EXCLUDED.password, name = EXCLUDED.name, role = EXCLUDED.role,
  "tenantId" = EXCLUDED."tenantId", "isActive" = EXCLUDED."isActive", "updatedAt" = now();

-- 6. Password reset tokens for auth.reset (expiresAt is UTC, like every Prisma DateTime here).
--    The token column holds sha256(raw token) in hex; the raw tokens are in auth-password-reset.spec.ts.
INSERT INTO "crm_agent_PasswordResetToken" (id, "userId", token, "expiresAt", used, "usedAt", "createdAt") VALUES
 ('prt-auth-valid',   'u-auth-reset', encode(sha256(convert_to('e2eauthvalidtoken000000000000000000000000000000000000000000000001', 'UTF8')), 'hex'), (now() AT TIME ZONE 'UTC') + interval '1 day',  false, NULL, now() AT TIME ZONE 'UTC'),
 ('prt-auth-expired', 'u-auth-reset', encode(sha256(convert_to('e2eauthexpiredtoken0000000000000000000000000000000000000000000002', 'UTF8')), 'hex'), (now() AT TIME ZONE 'UTC') - interval '1 hour', false, NULL, (now() AT TIME ZONE 'UTC') - interval '2 hours'),
 ('prt-auth-used',    'u-auth-reset', encode(sha256(convert_to('e2eauthusedtoken000000000000000000000000000000000000000000000003', 'UTF8')), 'hex'),   (now() AT TIME ZONE 'UTC') + interval '1 day',  true, (now() AT TIME ZONE 'UTC') - interval '5 minutes', (now() AT TIME ZONE 'UTC') - interval '10 minutes');

-- 7. One open conversation + visitor per tenant, for tenant-isolation checks
INSERT INTO "crm_agent_VisitorProfile" (id, "tenantId", "contactId", name, email, "leadClassification", "leadScore", "updatedAt") VALUES
 ('vp-auth-own',   'a0000000-0000-4000-8000-0000000000a1', 'auth-contact-own',   'Pengunjung Sendiri', 'own.visitor@app-e2e.local',   'hot_lead', 80, now()),
 ('vp-auth-other', 'a0000000-0000-4000-8000-0000000000a2', 'auth-contact-other', 'Pengunjung Lain',    'other.visitor@app-e2e.local', 'hot_lead', 90, now());

INSERT INTO "crm_agent_ChatSession" (id, "tenantId", "contactId", channel, status, "createdAt", "updatedAt") VALUES
 ('cs-auth-own',   'a0000000-0000-4000-8000-0000000000a1', 'auth-contact-own',   'web', 'queue', now(), now()),
 ('cs-auth-other', 'a0000000-0000-4000-8000-0000000000a2', 'auth-contact-other', 'web', 'queue', now(), now());

INSERT INTO "crm_agent_Message" (id, "sessionId", "senderType", content, "createdAt") VALUES
 ('msg-auth-own',   'cs-auth-own',   'user', 'Halo dari tenant sendiri', now()),
 ('msg-auth-other', 'cs-auth-other', 'user', 'Rahasia tenant lain',      now());
COMMIT;
