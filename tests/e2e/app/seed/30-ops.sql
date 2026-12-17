-- App E2E seed for the OPS area (dashboard, visitors, integration, settings). LOCAL ONLY:
-- applied by tests/e2e/app/run.sh to database crm_app_e2e (billing-e2e-pg). Re-runnable on its own:
--   bash tests/e2e/app/run.sh seed tests/e2e/app/seed/30-ops.sql
-- Touches ONLY tenant c0000000-0000-4000-8000-0000000000c1 ("PT Ops Uji"), its two seeded users
-- (reset to the base state) and users created by the ops specs (emails ending @ops-e2e.local).
SET search_path = crm;
BEGIN;

-- ── Clean up (delete-then-insert) ──────────────────────────────────────────────
UPDATE "crm_agent_Tenant" SET "handoffAgentId" = NULL WHERE id = 'c0000000-0000-4000-8000-0000000000c1';
DELETE FROM "crm_agent_Message" WHERE "sessionId" IN
  (SELECT id FROM "crm_agent_ChatSession" WHERE "tenantId" = 'c0000000-0000-4000-8000-0000000000c1');
DELETE FROM "crm_agent_ChatSession"    WHERE "tenantId" = 'c0000000-0000-4000-8000-0000000000c1';
DELETE FROM "crm_agent_VisitorProfile" WHERE "tenantId" = 'c0000000-0000-4000-8000-0000000000c1';
DELETE FROM "crm_agent_Asset"          WHERE "tenantId" = 'c0000000-0000-4000-8000-0000000000c1';
DELETE FROM "crm_agent_AuditLog" WHERE
     "userId"        IN (SELECT id FROM "crm_agent_User" WHERE "tenantId" = 'c0000000-0000-4000-8000-0000000000c1' OR lower(email) LIKE '%@ops-e2e.local')
  OR "performedById" IN (SELECT id FROM "crm_agent_User" WHERE "tenantId" = 'c0000000-0000-4000-8000-0000000000c1' OR lower(email) LIKE '%@ops-e2e.local');
DELETE FROM "crm_agent_User" WHERE lower(email) LIKE '%@ops-e2e.local';

-- ── Tenant back to its defaults ────────────────────────────────────────────────
UPDATE "crm_agent_Tenant" SET
  name = 'PT Ops Uji', subscription = 'free', "aiEnabled" = false, "aiSystemPrompt" = NULL,
  "humanHandoffEnabled" = true, "fallbackEmail" = NULL, "handoffAgentId" = NULL, "activeFlowId" = NULL,
  "themeBrandColor" = '#801517', "themeUserBubbleColor" = '#801517', "themeBotBubbleColor" = '#ffffff',
  "themeBrandLogo" = NULL, "botAvatarUrl" = NULL, "widgetPosition" = 'right', "widgetIconUrl" = NULL,
  "visitorConfig" = '{}', "updatedAt" = now()
WHERE id = 'c0000000-0000-4000-8000-0000000000c1';

-- Seeded ops users back to the base state (password E2e-Pass-123!, active)
UPDATE "crm_agent_User" SET
  password = '$2b$10$F88vQQq9VYmPzyp8D/Lt7ec8GMJo6yWPqpVTv94te9C5W4yMcEdCW', "isActive" = true,
  name = CASE id WHEN 'u-ops-bp' THEN 'Ops Partner' ELSE 'Ops Agent' END,
  email = CASE id WHEN 'u-ops-bp' THEN 'ops.partner@app-e2e.local' ELSE 'ops.agent@app-e2e.local' END,
  role = CASE id WHEN 'u-ops-bp' THEN 'BUSINESS_PARTNER'::"UserRole" ELSE 'AGENT'::"UserRole" END,
  "updatedAt" = now()
WHERE id IN ('u-ops-bp', 'u-ops-ag');

-- ── Chat sessions (statuses + ratings drive the dashboard cards) ─────────────────
-- closed: s1 (agent, 5★), s2 (AI, 5★), s3 (agent, unrated), s7 (AI, 4★)   queue: s4   bot: s5   agent: s6
INSERT INTO "crm_agent_ChatSession" (id, "tenantId", "contactId", channel, status, rating, review, "assignedAgentId", "closedAt", "createdAt", "updatedAt") VALUES
 ('ops-s1', 'c0000000-0000-4000-8000-0000000000c1', 'ops-v-hot-1',   'widget',   'closed', 5,    'Pelayanan cepat ops-review-1', 'u-ops-ag', now() - interval '3 hours', now() - interval '2 days',  now() - interval '3 hours'),
 ('ops-s2', 'c0000000-0000-4000-8000-0000000000c1', 'ops-v-warm',    'widget',   'closed', 5,    'Bot sangat membantu ops-review-2', NULL,  now() - interval '5 hours', now() - interval '1 day',   now() - interval '5 hours'),
 ('ops-s3', 'c0000000-0000-4000-8000-0000000000c1', 'ops-v-hot-2',   'whatsapp', 'closed', NULL, NULL,                           'u-ops-ag', now() - interval '6 hours', now() - interval '1 day',   now() - interval '6 hours'),
 ('ops-s4', 'c0000000-0000-4000-8000-0000000000c1', 'ops-v-cold-anon-7f3a91', 'widget', 'queue', NULL, NULL,                   NULL,       NULL,                       now() - interval '2 hours', now() - interval '2 hours'),
 ('ops-s5', 'c0000000-0000-4000-8000-0000000000c1', 'ops-v-hot-1',   'widget',   'bot',    NULL, NULL,                           NULL,       NULL,                       now() - interval '1 hour',  now() - interval '1 hour'),
 ('ops-s6', 'c0000000-0000-4000-8000-0000000000c1', 'ops-v-hot-2',   'widget',   'agent',  NULL, NULL,                           'u-ops-ag', NULL,                       now() - interval '30 minutes', now() - interval '30 minutes'),
 ('ops-s7', 'c0000000-0000-4000-8000-0000000000c1', 'ops-v-support', 'widget',   'closed', 4,    'Cukup baik ops-review-3',      NULL,       now() - interval '8 hours', now() - interval '3 days',  now() - interval '8 hours');

INSERT INTO "crm_agent_Message" (id, "sessionId", "senderType", content, "createdAt") VALUES
 ('ops-m1',  'ops-s1', 'user',  'Halo, berapa harga paket pro?',                       now() - interval '2 days'),
 ('ops-m2',  'ops-s1', 'bot',   'Ops bot reply satu: paket pro mulai 1 juta',          now() - interval '2 days' + interval '1 minute'),
 ('ops-m3',  'ops-s1', 'agent', 'Saya bantu jadwalkan demo ya',                        now() - interval '2 days' + interval '5 minutes'),
 ('ops-m4',  'ops-s2', 'user',  'Jam buka kantor?',                                    now() - interval '1 day'),
 ('ops-m5',  'ops-s2', 'bot',   'Ops bot reply dua: kami buka 08.00-17.00',            now() - interval '1 day' + interval '1 minute'),
 ('ops-m6',  'ops-s3', 'user',  'Butuh bantuan integrasi',                             now() - interval '1 day'),
 ('ops-m7',  'ops-s4', 'user',  'Saya mau bicara dengan agen',                         now() - interval '2 hours'),
 ('ops-m8',  'ops-s5', 'user',  'Apakah ada diskon?',                                  now() - interval '1 hour'),
 ('ops-m9',  'ops-s5', 'bot',   'Ops bot reply tiga: <b>diskon</b> 10% bulan ini',     now() - interval '1 hour' + interval '1 minute'),
 ('ops-m10', 'ops-s6', 'user',  'Halo agen',                                           now() - interval '30 minutes'),
 ('ops-m11', 'ops-s7', 'user',  'Lupa password',                                       now() - interval '3 days');

-- ── Visitor profiles (one per lead class; contactIds link to the sessions above) ───
INSERT INTO "crm_agent_VisitorProfile" (id, "tenantId", "contactId", name, email, phone, latitude, longitude, city, country,
  "referrerUrl", "pageUrl", "utmSource", "utmMedium", "utmCampaign", "deviceType", "browserName", os,
  "leadClassification", "leadScore", "topicsDiscussed", "lastIntent", sessions, "messageCount", "lastSeenAt", "createdAt", "updatedAt") VALUES
 ('ops-vp-hot-1', 'c0000000-0000-4000-8000-0000000000c1', 'ops-v-hot-1', 'Budi Hartono', 'budi.hot@ops-visitor.test', '+6281100001111',
   -6.2, 106.816666, 'Jakarta', 'Indonesia', 'https://www.google.com/search?q=crm', 'https://shop.ops-visitor.test/pricing',
   'google', 'cpc', 'promo-desember', 'mobile', 'Chrome', 'Android',
   'hot_lead', 92, ARRAY['harga paket','demo produk'], 'pricing', 2, 5, now() - interval '10 minutes', now() - interval '2 days', now()),
 ('ops-vp-hot-2', 'c0000000-0000-4000-8000-0000000000c1', 'ops-v-hot-2', 'Citra Lestari', 'citra@ops-visitor.test', NULL,
   NULL, NULL, NULL, NULL, NULL, 'https://shop.ops-visitor.test/', NULL, NULL, NULL, 'desktop', 'Firefox', 'Windows',
   'hot_lead', 80, ARRAY['integrasi'], 'integration', 2, 2, now() - interval '20 minutes', now() - interval '1 day', now()),
 ('ops-vp-warm', 'c0000000-0000-4000-8000-0000000000c1', 'ops-v-warm', 'Dewi Warmasari', 'dewi.warm@ops-visitor.test', '+6281200002222',
   NULL, NULL, NULL, NULL, NULL, NULL, 'facebook', NULL, NULL, 'desktop', 'Safari', 'macOS',
   'warm', 55, ARRAY[]::text[], NULL, 1, 2, now() - interval '30 minutes', now() - interval '1 day', now()),
 ('ops-vp-booking', 'c0000000-0000-4000-8000-0000000000c1', 'ops-v-booking', 'Eko Bookingsyah', 'eko.booking@ops-visitor.test', NULL,
   NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'tablet', 'Edge', 'iPadOS',
   'booking', 75, ARRAY['reservasi'], 'booking', 1, 1, now() - interval '40 minutes', now() - interval '1 day', now()),
 ('ops-vp-support', 'c0000000-0000-4000-8000-0000000000c1', 'ops-v-support', 'Fajar Supriadi', 'fajar.support@ops-visitor.test', NULL,
   NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'desktop', 'Chrome', 'Linux',
   'support', 30, ARRAY['reset password'], 'support', 1, 1, now() - interval '50 minutes', now() - interval '3 days', now()),
 ('ops-vp-cold', 'c0000000-0000-4000-8000-0000000000c1', 'ops-v-cold-anon-7f3a91', NULL, NULL, NULL,
   NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'mobile', NULL, NULL,
   'cold', 0, ARRAY[]::text[], NULL, 1, 1, now() - interval '60 minutes', now() - interval '2 hours', now());

COMMIT;
