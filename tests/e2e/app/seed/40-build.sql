-- App E2E seed for the AGENT / FLOW BUILDER, KNOWLEDGE and VISITOR WIDGET specs
-- (agent*.spec.ts, knowledge.spec.ts, widget*.spec.ts). LOCAL ONLY: crm_app_e2e in billing-e2e-pg.
-- Touches ONLY tenant d0000000-0000-4000-8000-0000000000d1 ("PT Builder Uji").
-- Re-runnable on its own (delete-then-insert); the specs re-apply it before every test.
SET search_path = crm;
BEGIN;

-- ── wipe this tenant's builder / widget data ─────────────────────────────────
UPDATE "crm_agent_Tenant" SET "activeFlowId" = NULL WHERE id = 'd0000000-0000-4000-8000-0000000000d1';
DELETE FROM "crm_agent_Message" WHERE "sessionId" IN
  (SELECT id FROM "crm_agent_ChatSession" WHERE "tenantId" = 'd0000000-0000-4000-8000-0000000000d1');
DELETE FROM "crm_agent_ChatSession" WHERE "tenantId" = 'd0000000-0000-4000-8000-0000000000d1';
DELETE FROM "crm_agent_VisitorProfile" WHERE "tenantId" = 'd0000000-0000-4000-8000-0000000000d1';
DELETE FROM "crm_agent_KnowledgeDocument" WHERE "tenantId" = 'd0000000-0000-4000-8000-0000000000d1';
DELETE FROM "crm_agent_Intent" WHERE "flowId" IN
  (SELECT id FROM "crm_agent_Flow" WHERE "tenantId" = 'd0000000-0000-4000-8000-0000000000d1');
DELETE FROM "crm_agent_Flow" WHERE "tenantId" = 'd0000000-0000-4000-8000-0000000000d1';

-- ── flows ────────────────────────────────────────────────────────────────────
-- d1f…01 drives the public widget (Tenant.activeFlowId): a welcome menu plus fixedReply intents, so
-- every reply is deterministic without an LLM (tenant aiEnabled = false).
INSERT INTO "crm_agent_Flow" (id, "tenantId", name, description, config, metadata, "createdAt", "updatedAt") VALUES
 ('d1f00000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-0000000000d1', 'Bot Widget Uji', 'Bot untuk widget publik',
  '{"name":"Asisten Uji","description":"Bot untuk widget publik","language":"en","systemPrompt":"RAHASIA-PROMPT-UJI","welcomeMessage":"Halo! Silakan pilih menu di bawah.","welcomeMessageType":"options","welcomeMessageOptions":"Harga|Menu: Harga, Lokasi|Menu: Lokasi","defaultResponse":"Maaf, saya belum mengerti. Silakan pilih menu.","defaultResponseType":"text"}',
  '{}', now() - interval '50 minutes', now() - interval '50 minutes'),
 ('d1f00000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-0000000000d1', 'Bot Builder Uji', 'Flow untuk uji builder',
  '{"name":"Bot Builder Uji","description":"Flow untuk uji builder","welcomeMessage":"Selamat datang di builder","welcomeMessageType":"text","systemPrompt":"Kamu asisten uji.","humanPrompt":"User says: {input}","defaultResponse":"Fallback builder: AI tidak tersedia","defaultResponseType":"text"}',
  '{}', now() - interval '40 minutes', now() - interval '40 minutes'),
 ('d1f00000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-0000000000d1', 'Bot Metadata Uji', 'Flow hasil sinkronisasi',
  '{"name":"Bot Metadata Uji","description":"Flow hasil sinkronisasi"}',
  '{"sourceHash":"sha-uji-123","nodes":[],"edges":[]}', now() - interval '30 minutes', now() - interval '30 minutes'),
 ('d1f00000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-0000000000d1', 'Bot Pengetahuan Uji', 'Flow dengan dokumen',
  '{"name":"Bot Pengetahuan Uji","description":"Flow dengan dokumen"}',
  '{}', now() - interval '20 minutes', now() - interval '20 minutes'),
 ('d1f00000-0000-4000-8000-000000000005', 'd0000000-0000-4000-8000-0000000000d1', 'Bot Pustaka Uji', 'Flow tanpa dokumen',
  '{"name":"Bot Pustaka Uji","description":"Flow tanpa dokumen"}',
  '{}', now() - interval '10 minutes', now() - interval '10 minutes');

-- ── intents ──────────────────────────────────────────────────────────────────
INSERT INTO "crm_agent_Intent" (id, "flowId", name, "trainingPhrases", "responseType", response, options, metadata, "createdAt", "updatedAt") VALUES
 ('d1e00000-0000-4000-8000-000000000011', 'd1f00000-0000-4000-8000-000000000001', 'Menu: Harga', ARRAY['harga','berapa harga'], 'options',
  'Harga mulai Rp 1.000.000 per bulan.', 'Lokasi|Menu: Lokasi', '{"fixedReply":true}', now(), now()),
 ('d1e00000-0000-4000-8000-000000000012', 'd1f00000-0000-4000-8000-000000000001', 'Menu: Lokasi', ARRAY['lokasi','alamat'], 'text',
  'Kantor kami di Jakarta Selatan.', NULL, '{"fixedReply":true}', now(), now()),
 ('d1e00000-0000-4000-8000-000000000021', 'd1f00000-0000-4000-8000-000000000002', 'Sapaan', ARRAY['halo','hai'], 'text',
  'Halo juga! Ada yang bisa dibantu?', NULL, '{"customPayload":""}', now(), now()),
 ('d1e00000-0000-4000-8000-000000000022', 'd1f00000-0000-4000-8000-000000000002', 'Pilih Paket', ARRAY['paket'], 'options',
  'Silakan pilih paket:', 'Basic|Paket Basic, Premium', '{"customPayload":""}', now(), now()),
 ('d1e00000-0000-4000-8000-000000000031', 'd1f00000-0000-4000-8000-000000000003', 'City Directory: Jakarta', ARRAY['jakarta'], 'text',
  'Pusat layanan Jakarta.', NULL, '{"fixedReply":true,"centre":"Jakarta Pusat","category":"sales","customPayload":""}', now(), now());

-- ── knowledge documents (flow d1f…04; d1f…05 starts empty and links from the library) ──────────
INSERT INTO "crm_agent_KnowledgeDocument" (id, "flowId", "tenantId", "metaName", description, category, tags, filename, "fileType", status, "chunkCount", "proxyDocId", "errorMsg", "createdAt", "updatedAt") VALUES
 ('d1d00000-0000-4000-8000-000000000041', 'd1f00000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-0000000000d1',
  'Dokumen Siap Uji', 'Siap dipakai', 'FAQ', ARRAY['uji'], 'siap.txt', 'txt', 'ready', 5, 'd1-proxy-doc-ready-1', NULL, now() - interval '3 minutes', now()),
 ('d1d00000-0000-4000-8000-000000000042', 'd1f00000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-0000000000d1',
  'Dokumen Proses Uji', NULL, NULL, ARRAY[]::text[], 'proses.pdf', 'pdf', 'pending', 0, NULL, NULL, now() - interval '2 minutes', now()),
 ('d1d00000-0000-4000-8000-000000000043', 'd1f00000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-0000000000d1',
  'Dokumen Gagal Uji', NULL, NULL, ARRAY[]::text[], 'gagal.docx', 'docx', 'failed', 0, NULL, 'Proxy error: 500', now() - interval '1 minute', now());

-- ── tenant settings (theme for the widget, deterministic bot, no AI) ─────────
-- The logo is an inline data URI so the widget never loads an external image.
UPDATE "crm_agent_Tenant" SET
  name = 'PT Builder Uji',
  "aiEnabled" = false,
  "aiSystemPrompt" = NULL,
  "humanHandoffEnabled" = true,
  "fallbackEmail" = NULL,
  "handoffAgentId" = NULL,
  "activeFlowId" = 'd1f00000-0000-4000-8000-000000000001',
  "themeBrandColor" = '#0a7d5a',
  "themeUserBubbleColor" = '#0a7d5a',
  "themeBotBubbleColor" = '#ffffff',
  "themeBrandLogo" = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2240%22 height=%2240%22%3E%3Crect width=%2240%22 height=%2240%22 fill=%22%230a7d5a%22/%3E%3C/svg%3E',
  "botAvatarUrl" = NULL,
  "widgetPosition" = 'right',
  "widgetIconUrl" = NULL,
  "visitorConfig" = '{}',
  "updatedAt" = now()
WHERE id = 'd0000000-0000-4000-8000-0000000000d1';
COMMIT;
