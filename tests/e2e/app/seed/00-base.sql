-- App E2E base seed. LOCAL ONLY: applied by tests/e2e/app/run.sh to database crm_app_e2e in the
-- billing-e2e-pg container (127.0.0.1:55440, schema crm). Never run elsewhere.
-- One tenant per spec area so specs never see each other's data. Area files (seed/10-*.sql …)
-- add rows for their own tenant only and must be re-runnable on their own (delete-then-insert).
-- Prisma DateTime columns are `timestamp(3) without time zone` holding UTC.
SET search_path = crm;
BEGIN;
TRUNCATE "crm_agent_Message", "crm_agent_ChatSession", "crm_agent_VisitorProfile", "crm_agent_AuditLog",
         "crm_agent_PasswordResetToken", "crm_agent_Intent", "crm_agent_KnowledgeDocument", "crm_agent_Flow",
         "crm_agent_Integration", "crm_agent_Asset", "crm_agent_SessionContext", "crm_agent_MessageQueue",
         "crm_agent_User", "crm_agent_Tenant" CASCADE;

INSERT INTO "crm_agent_Tenant" (id, name, subscription, "aiEnabled", "createdAt", "updatedAt") VALUES
 ('a0000000-0000-4000-8000-0000000000a1', 'PT Auth Uji',    'pro',  false, now(), now()),
 ('b0000000-0000-4000-8000-0000000000b1', 'PT Inbox Uji',   'pro',  false, now(), now()),
 ('c0000000-0000-4000-8000-0000000000c1', 'PT Ops Uji',     'free', false, now(), now()),
 ('d0000000-0000-4000-8000-0000000000d1', 'PT Builder Uji', 'pro',  false, now(), now());

-- password for every account: E2e-Pass-123!  (bcryptjs, cost 10)
INSERT INTO "crm_agent_User" (id, email, password, name, role, "tenantId", "isActive", "createdAt", "updatedAt") VALUES
 ('u-sa',       'superadmin@app-e2e.local',    '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW', 'Uji Super Admin',     'SUPER_ADMIN',      NULL, true, now(), now()),
 ('u-auth-bp',  'auth.partner@app-e2e.local',  '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW', 'Auth Partner',        'BUSINESS_PARTNER', 'a0000000-0000-4000-8000-0000000000a1', true,  now(), now()),
 ('u-auth-ag',  'auth.agent@app-e2e.local',    '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW', 'Auth Agent',          'AGENT',            'a0000000-0000-4000-8000-0000000000a1', true,  now(), now()),
 ('u-auth-off', 'auth.inactive@app-e2e.local', '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW', 'Auth Inactive',       'AGENT',            'a0000000-0000-4000-8000-0000000000a1', false, now(), now()),
 ('u-inb-bp',   'inbox.partner@app-e2e.local', '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW', 'Inbox Partner',       'BUSINESS_PARTNER', 'b0000000-0000-4000-8000-0000000000b1', true,  now(), now()),
 ('u-inb-ag1',  'inbox.agent1@app-e2e.local',  '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW', 'Inbox Agent Satu',    'AGENT',            'b0000000-0000-4000-8000-0000000000b1', true,  now(), now()),
 ('u-inb-ag2',  'inbox.agent2@app-e2e.local',  '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW', 'Inbox Agent Dua',     'AGENT',            'b0000000-0000-4000-8000-0000000000b1', true,  now(), now()),
 ('u-ops-bp',   'ops.partner@app-e2e.local',   '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW', 'Ops Partner',         'BUSINESS_PARTNER', 'c0000000-0000-4000-8000-0000000000c1', true,  now(), now()),
 ('u-ops-ag',   'ops.agent@app-e2e.local',     '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW', 'Ops Agent',           'AGENT',            'c0000000-0000-4000-8000-0000000000c1', true,  now(), now()),
 ('u-bld-bp',   'build.partner@app-e2e.local', '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW', 'Builder Partner',     'BUSINESS_PARTNER', 'd0000000-0000-4000-8000-0000000000d1', true,  now(), now()),
 ('u-bld-ag',   'build.agent@app-e2e.local',   '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW', 'Builder Agent',       'AGENT',            'd0000000-0000-4000-8000-0000000000d1', true,  now(), now());
COMMIT;
