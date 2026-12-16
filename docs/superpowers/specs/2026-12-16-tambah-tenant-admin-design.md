# Tambah tenant dari halaman Admin

Tanggal: 2026-12-16 · Status: diimplementasi (feature-nanda)

## Tujuan dan alasan
Super Admin ingin menambah tenant (klien baru) langsung dari halaman Admin (`/[lang]/admin`),
sekaligus membuat akun pemiliknya, supaya onboarding klien selesai di satu tempat.

Saat ini tenant hanya lahir sebagai efek samping di Pengaturan → Pengguna: Super Admin membuat
Business Partner dengan opsi "tenant baru" (`src/app/api/users/route.ts:149`). Tenant dibuat lebih
dulu tanpa transaksi, jadi kalau pembuatan akun gagal, tenant kosong tetap tersimpan.

- **Tujuan:** tombol "Tambah tenant" di halaman Admin; satu form untuk tenant + pemiliknya;
  keduanya dibuat atomik; tenant baru langsung tampil di tabel.
- **Bukan tujuan (sekarang):** mengubah/menghapus/menonaktifkan tenant, mengubah paket tenant yang
  sudah ada, undangan via email, pengaturan tampilan widget dari Admin (itu tugas pemilik tenant).
- **Anti-tujuan:** tenant tanpa pemilik tersimpan setelah kegagalan; role selain SUPER_ADMIN bisa
  membuat tenant; password tercatat di log atau audit.

## Pendekatan
1. **Endpoint baru `POST /api/admin/tenants` dengan transaksi Prisma (dipilih).** Satu request
   membuat tenant dan Business Partner dalam `prisma.$transaction`; validasi di server; guard
   `requireUser({ roles: ['SUPER_ADMIN'], requireTenant: false })` seperti `/api/admin/overview`.
   Bisa menerima paket dan status AI.
2. Memakai ulang `POST /api/users` dengan `newTenantName` dari halaman Admin. Tanpa kode server
   baru, tetapi mewarisi masalah non-atomik dan tidak bisa mengatur paket/AI.
3. Tenant saja, pemilik ditambahkan terpisah di Pengaturan. Ditolak oleh user: tenant tanpa
   pemilik tidak bisa dikelola.

## Desain
**Tampilan.** Tombol "Tambah tenant" (ikon `Plus`) di kepala halaman Admin, di samping pemilih
periode dan Export CSV. Tombol membuka dialog modal:
- *Tenant:* Nama tenant (wajib, 2–100 karakter setelah trim), Paket (`free` | `pro`, default
  `free`), AI aktif (checkbox, default aktif).
- *Pemilik (Business Partner):* Nama (wajib), Email (wajib, format email, disimpan lowercase +
  trim), Password awal (wajib, minimal 8 karakter).
- Tombol Batal / Simpan. Saat menyimpan, tombol nonaktif dan menampilkan status proses.
- Error ditampilkan di dalam dialog (email sudah dipakai, validasi gagal, error server); isi form
  tidak hilang.
- Setelah berhasil: dialog tertutup, notifikasi singkat "Tenant {nama} dibuat", data Admin dimuat
  ulang (`reloadKey`), sehingga tenant baru tampil di tabel (dengan pemakaian 0).
- Dialog bisa ditutup dengan Esc/klik latar, fokus berpindah ke field pertama saat dibuka dan
  kembali ke tombol saat ditutup.

**API `POST /api/admin/tenants`.** Body:
`{ tenantName, subscription, aiEnabled, owner: { name, email, password } }`.
- 401 tanpa sesi, 403 untuk role selain SUPER_ADMIN.
- 400 `{ error, code: 'INVALID_INPUT', field }` untuk input tidak valid.
- 409 `{ error, code: 'EMAIL_TAKEN', field: 'email' }` bila email sudah terdaftar (dicek sebelum
  transaksi, dan pelanggaran unik Prisma P2002 di dalam transaksi juga dipetakan ke 409).
- 201 `{ tenant: { id, name, subscription, aiEnabled }, owner: { id, name, email } }`.
- Password di-hash bcrypt (10 rounds, sama dengan `/api/users`). Tidak pernah dikembalikan atau
  dicatat.
- Setelah sukses, audit `logUserCreated(ownerId, adminId, { email, name, role, tenantId })`
  (tanpa password); kegagalan audit tidak membatalkan respons.

**i18n.** Teks baru di namespace `admin` untuk 5 kamus (en, id, ko, th, zh). Pesan error server
memakai `code` agar klien menampilkan teks lokal.

## Diserahkan ke pembuat
Bentuk persis komponen dialog (boleh komponen baru `src/components/admin/AddTenantDialog.tsx`),
gaya notifikasi sukses, dan susunan field dalam dialog mengikuti gaya halaman Admin yang ada.

## Pengujian
- Vitest untuk route: 401/403, validasi tiap field, email duplikat (409), sukses membuat tenant +
  owner dengan role BUSINESS_PARTNER dan tenantId tenant baru, rollback bila pembuatan user gagal,
  password ter-hash dan tidak ada di respons.
- Cek manual di browser lokal: buka dialog, error validasi, sukses, tenant muncul di tabel,
  pemilik baru bisa login.
