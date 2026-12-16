'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle } from 'lucide-react';
import { useTranslation } from '@/lib/i18n/I18nContext';

type FieldName = 'tenantName' | 'subscription' | 'aiEnabled' | 'ownerName' | 'ownerEmail' | 'ownerPassword';
type Form = {
  tenantName: string;
  subscription: 'free' | 'pro';
  aiEnabled: boolean;
  ownerName: string;
  ownerEmail: string;
  ownerPassword: string;
};
type FormError = { key: string; fallback: string; field: FieldName | null };

const EMPTY_FORM: Form = {
  tenantName: '',
  subscription: 'free',
  aiEnabled: true,
  ownerName: '',
  ownerEmail: '',
  ownerPassword: '',
};

// API field names (INVALID_INPUT `field`, EMAIL_TAKEN `email`) -> form inputs.
const FIELD_BY_API_FIELD: Record<string, FieldName> = {
  tenantName: 'tenantName',
  subscription: 'subscription',
  aiEnabled: 'aiEnabled',
  'owner.name': 'ownerName',
  'owner.email': 'ownerEmail',
  'owner.password': 'ownerPassword',
  email: 'ownerEmail',
};

const GENERIC_ERROR: FormError = {
  key: 'errCreateTenant',
  fallback: "Couldn't create the tenant. Please try again.",
  field: null,
};

function errorFromResponse(body: unknown): FormError {
  const { code, field } = (body && typeof body === 'object' ? body : {}) as { code?: unknown; field?: unknown };
  const target = typeof field === 'string' ? (FIELD_BY_API_FIELD[field] ?? null) : null;
  if (code === 'EMAIL_TAKEN') {
    return { key: 'errEmailTaken', fallback: 'This email is already registered.', field: target ?? 'ownerEmail' };
  }
  // 'body' (unparsable payload) has no input to point at: fall through to the generic message.
  if (code === 'INVALID_INPUT' && target) {
    return { key: 'errInvalidInput', fallback: 'Please check the highlighted field.', field: target };
  }
  return GENERIC_ERROR;
}

const inputClass =
  'w-full px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand aria-[invalid=true]:border-red-400 aria-[invalid=true]:focus:ring-red-200 disabled:opacity-60';
const labelClass = 'block text-sm font-medium text-slate-700 mb-1';

export default function AddTenantDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (tenant: { id: string; name: string; ownerEmail: string }) => void;
}) {
  const { t } = useTranslation();
  const ta = useCallback((key: string, fallback: string) => t('admin', key, fallback), [t]);
  const uid = useId();
  const ids = {
    title: `${uid}-title`,
    error: `${uid}-error`,
    tenantName: `${uid}-tenant-name`,
    subscription: `${uid}-plan`,
    aiEnabled: `${uid}-ai`,
    ownerName: `${uid}-owner-name`,
    ownerEmail: `${uid}-owner-email`,
    ownerPassword: `${uid}-owner-password`,
    passwordHint: `${uid}-password-hint`,
  };

  const [form, setForm] = useState<Form>(EMPTY_FORM);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<FormError | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const firstFieldRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  // Always the latest, so the Escape listener does not re-subscribe on every render.
  const closeRef = useRef<() => void>(() => {});
  useEffect(() => {
    closeRef.current = () => {
      if (!submittingRef.current) onClose();
    };
  }, [onClose]);

  // Each time the dialog opens: start from a clean form, focus the first field, and hand focus back to the opener on close.
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setForm(EMPTY_FORM);
    setError(null);
    firstFieldRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (opener?.isConnected) opener.focus();
    };
  }, [open]);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Move focus to the field the server rejected (after the fieldset is re-enabled).
  // A generic error has no field to point at: focus the alert so focus does not fall to <body> and the alert scrolls into view.
  useEffect(() => {
    if (!error) return;
    if (error.field) dialogRef.current?.querySelector<HTMLElement>(`[data-field="${error.field}"]`)?.focus();
    else alertRef.current?.focus();
  }, [error]);

  if (!open) return null;

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));
  const invalid = (field: FieldName) => (error?.field === field ? true : undefined);
  const describedBy = (field: FieldName, extra?: string) =>
    [error?.field === field ? ids.error : null, extra].filter(Boolean).join(' ') || undefined;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    submittingRef.current = true;
    setPending(true);
    setError(null);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch('/api/admin/tenants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          tenantName: form.tenantName,
          subscription: form.subscription,
          aiEnabled: form.aiEnabled,
          owner: { name: form.ownerName, email: form.ownerEmail, password: form.ownerPassword },
        }),
      });
      const body = await res.json().catch(() => null);
      if (controller.signal.aborted) return;
      if (res.ok && body?.tenant?.id) {
        setForm(EMPTY_FORM);
        onCreated({
          id: String(body.tenant.id),
          name: String(body.tenant.name ?? form.tenantName.trim()),
          // The address the owner must sign in with (the server lowercases it).
          ownerEmail: String(body.owner?.email ?? form.ownerEmail.trim().toLowerCase()),
        });
        return;
      }
      setError(errorFromResponse(body));
    } catch {
      if (controller.signal.aborted) return;
      setError(GENERIC_ERROR);
    } finally {
      submittingRef.current = false;
      if (!controller.signal.aborted) setPending(false);
    }
  };

  // Portal to <body>: an animated (transformed) ancestor would otherwise confine the fixed overlay
  // to the content area, leaving the top bar and sidebar uncovered.
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeRef.current();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={ids.title}
        className="w-full max-w-lg max-h-full overflow-y-auto bg-white rounded-xl border border-slate-200 shadow-2xl"
      >
        <form onSubmit={submit}>
          <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 rounded-t-xl">
            <h2 id={ids.title} className="text-lg font-bold text-slate-900">
              {ta('addTenantTitle', 'Add tenant')}
            </h2>
          </div>

          <div className="p-6 space-y-6">
            {error && (
              <div
                id={ids.error}
                ref={alertRef}
                tabIndex={-1}
                role="alert"
                className="flex items-start gap-2 px-4 py-3 rounded-lg border border-red-200 bg-red-50 text-red-700 text-sm focus:outline-none"
              >
                <AlertCircle size={16} className="mt-0.5 shrink-0" />
                <span className="min-w-0 break-words">{ta(error.key, error.fallback)}</span>
              </div>
            )}

            <fieldset className="space-y-4" disabled={pending}>
              <legend className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">
                {ta('tenantSection', 'Tenant')}
              </legend>
              <div>
                <label htmlFor={ids.tenantName} className={labelClass}>
                  {ta('tenantNameLabel', 'Tenant name')}
                </label>
                <input
                  id={ids.tenantName}
                  data-field="tenantName"
                  ref={firstFieldRef}
                  type="text"
                  required
                  minLength={2}
                  maxLength={100}
                  value={form.tenantName}
                  onChange={(e) => set('tenantName', e.target.value)}
                  aria-invalid={invalid('tenantName')}
                  aria-describedby={describedBy('tenantName')}
                  className={inputClass}
                />
              </div>
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="min-w-32">
                  <label htmlFor={ids.subscription} className={labelClass}>
                    {ta('planLabel', 'Plan')}
                  </label>
                  <select
                    id={ids.subscription}
                    data-field="subscription"
                    value={form.subscription}
                    onChange={(e) => set('subscription', e.target.value === 'pro' ? 'pro' : 'free')}
                    aria-invalid={invalid('subscription')}
                    aria-describedby={describedBy('subscription')}
                    className={inputClass}
                  >
                    <option value="free">{ta('planFree', 'Free')}</option>
                    <option value="pro">{ta('planPro', 'Pro')}</option>
                  </select>
                </div>
                <label htmlFor={ids.aiEnabled} className="inline-flex items-center gap-2 pb-2 text-sm font-medium text-slate-700">
                  <input
                    id={ids.aiEnabled}
                    data-field="aiEnabled"
                    type="checkbox"
                    checked={form.aiEnabled}
                    onChange={(e) => set('aiEnabled', e.target.checked)}
                    aria-invalid={invalid('aiEnabled')}
                    aria-describedby={describedBy('aiEnabled')}
                    className="h-4 w-4 rounded border-slate-300 accent-brand"
                  />
                  {ta('aiEnabledLabel', 'AI enabled')}
                </label>
              </div>
            </fieldset>

            <fieldset className="space-y-4" disabled={pending}>
              <legend className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">
                {ta('ownerSection', 'Owner (Business Partner)')}
              </legend>
              <div>
                <label htmlFor={ids.ownerName} className={labelClass}>
                  {ta('ownerNameLabel', 'Name')}
                </label>
                <input
                  id={ids.ownerName}
                  data-field="ownerName"
                  type="text"
                  required
                  maxLength={100}
                  autoComplete="off"
                  value={form.ownerName}
                  onChange={(e) => set('ownerName', e.target.value)}
                  aria-invalid={invalid('ownerName')}
                  aria-describedby={describedBy('ownerName')}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor={ids.ownerEmail} className={labelClass}>
                  {ta('ownerEmailLabel', 'Email')}
                </label>
                <input
                  id={ids.ownerEmail}
                  data-field="ownerEmail"
                  type="email"
                  required
                  maxLength={254}
                  autoComplete="off"
                  value={form.ownerEmail}
                  onChange={(e) => set('ownerEmail', e.target.value)}
                  // Login is case-sensitive and the server stores the email lowercased: show the exact address that will be stored.
                  onBlur={(e) => set('ownerEmail', e.target.value.trim().toLowerCase())}
                  aria-invalid={invalid('ownerEmail')}
                  aria-describedby={describedBy('ownerEmail')}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor={ids.ownerPassword} className={labelClass}>
                  {ta('ownerPasswordLabel', 'Initial password')}
                </label>
                <input
                  id={ids.ownerPassword}
                  data-field="ownerPassword"
                  type="password"
                  required
                  minLength={8}
                  maxLength={128}
                  autoComplete="new-password"
                  value={form.ownerPassword}
                  onChange={(e) => set('ownerPassword', e.target.value)}
                  aria-invalid={invalid('ownerPassword')}
                  aria-describedby={describedBy('ownerPassword', ids.passwordHint)}
                  className={inputClass}
                />
                <p id={ids.passwordHint} className="mt-1 text-xs text-slate-500">
                  {ta('ownerPasswordHint', 'At least 8 characters.')}
                </p>
              </div>
            </fieldset>
          </div>

          <div className="px-6 py-4 border-t border-slate-200 flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={pending}
              className="px-4 py-2 rounded-lg text-sm font-medium border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {ta('cancel', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={pending}
              className="px-4 py-2 rounded-lg text-sm font-medium bg-brand text-white disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {pending ? ta('saving', 'Saving…') : ta('save', 'Save')}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
