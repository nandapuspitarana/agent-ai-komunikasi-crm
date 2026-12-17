-- Inbox area seed (TENANT.inbox only). LOCAL ONLY: database crm_app_e2e in billing-e2e-pg.
-- Re-runnable on its own: deletes this tenant's Message / ChatSession / VisitorProfile rows, then inserts.
--   bash tests/e2e/app/run.sh seed tests/e2e/app/seed/20-inbox.sql
-- Sessions are listed newest first (createdAt desc), so createdAt fixes the list order:
--   inb-xss, inb-suggest, inb-support, inb-tech, inb-agent1, inb-close, inb-queue, inb-bot (+ inb-closed, never listed).
-- Users (seed/00-base.sql): u-inb-bp partner, u-inb-ag1 "Inbox Agent Satu", u-inb-ag2 "Inbox Agent Dua".
SET search_path = crm;
BEGIN;
DELETE FROM "crm_agent_Message" WHERE "sessionId" IN
  (SELECT id FROM "crm_agent_ChatSession" WHERE "tenantId" = 'b0000000-0000-4000-8000-0000000000b1');
DELETE FROM "crm_agent_ChatSession" WHERE "tenantId" = 'b0000000-0000-4000-8000-0000000000b1';
DELETE FROM "crm_agent_VisitorProfile" WHERE "tenantId" = 'b0000000-0000-4000-8000-0000000000b1';

-- utc(m): a UTC timestamp m minutes ago (Prisma DateTime = timestamp(3) without time zone, UTC)
CREATE TEMP TABLE _t AS SELECT (now() AT TIME ZONE 'utc') AS n;

INSERT INTO "crm_agent_ChatSession"
  (id, "tenantId", "contactId", channel, status, "handoffRequested", "assignedAgentId",
   category, "suggestedCategory", "categorySetById", "categorySetAt", "closedAt", "createdAt", "updatedAt")
SELECT v.id, 'b0000000-0000-4000-8000-0000000000b1', v.contact, v.channel, v.status, v.handoff, v.agent,
       v.cat, v.sugg, v.catby, CASE WHEN v.cat IS NULL THEN NULL ELSE _t.n - interval '1 hour' END,
       CASE WHEN v.status = 'closed' THEN _t.n - interval '10 minutes' END,
       _t.n - (v.age || ' minutes')::interval, _t.n - (v.age || ' minutes')::interval
FROM _t, (VALUES
  -- id            contact          channel     status    handoff agent        cat          sugg     catby       age(min)
  ('inb-closed',   'Citra Selesai', 'widget',   'closed', false, 'u-inb-ag1', NULL,        NULL,    NULL,        500),
  ('inb-bot',      'Budi Bot',      'widget',   'bot',    false, NULL,        NULL,        NULL,    NULL,        400),
  ('inb-queue',    'Sari Antre',    'whatsapp', 'queue',  true,  NULL,        NULL,        NULL,    NULL,        350),
  ('inb-close',    'Hadi Tutup',    'widget',   'agent',  false, 'u-inb-ag1', NULL,        NULL,    NULL,        300),
  ('inb-agent1',   'Andi Agen',     'widget',   'agent',  false, 'u-inb-ag1', NULL,        NULL,    NULL,        250),
  ('inb-tech',     'Eko Teknis',    'widget',   'bot',    false, NULL,        'technical', NULL,    'u-inb-ag2', 200),
  ('inb-support',  'Fajar Support', 'widget',   'agent',  false, 'u-inb-ag2', 'support',   NULL,    'u-inb-bp',  150),
  ('inb-suggest',  'Dewi Saran',    'widget',   'bot',    false, NULL,        NULL,        'sales', NULL,        100),
  ('inb-xss',      'Gita XSS',      'widget',   'bot',    false, NULL,        NULL,        NULL,    NULL,         50)
) AS v(id, contact, channel, status, handoff, agent, cat, sugg, catby, age);

INSERT INTO "crm_agent_Message" (id, "sessionId", "senderType", content, "createdAt")
SELECT v.id, v.sid, v.sender, v.content, _t.n - (v.age || ' minutes')::interval
FROM _t, (VALUES
  ('inb-m-closed-1', 'inb-closed',  'user',   'Terima kasih, sudah beres.',                       499),
  ('inb-m-closed-2', 'inb-closed',  'system', 'Percakapan telah ditutup oleh agen.',              498),
  ('inb-m-bot-1',    'inb-bot',     'user',   'Halo, jam buka kantor kapan?',                     399),
  ('inb-m-bot-2',    'inb-bot',     'bot',    'Kami buka Senin sampai Jumat pukul 08.00-17.00.', 398),
  ('inb-m-queue-1',  'inb-queue',   'user',   'Paket saya belum sampai.',                         349),
  ('inb-m-queue-2',  'inb-queue',   'bot',    'Mohon tunggu, saya hubungkan ke agen.',            348),
  ('inb-m-queue-3',  'inb-queue',   'user',   'Saya mau bicara dengan agen manusia.',             347),
  ('inb-m-close-1',  'inb-close',   'user',   'Bisa minta invoice ulang?',                        299),
  ('inb-m-close-2',  'inb-close',   'agent',  'Sudah saya kirim ulang ke email Anda.',            298),
  ('inb-m-agent1-1', 'inb-agent1',  'user',   'Saya ingin upgrade paket.',                        249),
  ('inb-m-agent1-2', 'inb-agent1',  'agent',  'Baik, saya bantu proses upgrade-nya.',             248),
  ('inb-m-agent1-3', 'inb-agent1',  'user',   'Berapa biayanya per bulan?',                       247),
  ('inb-m-tech-1',   'inb-tech',    'user',   'Aplikasi error saat login.',                       199),
  ('inb-m-tech-2',   'inb-tech',    'bot',    'Coba hapus cache lalu login lagi.',                198),
  ('inb-m-supp-1',   'inb-support', 'user',   'Tagihan saya dobel bulan ini.',                    149),
  ('inb-m-supp-2',   'inb-support', 'agent',  'Kami cek dulu ya, Pak.',                           148),
  ('inb-m-sugg-1',   'inb-suggest', 'user',   'Saya tertarik paket enterprise untuk 50 orang.',   99),
  ('inb-m-sugg-2',   'inb-suggest', 'bot',    'Terima kasih! Tim sales kami akan membantu.',      98),
  ('inb-m-xss-1',    'inb-xss',     'user',
   'Halo <img src=x onerror="window.__xss=1"> <script>window.__xss=2</script> <a href="javascript:window.__xss=3">klik</a> <svg onload="window.__xss=4"></svg> <b>tebal-aman</b>', 49),
  ('inb-m-xss-2',    'inb-xss',     'bot',    '<div onclick="window.__xss=5" style="position:fixed;inset:0">Balasan bot <i>miring-aman</i></div>', 48)
) AS v(id, sid, sender, content, age);

-- Lead panel data; the XSS visitor's name is markup too (rendered as text by React).
INSERT INTO "crm_agent_VisitorProfile"
  (id, "tenantId", "contactId", name, email, city, country, "leadClassification", "leadScore",
   "topicsDiscussed", metadata, sessions, "messageCount", "lastSeenAt", "createdAt", "updatedAt")
SELECT v.id, 'b0000000-0000-4000-8000-0000000000b1', v.contact, v.name, v.email, 'Jakarta', 'Indonesia',
       v.cls, v.score, ARRAY['paket']::text[], '{}'::jsonb, 1, 2, _t.n, _t.n, _t.n
FROM _t, (VALUES
  ('inb-v-suggest', 'Dewi Saran', 'Dewi Saran',                              'dewi@contoh.test', 'hot_lead', 70),
  ('inb-v-xss',     'Gita XSS',   '<img src=x onerror="window.__xss=6">Gita', 'gita@contoh.test', 'cold',     5)
) AS v(id, contact, name, email, cls, score);

DROP TABLE _t;
COMMIT;
