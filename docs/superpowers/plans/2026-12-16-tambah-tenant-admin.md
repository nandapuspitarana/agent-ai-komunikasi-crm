# Tambah tenant dari halaman Admin — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Super Admin can create a tenant together with its Business Partner owner from `/[lang]/admin`, atomically.

**Architecture:** A pure input validator (`src/lib/admin-tenant-input.ts`) feeds a new route `POST /api/admin/tenants` that creates tenant + owner in one `prisma.$transaction`. A client dialog `AddTenantDialog` on the Admin page posts to it and triggers the page's existing `reloadKey` refetch.

**Tech Stack:** Next.js 16 App Router, React 19, Tailwind v4, Prisma 5.22 (Postgres), NextAuth v5, bcryptjs, vitest.

**Spec:** `docs/superpowers/specs/2026-12-16-tambah-tenant-admin-design.md`

## Global Constraints

- Only `SUPER_ADMIN` may create tenants: guard with `requireUser({ roles: ['SUPER_ADMIN'], requireTenant: false })` from `@/lib/api-guard` (do not modify `api-guard.ts`).
- Tenant and owner are created in one `prisma.$transaction`; on any failure neither exists.
- Owner role is `BUSINESS_PARTNER`, `tenantId` = the new tenant's id, `isActive: true`.
- Password hashed with bcrypt, 10 rounds (same import as `src/app/api/users/route.ts`); never returned, logged or written to the audit log.
- Validation: tenantName trimmed 2–100 chars; subscription `'free' | 'pro'` (default `'free'`); aiEnabled boolean (default `true`); owner.name trimmed 1–100 chars; owner.email trimmed + lowercased, matches `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`, ≤ 254 chars; owner.password string 8–128 chars.
- Error contract: 400 `{ error, code: 'INVALID_INPUT', field }`; 409 `{ error, code: 'EMAIL_TAKEN', field: 'email' }`; 201 `{ tenant: { id, name, subscription, aiEnabled }, owner: { id, name, email } }`.
- All new UI text through `t('admin', key, englishFallback)`; keys added to all 5 dictionaries `src/dictionaries/{en,id,ko,th,zh}.json` (CRLF, 2-space JSON) using `node C:/Users/nanda/AppData/Local/Temp/claude/s/795843875536/scratchpad/add-i18n.js <file> admin '<json>'`.
- Do not touch: auth/realtime code, the inbox files (another session is editing them), and the user's uncommitted files (Dockerfile, docker-compose.yml, package.json, response-builders/*, IntentDetailView.tsx, userjourney/*, scripts/docker/*, tests/api/bootstrap-seed.test.ts, tests/api/response-html.test.ts). No commits.

## Review Focus

1. Email differing only by case/whitespace from an existing user (`Owner@X.com `) → 409, nothing created. (Task 1 test)
2. Unique-constraint race: `user.create` throws Prisma `P2002` inside the transaction → 409, not 500. (Task 1 test)
3. Non-JSON body or `owner` missing/not an object → 400, not a crash. (Task 1 test)
4. Double-click on Simpan → exactly one request (button disabled while pending). (Task 2 manual check)
5. Server error after typing a long form → dialog stays open with values intact and the error visible. (Task 2 manual check)

---

### Task 1: Validator + `POST /api/admin/tenants`

**Files:**
- Create: `src/lib/admin-tenant-input.ts`
- Create: `src/app/api/admin/tenants/route.ts`
- Test: `tests/api/admin-tenants.test.ts`

**Interfaces:**
- Produces:
  - `type NewTenantInput = { tenantName: string; subscription: 'free' | 'pro'; aiEnabled: boolean; owner: { name: string; email: string; password: string } }`
  - `type NewTenantField = 'tenantName' | 'subscription' | 'aiEnabled' | 'owner.name' | 'owner.email' | 'owner.password'`
  - `parseNewTenantInput(body: unknown): { ok: true; value: NewTenantInput } | { ok: false; field: NewTenantField | 'body' }`
  - Route `POST` with the error contract in Global Constraints.

- [ ] **Step 1: Write failing tests** in `tests/api/admin-tenants.test.ts`, mocking `@/lib/prisma` (`tenant.create`, `user.findUnique`, `user.create`, `$transaction` implemented as `async (fn) => fn(prismaMock)`), `@/auth`, and `@/lib/audit-logger` (`logUserCreated`), in the style of `tests/api/chat-session-category.test.ts`:
  - `parseNewTenantInput`: valid body → trimmed name, lowercased email, defaults `subscription: 'free'`, `aiEnabled: true`; each of `tenantName: ' a '`, `tenantName: 'x'.repeat(101)`, `subscription: 'gold'`, `aiEnabled: 'yes'`, `owner: undefined`, `owner.email: 'nope'`, `owner.password: 'short77'` → `{ ok: false, field }` naming that field; `null` → field `'body'`.
  - Route: no session → 401; `BUSINESS_PARTNER` and `AGENT` → 403; in all three `tenant.create` not called.
  - Invalid JSON string body → 400 `code: 'INVALID_INPUT'`.
  - `user.findUnique` returns a user for `owner@x.com` while body email is `' Owner@X.com '` → 409 `code: 'EMAIL_TAKEN'`, `tenant.create` not called.
  - `user.create` rejects with `Object.assign(new Error('dup'), { code: 'P2002' })` → 409 `EMAIL_TAKEN`.
  - Success → 201; `user.create` called with `role: 'BUSINESS_PARTNER'`, `tenantId` = id returned by `tenant.create`, `email: 'owner@x.com'`, and a `password` that is not the plain one and passes `bcrypt.compare`; response JSON contains no `password` key anywhere; `logUserCreated` called with the owner id and the admin id and an object without `password`.
  - `logUserCreated` rejecting still yields 201.
- [ ] **Step 2: Run** `npx vitest run tests/api/admin-tenants.test.ts` — expect FAIL (module not found).
- [ ] **Step 3: Implement** `parseNewTenantInput` in `src/lib/admin-tenant-input.ts` (pure, no imports from Prisma).
- [ ] **Step 4: Implement** the route: guard → `request.json()` in try/catch (400) → `parseNewTenantInput` (400 with field) → `user.findUnique({ where: { email } })` (409) → hash → `$transaction(async (tx) => { tenant.create; user.create })` with `P2002` mapped to 409 → `logUserCreated` in its own try/catch → 201. Other errors: `console.error` without the body, 500 `{ error: 'Internal server error' }`. `export const dynamic = 'force-dynamic'`.
- [ ] **Step 5: Run** `npx vitest run tests/api/admin-tenants.test.ts` — PASS; then `npm run type-check` — clean.

### Task 2: Add-tenant dialog on the Admin page

**Files:**
- Create: `src/components/admin/AddTenantDialog.tsx`
- Modify: `src/app/[lang]/(dashboard)/admin/page.tsx` (header button + dialog + success notice)
- Modify: `src/dictionaries/{en,id,ko,th,zh}.json` (`admin` namespace)

**Interfaces:**
- Consumes: route from Task 1 and its error contract.
- Produces: `AddTenantDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (tenant: { id: string; name: string }) => void })`.

- [ ] **Step 1: Add i18n keys** (English values below; write natural translations for id/ko/th/zh): `addTenant` "Add tenant", `addTenantTitle` "Add tenant", `tenantSection` "Tenant", `tenantNameLabel` "Tenant name", `planLabel` "Plan", `planFree` "Free", `planPro` "Pro", `aiEnabledLabel` "AI enabled", `ownerSection` "Owner (Business Partner)", `ownerNameLabel` "Name", `ownerEmailLabel` "Email", `ownerPasswordLabel` "Initial password", `ownerPasswordHint` "At least 8 characters.", `cancel` "Cancel", `save` "Save", `saving` "Saving…", `tenantCreated` "Tenant {name} created.", `errEmailTaken` "This email is already registered.", `errInvalidInput` "Please check the highlighted field.", `errCreateTenant` "Couldn't create the tenant. Please try again." Skip any key that already exists in `admin` and reuse it instead.
- [ ] **Step 2: Build `AddTenantDialog`**: `role="dialog"`, `aria-modal="true"`, `aria-labelledby` title; Esc and backdrop click close (not while saving); focus first field on open and return focus to the opener on close; native `required`, `minLength`/`maxLength`, `type="email"`; submit disabled while pending; on 409/400 show the localized message in an `role="alert"` box and mark the `field` with `aria-invalid`; form values kept on error and reset after success; on success call `onCreated`. Style like the existing Admin page (rounded-lg, slate borders, `bg-brand` primary button).
- [ ] **Step 3: Wire into the page**: `Plus` button "Add tenant" in the header button group before Export CSV; on `onCreated` close the dialog, bump `reloadKey`, show a dismissible success notice (`role="status"`, auto-hide after 5 s).
- [ ] **Step 4: Run** `npm run type-check` — clean; `npx vitest run` — all pass.

### Task 3: Live check (controller)

- [ ] On `http://localhost:8201/en/admin` as SUPER_ADMIN: open the dialog, submit empty → native validation; existing email → "already registered", values kept; valid input → notice, tenant row appears; log in as the new owner in a private tab → lands on the dashboard of the new tenant. Check `/id/admin` labels. Record which test tenant/user was created so the user can delete it.
