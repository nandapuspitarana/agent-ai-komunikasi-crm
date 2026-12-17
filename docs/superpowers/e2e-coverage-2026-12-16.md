# Cakupan end-to-end — 2026-12-16

Semua fitur dashboard CRM sekarang punya E2E Playwright di harness lokal terisolasi `tests/e2e/app/`.
Suite billing lama (`tests/e2e/admin-billing/`) tetap terpisah.
Tidak ada data yang ditulis ke DB bersama: semua berjalan di Postgres lokal (container `billing-e2e-pg`, database `crm_app_e2e`), stub proxy `:8210`, dan `next dev` `:3901`.

## Cara menjalankan

Git Bash, dari root repo:

```bash
bash tests/e2e/app/run.sh            # up + seed + semua test + down
bash tests/e2e/app/run.sh up         # nyalakan DB + seed + stub + next dev (blok sampai dihentikan)
bash tests/e2e/app/run.sh test [file...]
bash tests/e2e/app/run.sh seed [seed/NN-area.sql]
bash tests/e2e/app/run.sh down
```

Catatan:
- `next dev` menolak jalan kalau dev server lain memegang `.next/dev/lock` di checkout ini.
- Kalau begitu, jalankan `up` dari salinan repo: `git archive HEAD` ditambah junction `node_modules` dan `turbopack.root` yang dilebarkan. `test` tetap dijalankan dari repo.
- Jangan jalankan suite billing dan suite app bersamaan: port dan container-nya sama.

Struktur:
- `seed/00-base.sql` membuat satu tenant per area (Auth, Inbox, Ops, Builder) beserta akunnya. Kata sandi semua akun: `E2e-Pass-123!`.
- `seed/10-auth.sql`, `20-inbox.sql`, `30-ops.sql`, `40-build.sql` hanya menyentuh tenant area masing-masing dan bisa dijalankan ulang.
- `seed/50-csflow.sql` membuat tenant "PT CS Flow Uji" (flow CS dimuat oleh `scripts/docker/sync-knowledge.js`, persis seperti container produksi) dan "PT Sales Flow Uji" + partnernya (flow sales di-import lewat API builder).
- Setiap spec me-reseed areanya sendiri, jadi test bisa diulang dalam urutan apa pun.

Batasan harness:
- Tidak ada realtime Supabase, LLM, maupun email keluar. Proxy hanya melayani endpoint usage billing.
- Jalur yang bergantung pada layanan itu diuji di sisi penanganan error, atau diverifikasi lewat DB dan reload.

## Matriks cakupan

| Area | Spec | Test | Yang diuji |
|---|---|---|---|
| Harness | `00-smoke.spec.ts` | 1 | semua akun seed bisa login |
| Login & logout | `auth-login.spec.ts` | 11 | login UI, email beda huruf, password salah / akun nonaktif / email tak dikenal, logout, 401 setelah logout |
| Middleware & locale | `auth-middleware.spec.ts` | 25 | semua halaman dashboard terlindung (termasuk halaman tak dikenal), locale dari path, file `public/` tanpa redirect, user dinonaktifkan langsung kehilangan sesi |
| Lupa / reset password | `auth-password-reset.spec.ts` | 15 | token 64-hex 1 jam disimpan sebagai SHA-256, respons tidak membocorkan akun, token kedaluwarsa / terpakai / tak dikenal, alur penuh sampai login |
| RBAC & isolasi tenant | `auth-rbac.spec.ts` | 18 | menu per role, 403 untuk admin API, 401 tanpa sesi, isolasi chat / visitor / users / tenant, partner tak bisa mengubah partner lain, role/tenant baru berlaku tanpa login ulang |
| Admin: tambah tenant | `admin-tenants.spec.ts` | 8 | dialog dan fokus, validasi browser dan server, buat tenant + owner + audit, duplikat 409, email di-lowercase, owner bisa login, partner 403 |
| Inbox | `inbox.spec.ts` | 13 | daftar per tenant, seleksi di URL, badge status, ambil chat + balas (Enter / Shift+Enter), draft per chat, tutup, transfer, hak AGENT vs partner |
| Inbox: kategori | `inbox-category.spec.ts` | 6 | picker, badge "oleh X", tab filter + hitungan, `?cat=`, Apply saran, API, rollback saat 500 |
| Inbox: keamanan | `inbox-security.spec.ts` | 2 | payload XSS tersanitasi saat dimuat dan saat dikirim |
| Inbox: mobile | `inbox-mobile.spec.ts` | 3 | 390x844: daftar → chat → kembali, deep link, pesan panjang dibungkus |
| Dashboard | `dashboard.spec.ts` | 10 | kartu vs SQL, skeleton, rating, tab AI, AI cost saat proxy gagal |
| Visitors | `visitors.spec.ts` | 12 | daftar per tenant, pencarian, filter, drawer detail, badge hot-lead, API |
| Integrasi | `integration.spec.ts` | 9 | tenant id + copy, snippet HTML, `/widget.js`, config widget, tes email tanpa provider, assets API |
| Settings: users | `settings-users.spec.ts` | 18 | partner buat / edit / nonaktifkan / hapus agen, ganti password, batasan partner, AGENT 403, audit `USER_DELETED` |
| Settings: tenant | `settings-tenant.spec.ts` | 8 | nama, system prompt, handoff, form funnel, bahasa widget, geolokasi, email & SMTP |
| Agent (flow) | `agent.spec.ts` | 15 | daftar, buat, ubah nama, aktifkan, hapus, export / import JSON, isolasi tenant, AGENT 403 |
| Builder | `agent-builder.spec.ts` | 4 | buka flow, intent 4 tipe disimpan dan identik setelah reload, edit / hapus |
| Test chat | `agent-testchat.spec.ts` | 4 | tanpa AI: respons intent atau fallback agen, Quick Reply deterministik |
| Knowledge | `knowledge.spec.ts` | 10 | status ready / pending / failed, upload saat proxy 404, hapus, tautkan dari library, AGENT 403, isolasi tenant |
| Widget pengunjung | `widget.spec.ts` | 10 | tema tenant, pesan → sesi + balasan intent, quick reply menyimpan label, fallback, handoff, form kontak, HTML tidak dieksekusi, sesi muncul di inbox |
| Flow bot | `bot-flows.spec.ts` | 4 | flow CS Support (64 intent): 44 jalur tombol via API + 107 klik di UI widget; flow sales (333 intent) di-import partner lalu 338 nilai tombol dijawab intent yang benar |
| Billing (suite lama) | `tests/e2e/admin-billing/*` | 46 | dashboard penagihan Super Admin (jam dibekukan ke 2026-11-20) |

Belum tercakup:
- Push realtime, jawaban AI dan ingest dokumen yang berhasil, serta pengiriman email (layanannya tidak ada di harness).
- Tampilan Flow Diagram (React Flow), unggah logo / avatar dengan crop, dan tab Insight (masih placeholder).
- Suite lama `tests/e2e/{login,quick-chat,ai-chat,crud-bot}.spec.ts` menembak `localhost:8201`, yang terhubung ke DB bersama, jadi tidak dijalankan di sini. Cakupannya sudah tergantikan oleh suite app.

## Bug produk yang ditemukan

Awalnya setiap bug punya test `test.fail()` dengan komentar `// BUG:`. Semua bug di bawah sudah diperbaiki, jadi `test.fail()` dilepas dan komentarnya menjadi `// Regression guard (was a bug):`. Tidak ada `test.fail()` yang tersisa.

### Sudah diperbaiki (belum di-commit, oleh sesi induk) — `test.fail` sudah dilepas

1. Pesan bot dan sistem tampil sebagai agen setelah dimuat (`api/chat/sessions/route.ts`).
2. API pesan menerima pesan berisi spasi saja (`api/chat/messages/route.ts`).
3. AGENT bisa merebut sesi agen lain lewat claim (`claim/route.ts`).
4. Viewer yang hanya memantau tetap ditawari Close, dan API close menerimanya (`close/route.ts`, inbox `page.tsx`).
5. Kata panjang meluber di layar 390px (inbox `page.tsx`).
6. Email user disimpan apa adanya dan duplikat beda huruf lolos. Ini sudah di-commit di `a6f2963`.

### Diperbaiki di sesi ini (belum di-commit)

**Keamanan dan hak akses**
- `PUT /api/tenant` kini hanya untuk Super Admin dan partner. `GET` menyembunyikan rahasia email (SMTP, Gmail, Azure) dari AGENT (`src/lib/tenant-secrets.ts`).
- Middleware melindungi semua halaman dashboard secara default, termasuk `/admin`, `/visitors`, dan `/knowledge`. Unit test memeriksa setiap `page.tsx` (`src/lib/route-access.ts`).
- Redirect login memakai locale dari path.
- File `public/` (manifest, ikon, suara notifikasi) tidak lagi diarahkan ke 404.
- Setiap sesi dicek ulang ke DB (`src/auth.ts`, `src/lib/active-session.ts`):
  - User yang dinonaktifkan atau dihapus langsung kehilangan akses.
  - Perubahan role dan tenant langsung berlaku, tanpa perlu login ulang.
- Token reset password disimpan sebagai SHA-256 (`src/lib/reset-token.ts`), sekali pakai secara atomik, dan hanya di-log di mode development.
- Import flow dan tautkan dokumen library hanya untuk Super Admin dan partner. Tombolnya disembunyikan dari AGENT.
- Batas akses partner di `/api/users/[id]`:
  - Partner hanya bisa mengubah atau menghapus AGENT di tenantnya sendiri, dan membaca serta mengubah akunnya sendiri.
  - Partner tanpa tenant tidak lagi cocok dengan akun Super Admin.
- `POST /api/users`: password minimal 8 karakter.

**Data dan perilaku**
- Simpan flow tidak lagi menghapus metadata intent maupun flow (`src/lib/flow-save.ts`). Posisi canvas kini ikut tersimpan.
- Handoff dari widget menyet `handoffRequested`. Statistik billing tidak memakai flag ini, jadi angkanya tidak berubah.
- Test chat saat AI offline memakai respons intent yang cocok, atau fallback agen kalau tidak ada.
- Audit `USER_DELETED` kini tersimpan. Sebelumnya FK `userId` ke user yang baru dihapus membuat insert gagal tanpa suara.

**UI**
- Settings:
  - Partner bisa menonaktifkan dan menghapus agen.
  - AGENT tidak melihat tab manajemen user.
  - Tab audit hanya untuk Super Admin, dan error ditampilkan.
- Dashboard:
  - Bintang CSAT sesuai skor.
  - Leaderboard kosong tidak lagi berisi nama palsu.
  - Badge Live / Not connected sesuai status.
- Visitors:
  - Filter "Score > N" benar.
  - Ada paging.
  - Drawer tidak lagi menampilkan " on ".
  - Input halaman dan skor dibatasi.
- Snippet WordPress memuat tenant id.

### Keterbatasan yang ditutup setelah PR diperbarui (2026-12-16)
- `wp-plugin/saas-crm-agent.php` tidak lagi jatuh ke `default-tenant`:
  - Tenant ID dan Server URL diisi di Settings › CRM Agent Widget, atau lewat konstanta `SAAS_CRM_AGENT_TENANT_ID` / `SAAS_CRM_AGENT_API_URL` di `wp-config.php`.
  - Selama Tenant ID kosong, widget tidak dipasang.
  - Diuji dengan `php -l` dan harness WordPress tiruan.
- Tab Knowledge di builder dan halaman `/knowledge` menyembunyikan Upload, Hapus, dan library dari AGENT.
- Settings hanya menampilkan Edit untuk akun yang boleh diubah lewat API: diri sendiri dan agen tenant sendiri. Super Admin melihatnya untuk semua akun.
- Middleware tidak lagi menaruh `x-tenant-id` di respons ke browser:
  - Header itu kini dipasang di request yang diteruskan.
  - Header `x-tenant-id` kiriman browser selalu dibuang.
- Nama paket diseragamkan: `planLimitsFor()` di `src/middleware/usage.ts` memetakan `pro`/`premium` ke limit professional, dan nilai yang tak dikenal ke `free`. Seed memakai `pro`.
- E2E baru: 1 test di `settings-users`, 1 di `knowledge`, 1 di `auth-middleware`.
- Unit test baru: `tests/api/usage-plans.test.ts`.

### Catatan deploy
- Token reset yang dibuat sebelum deploy tidak berlaku lagi, karena sekarang disimpan sebagai hash. User cukup meminta link baru.
- Situs WordPress yang memakai plugin lama tanpa mengubah tenant id perlu mengisi Tenant ID setelah update plugin. Sebelumnya situs itu diam-diam memakai tenant demo.

### Diamati tapi belum dijadikan test
- Hapus dokumen di `/knowledge` tidak menghapus baris DB.
- `/knowledge` hanya menampilkan dokumen dari proxy.
- Klik quick reply berulang dalam 2 detik diabaikan oleh dedupe server.
- Di mode dev, forgot-password mengembalikan token.
- `POST /api/chat/sessions/[id]/review` tanpa login (dipakai widget publik).
- Teks halaman login belum masuk kamus i18n.
- Setelah login, user selalu diarahkan ke `/inbox`, bukan ke halaman yang semula diminta.

## Hasil run

Run penuh pertama (server: HEAD `a6f2963` + perbaikan inbox sesi induk), 2026-12-16:
- 192/192 sesuai harapan, termasuk 27 `test.fail` untuk bug yang saat itu masih terbuka.

Run akhir setelah semua perbaikan, 2026-12-16 (server: HEAD `22f9f3a` + semua perubahan yang belum di-commit, termasuk redesign builder milik user):
- **206/206 lolos**: 0 gagal, 0 flaky, 0 `test.fail`, 9,2 menit.
- Selector `agent-builder.spec.ts` dibuat cocok dengan teks builder lama maupun baru.
- `npx vitest run`: 46 file, 681 test lolos. `npm run type-check`: bersih.

Analisis flow bot:
- Analisis statis `userjourney/UserJourney-CS-Support.json`: 64 intent, semuanya terjangkau dari Start, tidak ada target tombol yang hilang.
- Analisis statis `userjourney/UserJourney-Agent.json`: 333 intent dan 338 nilai tombol.
  - Flow ini merutekan lewat training phrase, bukan lewat nama intent.
  - Dengan aturan pencocokan server (nama intent lalu training phrase, persis sama), semua intent terjangkau dan tidak ada tombol yang salah arah.
- Walker baru `scripts/e2e/flow-all-buttons.mjs <baseUrl> <tenantId> <flow.json>` bisa diarahkan ke server mana pun.

Suite billing: 45 lolos, 1 skip (`server-tz`, butuh `BAD_BILLING_TZ`).
