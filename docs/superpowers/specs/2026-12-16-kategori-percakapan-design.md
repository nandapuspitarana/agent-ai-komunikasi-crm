# Kategori tim untuk percakapan inbox (label + filter)

Tanggal: 2026-12-16 · Status: menunggu persetujuan

## Tujuan dan alasan
Percakapan yang butuh manusia di Omni-Kotak Masuk menumpuk di satu antrean. Setiap percakapan
diberi kategori tim (**Technical**, **Support**, **Sales**) supaya tiap tim langsung melihat bagiannya
dan bisa memfilter daftar.

- **Tujuan:** kategori per percakapan, bisa diubah agen; badge di daftar; tab filter dengan jumlah;
  saran kategori otomatis dari data yang sudah ada.
- **Bukan tujuan (sekarang):** keanggotaan tim, routing/antrean per tim, notifikasi per tim,
  kategori yang bisa diatur per tenant, riwayat tiket yang sudah ditutup, saran via prompt AI baru.
- **Anti-tujuan:** bot berubah perilaku atau pengunjung melihat label internal; saran menimpa
  pilihan agen; percakapan berpindah posisi/hilang dari layar saat dikategorikan di luar filter aktif.

## Pendekatan
1. **Kolom kategori di `ChatSession`, saran dari data yang sudah ada — dipilih.** Tanpa panggilan AI
   tambahan dan tanpa mengubah prompt bot. Kelemahan: saran "Technical" hanya dari formulir dan kata kunci.
2. Kolom sama + tag `[TEAM:…]` di prompt bot. Lebih akurat, tetapi mengubah prompt semua tenant,
   menambah token, dan berisiko tag bocor. Bisa ditambahkan di atas pendekatan 1 nanti.
3. Tabel tag terpisah (banyak label per percakapan). Terlalu berat untuk tiga kategori tetap.

## Desain

### Data (`prisma/schema.prisma`, model `ChatSession`)
Empat kolom nullable baru (non-destruktif, `prisma db push` — dijalankan hanya setelah izin user,
karena database ada di host bersama `192.168.20.242`):
- `category String?` — `technical` | `support` | `sales`; `null` = belum dikategorikan.
- `suggestedCategory String?` — saran otomatis; tidak pernah menimpa `category`.
- `categorySetById String?` dan `categorySetAt DateTime?` — siapa/kapan agen terakhir mengubahnya.

Tidak ada pesan sistem di thread untuk perubahan kategori: pesan sistem ikut terlihat di widget
pengunjung, sedangkan kategori bersifat internal.

### Logika murni (`src/lib/conversation-category.ts`)
- `CONVERSATION_CATEGORIES = ['technical','support','sales']`, `isConversationCategory()`.
- `suggestCategory({ classification?, formCategory?, text? })`, urutan prioritas:
  1. kategori formulir laporan (ID/EN): kendala teknis / technical issue → technical;
     billing & pembayaran / billing & payment, layanan & fasilitas / services & facilities → support;
     kemitraan / partnership → sales; pertanyaan umum / lainnya → tidak ada saran;
  2. kata kunci teknis di teks pengunjung (error, bug, tidak bisa login, can't log in, gagal bayar
     di aplikasi, crash, …) → technical;
  3. klasifikasi prospek yang sudah ada: `support` → support; `warm`/`hot_lead`/`booking` → sales;
     `cold` → tidak ada saran.
- Unit test vitest untuk setiap aturan.

### Tempat saran diisi (server)
Hanya mengisi `suggestedCategory` ketika `category` masih `null`; tidak mengubah balasan bot.
- `src/app/api/widget/message/route.ts`: setelah pesan pengunjung disimpan dan klasifikasi
  (`[CLASS:…]`) di-parse.
- `src/app/api/widget/contact-submit/route.ts`: dari kategori formulir yang dipilih pengunjung.

### API
- `PATCH /api/chat/sessions/[sessionId]/category` body `{ category: 'technical'|'support'|'sales'|null }`.
  Pola auth sama dengan `claim`: user login dengan `tenantId`, sesi harus milik tenant itu
  (404 jika tidak), nilai divalidasi (400). Semua peran di tenant boleh mengubah. Mengisi
  `categorySetById`/`categorySetAt`. Mengembalikan kategori + nama pengubah.
- `GET /api/chat/sessions` ikut mengembalikan `category`, `suggestedCategory`, `categorySetByName`.

### Inbox (`src/app/[lang]/(dashboard)/inbox/page.tsx`)
```
Omni-Kotak Masuk
84 percakapan aktif
[Semua 84] [Technical 3] [Support 12] [Sales 9] [Belum 60]
┌ widget_1797…        10:40 ┐
│ Sure, I'm happy to…       │
│ widget  AI Bot  ●Support  │
└───────────────────────────┘
```
- **Tab filter** di atas daftar dengan jumlah; disimpan di URL (`?cat=technical`, bersama `?c=`).
- **Badge kategori** berwarna di tiap baris (Technical, Support, Sales; tidak ada badge jika belum).
- **Header percakapan:** pemilih kategori (menu kecil) di samping tombol Ambil/Alihkan/Tutup;
  teks kecil "oleh Nama" bila diatur agen. Jika belum dikategorikan dan ada saran, tampil chip
  "Saran: Sales · Terapkan" (satu klik menyetel kategori).
- **Optimistis:** perubahan langsung tampil; jika API gagal, dikembalikan dan muncul pesan galat.
- Percakapan yang dikategorikan ke luar filter aktif tetap terlihat sampai filter diganti (tidak
  hilang di bawah kursor agen).
- **Realtime:** handler `UPDATE crm_agent_ChatSession` yang sudah ada ikut menyalin `category` dan
  `suggestedCategory`, sehingga agen lain melihat perubahan langsung. Alur token realtime tidak diubah.
- Semua teks baru masuk ke kelima kamus (en, id, ko, th, zh).

## Batasan
- Jangan ubah alur auth/realtime (`src/lib/supabase-client.ts`, `/api/realtime/token`).
- `inbox/page.tsx` saat ini berisi perubahan sanitasi XSS yang belum di-commit dari sesi lain;
  perubahan fitur ini harus menjaga baris itu dan tidak ikut meng-commit-nya tanpa keputusan user.
- Perubahan user lain yang belum di-commit (Docker, bootstrap, userjourney, `src/components/agent/*`) tidak disentuh.
- Selesai bila: type-check bersih, `npx vitest run` lolos, dicoba di `localhost:8201`.

## Diserahkan ke pembangun
Warna badge, bentuk persis pemilih kategori, daftar kata kunci teknis yang lengkap, dan struktur test
route (mengikuti `tests/api/helpers/`).
