-- CS Support flow tenant for the bot-flow walkers (tests/e2e/app/cs-flow.spec.ts). LOCAL ONLY.
-- The flow itself is loaded by the production loader scripts/docker/sync-knowledge.js (KB_TENANT_ID=this tenant),
-- exactly as a container start does; this file only creates the tenant and clears what the walkers leave behind.
SET search_path = crm;
BEGIN;
DELETE FROM "crm_agent_Message" WHERE "sessionId" IN (SELECT id FROM "crm_agent_ChatSession" WHERE "tenantId" = 'e0000000-0000-4000-8000-0000000000e1');
DELETE FROM "crm_agent_ChatSession" WHERE "tenantId" = 'e0000000-0000-4000-8000-0000000000e1';
DELETE FROM "crm_agent_VisitorProfile" WHERE "tenantId" = 'e0000000-0000-4000-8000-0000000000e1';
INSERT INTO "crm_agent_Tenant" (id, name, subscription, "aiEnabled", "createdAt", "updatedAt")
VALUES ('e0000000-0000-4000-8000-0000000000e1', 'PT CS Flow Uji', 'pro', false, now(), now())
ON CONFLICT (id) DO NOTHING;
-- Second tenant for the sales journey (userjourney/UserJourney-Agent.json), imported through the API by its partner.
DELETE FROM "crm_agent_Message" WHERE "sessionId" IN (SELECT id FROM "crm_agent_ChatSession" WHERE "tenantId" = 'e0000000-0000-4000-8000-0000000000e2');
DELETE FROM "crm_agent_ChatSession" WHERE "tenantId" = 'e0000000-0000-4000-8000-0000000000e2';
DELETE FROM "crm_agent_VisitorProfile" WHERE "tenantId" = 'e0000000-0000-4000-8000-0000000000e2';
INSERT INTO "crm_agent_Tenant" (id, name, subscription, "aiEnabled", "createdAt", "updatedAt")
VALUES ('e0000000-0000-4000-8000-0000000000e2', 'PT Sales Flow Uji', 'pro', false, now(), now())
ON CONFLICT (id) DO NOTHING;
INSERT INTO "crm_agent_User" (id, email, password, name, role, "tenantId", "isActive", "createdAt", "updatedAt")
VALUES ('u-flow-bp', 'flow.partner@app-e2e.local', '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW', 'Flow Partner', 'BUSINESS_PARTNER', 'e0000000-0000-4000-8000-0000000000e2', true, now(), now())
ON CONFLICT (id) DO NOTHING;
COMMIT;
