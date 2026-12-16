# Kategori Tim Percakapan — Rencana Implementasi

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Percakapan inbox diberi kategori tim (technical/support/sales) yang bisa diubah agen, disarankan otomatis, ditampilkan sebagai badge dan bisa difilter.

**Architecture:** Empat kolom nullable di `ChatSession`. Aturan saran dan filter adalah fungsi murni di
`src/lib/conversation-category.ts`. Route widget hanya mengisi `suggestedCategory` lewat
`updateMany({ where: { id, category: null } })`, sehingga tidak pernah menimpa pilihan agen. Agen
mengubah kategori lewat route `PATCH` baru. Inbox memperbaruinya secara optimistis dan mendapat
sinkronisasi lewat handler realtime `UPDATE` yang sudah ada.

**Tech Stack:** Next.js 16 App Router, React 19, Prisma 5 (Postgres skema `crm`), vitest, Tailwind v4.

**Spec:** `docs/superpowers/specs/2026-12-16-kategori-percakapan-design.md`

## Global Constraints
- Nilai kategori persis: `technical`, `support`, `sales`. `null` berarti belum dikategorikan.
- Alur auth/realtime tidak diubah: `src/lib/supabase-client.ts`, `/api/realtime/token`, dan `setRealtimeTokenSource`.
- Balasan bot dan widget pengunjung tidak berubah. Perubahan kategori tidak membuat pesan sistem.
- `prisma db push` ke `192.168.20.242` hanya dijalankan setelah user memberi izin eksplisit di chat.
- **Commit hanya jika user minta.** `inbox/page.tsx` berisi baris sanitasi XSS dari sesi lain yang
  belum di-commit (`sanitizeMessageHtml`). Baris itu dijaga, dan tidak ikut di-stage tanpa keputusan user.
- Jangan sentuh perubahan user lain yang belum di-commit: Docker, bootstrap, userjourney, `src/components/agent/*`,
  `tests/api/response-html.test.ts`, dan `tests/api/bootstrap-seed.test.ts`.
- Semua teks UI baru masuk ke kelima kamus (`src/dictionaries/{en,id,ko,th,zh}.json`). Line ending CRLF
  dan format setiap kamus dipertahankan (gunakan `scratchpad/add-i18n.js`).
- Selesai bila: `npm run type-check` bersih, `npx vitest run` lolos, dan fitur dicoba di `localhost:8201`.

## Review Focus
1. **Agen sudah memilih kategori, lalu pesan pengunjung berikutnya memicu saran.** Kategori agen tetap,
   dan saran tidak menimpa apa pun. Diuji di Task 4 (`where` berisi `category: null`).
2. **PATCH ke sesi milik tenant lain** harus mengembalikan 404. Diuji di Task 3.
3. **Nilai kategori ngawur** (`"billing"`, angka, body kosong) harus mengembalikan 400 tanpa menulis apa pun.
   Diuji di Task 3.
4. **Gagal menulis saran** (DB error di `updateMany`) tidak boleh menggagalkan balasan widget. Diuji di Task 4.
5. **Mengubah kategori saat filter aktif** tidak menghilangkan baris dari layar sampai filter diganti.
   Diuji di Task 5 (`visibleChats` dengan `stickyIds`).

---

### Task 1: Aturan kategori (logika murni)

**Files:**
- Create: `src/lib/conversation-category.ts`
- Test: `tests/api/conversation-category.test.ts`

**Interfaces:**
- Produces:
  - `CONVERSATION_CATEGORIES: readonly ['technical','support','sales']`
  - `type ConversationCategory = typeof CONVERSATION_CATEGORIES[number]`
  - `isConversationCategory(v: unknown): v is ConversationCategory`
  - `suggestCategory(input: { formCategory?: string | null; text?: string | null; classification?: string | null }): ConversationCategory | null`
  - `type CategoryFilter = 'all' | ConversationCategory | 'none'`
  - `parseCategoryFilter(v: string | null): CategoryFilter` (nilai tak dikenal → `'all'`)
  - `matchesCategoryFilter(category: string | null | undefined, filter: CategoryFilter): boolean`
  - `countByCategory(chats: { category?: string | null }[]): Record<CategoryFilter, number>`

- [ ] **Step 1: Tulis test yang gagal.** Test `describe('suggestCategory')` mencakup:
  - Formulir, tidak peka huruf besar/kecil:
    - `'Kendala Teknis'` dan `'Technical Issue'` → `'technical'`
    - `'Billing & Pembayaran'`, `'Billing & Payment'`, `'Layanan & Fasilitas'` dan `'Services & Facilities'` → `'support'`
    - `'Kemitraan'` dan `'Partnership'` → `'sales'`
    - `'Pertanyaan Umum'`, `'General Inquiry'`, `'Lainnya'` dan `'Other'` → `null`
  - Kata kunci di teks → `'technical'` untuk:
    - `'Saya tidak bisa login'`
    - `"I can't log in"`
    - `'muncul error 500'`
    - `'aplikasinya crash'`
    - `'ada bug di halaman'`
  - Teks `'mau tanya harga paket'` tanpa klasifikasi → `null`.
  - Klasifikasi:
    - `'support'` → `'support'`
    - `'warm'`, `'hot_lead'` dan `'booking'` → `'sales'`
    - `'cold'` → `null`
  - Prioritas:
    - `{ formCategory: 'Kemitraan', text: 'error' }` → `'sales'`
    - `{ text: 'tidak bisa login', classification: 'hot_lead' }` → `'technical'`

  Kata kunci harus dicocokkan sebagai kata utuh: `'terror'` → `null`.

  Test lainnya:
  - `isConversationCategory`: `'sales'` → true; `'billing'`, `null` dan `3` → false.
  - `parseCategoryFilter('technical')` → `'technical'`; `parseCategoryFilter('x')` dan `parseCategoryFilter(null)` → `'all'`.
  - `matchesCategoryFilter(null,'none')` → true; `matchesCategoryFilter('sales','none')` → false; `matchesCategoryFilter('sales','all')` → true.
  - `countByCategory([{category:'sales'},{category:null},{}])` → `{ all:3, technical:0, support:0, sales:1, none:2 }`.
- [ ] **Step 2:** Jalankan `npx vitest run tests/api/conversation-category.test.ts`. Hasil yang diharapkan: FAIL (modul belum ada).
- [ ] **Step 3: Implementasi.**
  - Formulir: nama kategori dinormalisasi (lowercase, trim) lalu dicocokkan ke peta.
  - Kata kunci teknis: satu regex dengan `\b`, berisi `error`, `bug`, `crash`, `hang`, `not working`,
    `tidak bisa (login|masuk|akses|dibuka)`, `gak bisa login`, `can't log ?in`, `cannot log ?in`, `gagal login`,
    `force close`, `down`, `lemot`.
- [ ] **Step 4:** Jalankan test yang sama. Hasil yang diharapkan: PASS.

### Task 2: Kolom skema

**Files:**
- Modify: `prisma/schema.prisma` (model `ChatSession`)

**Interfaces:**
- Produces: field Prisma `category String?`, `suggestedCategory String?`, `categorySetById String?` dan `categorySetAt DateTime?` di `ChatSession`.

- [ ] **Step 1:** Tambahkan keempat field setelah `assignedAgentId`.
- [ ] **Step 2:** Jalankan `npx prisma generate`. Hasil yang diharapkan: "Generated Prisma Client". Langkah ini tidak menyentuh DB.
- [ ] **Step 3: DB push (dijeda).**
  - Minta izin user untuk `npx prisma db push` ke `192.168.20.242`. Perubahannya hanya 4 kolom nullable.
  - Hasil yang diharapkan: tanpa peringatan data-loss.
  - Jika keluar peringatan apa pun, berhenti dan laporkan.
  - Task 3–5 tetap bisa dikerjakan sebelum langkah ini; Task 6 butuh langkah ini.

### Task 3: API — PATCH kategori dan field di daftar sesi

**Files:**
- Create: `src/app/api/chat/sessions/[sessionId]/category/route.ts`
- Modify: `src/app/api/chat/sessions/route.ts`
- Test: `tests/api/chat-session-category.test.ts` (mock `@/auth` dan `@/lib/prisma` seperti `tests/api/tenant-isolation.test.ts`)

**Interfaces:**
- Consumes: `isConversationCategory` (Task 1); `requireUser`, `canAccessTenant` dan `notFound` dari `@/lib/api-guard`.
- Produces:
  - `PATCH /api/chat/sessions/:id/category`, body `{ category: ConversationCategory | null }`
    → 200 `{ id, category, categorySetById, categorySetByName, categorySetAt }`
  - Setiap item `GET /api/chat/sessions` mendapat `category`, `suggestedCategory` dan `categorySetByName: string | null`.

- [ ] **Step 1: Tulis test yang gagal.**
  - Tanpa sesi → 401.
  - Body `{category:'billing'}`, `{category:3}` atau `{}` → 400, dan `chatSession.update` tidak dipanggil.
  - Sesi milik tenant `t2` untuk user tenant `t1` → 404, dan `update` tidak dipanggil.
  - User AGENT tenant `t1`, body `{category:'sales'}`:
    - hasilnya 200;
    - `update` dipanggil dengan `data` berisi `{ category:'sales', categorySetById:'u1' }` dan `categorySetAt` berupa `Date`;
    - respons `categorySetByName` = nama dari `user.findUnique`.
  - `{category:null}` → 200, dan `data.category === null`.
  - `GET /api/chat/sessions`: sesi mock dengan `category:'support'`, `suggestedCategory:'sales'` dan
    `categorySetById:'u1'` → item berisi ketiga field, dengan `categorySetByName` dari `user.findMany`.
- [ ] **Step 2:** Jalankan `npx vitest run tests/api/chat-session-category.test.ts`. Hasil yang diharapkan: FAIL.
- [ ] **Step 3: Implementasi PATCH.**
  - Gunakan `requireUser()` (semua peran) dan `canAccessTenant(user, chatSession.tenantId)`.
  - Body JSON yang tidak valid → 400.
- [ ] **Step 4: Implementasi field GET.**
  - Di route GET, gabungkan `categorySetById` ke query `user.findMany` yang sudah ada, sehingga hanya ada satu query.
- [ ] **Step 5:** Jalankan test yang sama, lalu `npx vitest run tests/api/tenant-isolation.test.ts`. Hasil yang diharapkan: PASS.

### Task 4: Saran otomatis dari widget

**Files:**
- Modify: `src/app/api/widget/message/route.ts` (setelah `parseClassificationTag`, sekitar baris 918)
- Modify: `src/app/api/widget/contact-submit/route.ts` (setelah `actualSessionId` ada, sekitar baris 107)
- Test: `tests/api/widget-message.test.ts`, `tests/api/widget-contact-submit.test.ts`

**Interfaces:**
- Consumes: `suggestCategory` (Task 1); field `category` dan `suggestedCategory` (Task 2).
- Produces: helper `recordSuggestedCategory(sessionId: string, suggestion: ConversationCategory | null): Promise<void>` di
  `src/lib/conversation-category-server.ts`.
  - Tidak melakukan apa pun jika `suggestion` null.
  - Selain itu memanggil `prisma.chatSession.updateMany({ where: { id: sessionId, category: null }, data: { suggestedCategory: suggestion } })`.
  - Error ditangkap dan di-log, tidak pernah dilempar.

- [ ] **Step 1: Tulis test yang gagal.**
  - Tambahkan `updateMany: vi.fn()` ke mock `chatSession` di kedua file test. Di `beforeEach`, set `mockResolvedValue({count:1})`.
  - Contact-submit dengan `category:'Kendala Teknis'` → `updateMany` dipanggil dengan
    `{ where:{ id:'s1', category:null }, data:{ suggestedCategory:'technical' } }`.
  - Contact-submit dengan `'Lainnya'` → `updateMany` tidak dipanggil.
  - Contact-submit saat `updateMany` reject → respons tetap 200 `success:true`.
  - Widget message dengan teks pengunjung `'saya tidak bisa login'` → `updateMany` dipanggil dengan `suggestedCategory:'technical'`
    dan `where.category === null`. Ikuti pola mock tenant/LLM yang sudah ada di file itu.
- [ ] **Step 2:** Jalankan `npx vitest run tests/api/widget-message.test.ts tests/api/widget-contact-submit.test.ts`. Hasil yang diharapkan: test baru FAIL.
- [ ] **Step 3: Implementasi.**
  - Di message route, panggil `await recordSuggestedCategory(currentSessionId, suggestCategory({ text: message, classification }))`.
  - Di contact-submit, panggil `recordSuggestedCategory(actualSessionId, suggestCategory({ formCategory: category }))`.
  - Tidak ada perubahan pada teks balasan.
- [ ] **Step 4:** Jalankan test yang sama, lalu seluruh `npx vitest run`. Hasil yang diharapkan: semua PASS.

### Task 5: UI inbox

**Files:**
- Create: `src/components/inbox/CategoryControls.tsx`, berisi:
  - `CategoryBadge({ category })` (tidak merender apa pun jika null);
  - `CategoryFilterTabs({ value, counts, onChange })`;
  - `CategoryPicker({ value, suggested, setByName, onChange, disabled })`.
- Modify: `src/lib/conversation-category.ts`, tambah `visibleChats<T extends { id: string; category?: string | null }>(chats: T[], filter: CategoryFilter, stickyIds: ReadonlySet<string>): T[]`.
- Modify: `src/app/[lang]/(dashboard)/inbox/page.tsx`
- Modify: kelima kamus, namespace `inbox`. Key dan teks en/id:

  | Key | en | id |
  |---|---|---|
  | `catAll` | All | Semua |
  | `catTechnical` | Technical | Technical |
  | `catSupport` | Support | Support |
  | `catSales` | Sales | Sales |
  | `catNone` | Uncategorized | Belum |
  | `category` | Team | Tim |
  | `categoryNone` | No team | Tanpa tim |
  | `categorySuggested` | Suggested | Saran |
  | `categoryApply` | Apply | Terapkan |
  | `categoryBy` | by | oleh |
  | `categoryFailed` | Couldn't change the team. | Gagal mengubah tim. |
  | `categoryFilter` | Filter by team | Filter tim |

  Untuk ko/th/zh, pakai terjemahan langsung.
- Test: `tests/api/conversation-category.test.ts`

**Interfaces:**
- Consumes: semua yang ada di Task 1; respons PATCH dan field GET dari Task 3.
- `Chat` di page mendapat `category?: string | null`, `suggestedCategory?: string | null` dan `categorySetByName?: string | null`.

- [ ] **Step 1: Tulis test yang gagal** untuk `visibleChats`:
  - Dengan filter `'sales'`, hanya chat sales yang tampil, ditambah chat yang id-nya ada di `stickyIds`, dengan urutan input dipertahankan.
  - Filter `'all'` mengembalikan semua.
- [ ] **Step 2:** Jalankan test. Hasil yang diharapkan: FAIL. Implementasikan, lalu jalankan lagi. Hasil yang diharapkan: PASS.
- [ ] **Step 3: Kamus.** Tambahkan key i18n dengan `scratchpad/add-i18n.js`, lalu cek `git diff --stat src/dictionaries` (hanya baris yang ditambah).
- [ ] **Step 4: Komponen `CategoryControls.tsx`.**
  - Warna badge: technical `bg-sky-100 text-sky-800`, support `bg-amber-100 text-amber-800`, sales `bg-emerald-100 text-emerald-800`.
  - Tabs: tombol `role="tab"` dengan `aria-selected` dan angka `tabular-nums`, dalam baris yang bisa di-scroll horizontal.
  - Picker:
    - `<select>` berisi opsi kosong (`categoryNone`) dan tiga kategori;
    - teks `categoryBy {setByName}` jika ada;
    - chip `Saran: X · Terapkan` jika `!value && suggested`.
- [ ] **Step 5: Page.**
  - Filter:
    - state `filter` diinisialisasi dari `?cat=` lewat `parseCategoryFilter`;
    - mengganti filter menulis `cat` dengan `replaceState` (pola sama dengan `selectChat`) dan mengosongkan `stickyIds`.
  - Daftar:
    - `CategoryFilterTabs` di bawah judul daftar;
    - daftar merender `visibleChats(chats, filter, stickyIds)`;
    - `CategoryBadge` di baris badge setiap item.
  - `handleCategoryChange(chatId, next)`:
    - tambahkan `chatId` ke `stickyIds`, lalu set kategori secara optimistis;
    - `PATCH` ke route kategori;
    - jika berhasil, set `categorySetByName` dari respons;
    - jika gagal, kembalikan nilai sebelumnya dan tampilkan banner `categoryFailed` (pola banner `sendErrorChat`).
  - `CategoryPicker` dipasang di blok Action Buttons header, sebelum select transfer.
  - Handler realtime `UPDATE`:
    - salin `category` dan `suggestedCategory` jika properti itu ada di `payload.new` (`'category' in updatedSession`);
    - jika `categorySetById` berubah, ambil nama dari `agents`, atau biarkan nama lama.
  - Baris `sanitizeMessageHtml` tidak disentuh.
- [ ] **Step 6:** Jalankan `npm run type-check` dan `npx vitest run`. Hasil yang diharapkan: bersih dan semua PASS.

### Task 6: Coba di aplikasi

- [ ] **Step 1:** Prasyarat: Task 2 Step 3 sudah dijalankan dengan izin. Dev server `localhost:8201` sudah jalan (task `biv3lapqd`). Jika skema baru belum terbaca, restart server milik sesi ini.
- [ ] **Step 2:** Login dengan akun seed partner. Di `/id/inbox`, cek:
  - tab muncul dengan jumlah;
  - set satu percakapan ke Sales → badge muncul, dan muncul "oleh Nama";
  - refresh → kategori tetap;
  - filter Sales → `?cat=sales`, baris tampil;
  - ubah ke Support saat filter Sales → baris tetap terlihat; setelah ganti tab, baris hilang;
  - kosongkan kategori → kembali ke "Belum".
- [ ] **Step 3:** Simpan screenshot ke `...\screenshots\after\inbox-categories.png` di folder catatan sesi. Kembalikan kategori percakapan uji ke `null` agar data bersama tidak berubah.
- [ ] **Step 4:** Laporkan, lalu tanyakan apakah user ingin di-commit. Jika ya, stage per path/hunk tanpa baris XSS sesi lain.
