'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSession } from 'next-auth/react';
import { AlertCircle, AlertTriangle, CheckCircle2, Download, Plus, ShieldAlert, X } from 'lucide-react';
import { useTranslation } from '@/lib/i18n/I18nContext';
import {
  MAX_BILLING_DAYS,
  billingCsvFilename,
  buildBillingCsv,
  needsRetentionWarning,
  tenantLabel,
  zonedMidnightToUtc,
} from '@/lib/admin-billing';
import AdminSummaryCards from '@/components/admin/AdminSummaryCards';
import UsageTrendChart from '@/components/admin/UsageTrendChart';
import TenantBillingTable from '@/components/admin/TenantBillingTable';
import PeriodPicker from '@/components/admin/PeriodPicker';
import AddTenantDialog from '@/components/admin/AddTenantDialog';
import { errorCodeOf, errorMessageFor, formatInt, modelLabel, tenantLabelsFrom, type AdminOverview } from '@/components/admin/shared';

type Period = { from: string; to: string };
// `code` is the API's machine error code (localized on render); `status` is the HTTP status when there was a response.
type LoadError = { code: string | null; status: number | null };

function Banner({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 px-4 py-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-sm">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" />
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="h-32 rounded-xl bg-slate-200/70" />
        ))}
      </div>
      <div className="h-56 rounded-xl bg-slate-200/70" />
      <div className="h-80 rounded-xl bg-slate-200/70" />
    </div>
  );
}

export default function AdminPage() {
  const { t, locale } = useTranslation();
  const ta = useCallback((key: string, fallback: string) => t('admin', key, fallback), [t]);
  const { data: session, status: sessionStatus } = useSession();
  const isSuperAdmin = session?.user?.role === 'SUPER_ADMIN';

  // `query` null = no from/to yet: the server picks the current month in its billing time zone.
  const [query, setQuery] = useState<Period | null>(null);
  const [tz, setTz] = useState<string | null>(null);
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<LoadError | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [addOpen, setAddOpen] = useState(false);
  // `seq` restarts the auto-hide timer when a second tenant is created while the first notice is still showing.
  const [created, setCreated] = useState<{ name: string; ownerEmail: string; seq: number } | null>(null);

  useEffect(() => {
    if (!created) return;
    const timer = setTimeout(() => setCreated(null), 5000);
    return () => clearTimeout(timer);
  }, [created]);

  useEffect(() => {
    if (!isSuperAdmin) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    const qs = query ? `?${new URLSearchParams({ from: query.from, to: query.to }).toString()}` : '';
    (async () => {
      try {
        const res = await fetch(`/api/admin/overview${qs}`, { signal: controller.signal, cache: 'no-store' });
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          throw Object.assign(new Error(`HTTP ${res.status}`), { code: errorCodeOf(body), status: res.status });
        }
        const json = (await res.json()) as AdminOverview;
        if (controller.signal.aborted) return;
        setData(json);
        setTz(json.period.tz);
      } catch (err) {
        if (controller.signal.aborted) return;
        // Keep the last good data mounted (search, sort and expanded rows survive); the banner shows the error.
        const { code = null, status = null } = err as { code?: string | null; status?: number | null };
        setError({ code, status });
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();

    return () => controller.abort();
  }, [isSuperAdmin, query, reloadKey]);

  const period = data?.period ?? null;
  const ai = data?.ai ?? null;

  const retentionDate = useMemo(() => {
    if (!period || !ai || ai.status !== 'ok' || !ai.oldestAvailable) return null;
    try {
      const start = zonedMidnightToUtc(period.from, period.tz);
      const end = zonedMidnightToUtc(period.to, period.tz);
      if (!needsRetentionWarning({ ...period, start, end }, ai.oldestAvailable)) return null;
      return new Date(ai.oldestAvailable).toLocaleDateString(locale, { timeZone: period.tz });
    } catch {
      return null;
    }
  }, [period, ai, locale]);

  const closeAdd = useCallback(() => setAddOpen(false), []);
  const onTenantCreated = useCallback((tenant: { id: string; name: string; ownerEmail: string }) => {
    setAddOpen(false);
    setReloadKey((k) => k + 1);
    setCreated((prev) => ({ name: tenant.name, ownerEmail: tenant.ownerEmail, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  const exportCsv = () => {
    if (!data || data.ai.status !== 'ok') return;
    // tenant_name uses the same localized label as the table, so the CSV follows the UI language.
    const labels = tenantLabelsFrom(ta);
    const csv = '\uFEFF' + buildBillingCsv(data.tenants, data.period, (r) => tenantLabel(r, labels));
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = billingCsvFilename(data.period);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  if (sessionStatus === 'loading') {
    return (
      <div className="p-8">
        <Skeleton />
      </div>
    );
  }

  if (!isSuperAdmin) {
    return (
      <div className="p-8">
        <div className="max-w-md mx-auto mt-16 bg-white rounded-xl border border-slate-200 p-8 text-center">
          <ShieldAlert size={32} className="mx-auto mb-3 text-slate-400" />
          <p className="text-slate-700 font-medium">{ta('forbidden', '403 — Super Admin only')}</p>
        </div>
      </div>
    );
  }

  const aiUnavailable = ai?.status === 'unavailable';
  const unpricedCount = ai?.status === 'ok' ? ai.totals.unpriced_count : 0;
  const unpricedModels = ai?.status === 'ok' ? (ai.unpricedModels ?? []) : [];
  const errorMessage = (() => {
    if (!error) return '';
    const { key, fallback } = errorMessageFor(error.code);
    const text = ta(key, fallback).replace('{max}', String(MAX_BILLING_DAYS));
    return key === 'errGeneric' && error.status
      ? `${text} ${ta('httpErrorSuffix', '(HTTP {status})').replace('{status}', String(error.status))}`
      : text;
  })();
  const pickerValue: Period | null = query ?? (period ? { from: period.from, to: period.to } : null);

  return (
    <div className="p-4 md:p-8 space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{ta('title', 'Admin · Billing')}</h1>
          <p className="text-slate-500">{ta('subtitle', 'Platform-wide usage and AI cost per tenant for the selected period.')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {tz && pickerValue && <PeriodPicker value={pickerValue} tz={tz} onChange={setQuery} />}
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium bg-brand text-white"
          >
            <Plus size={16} />
            {ta('addTenant', 'Add tenant')}
          </button>
          <button
            type="button"
            onClick={exportCsv}
            // A failed refetch leaves the previous period's data on screen: exporting it would not match the picker.
            disabled={loading || !data || aiUnavailable || !!error}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium bg-brand text-white disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Download size={16} />
            {ta('exportCsv', 'Export CSV')}
          </button>
        </div>
      </div>

      {/* Always mounted so screen readers announce the notice when its content appears. */}
      <div role="status" className="empty:mb-0">
        {created && (
          <div className="flex items-center gap-3 px-4 py-3 rounded-lg border border-green-200 bg-green-50 text-green-800 text-sm">
            <CheckCircle2 size={16} className="shrink-0" />
            <span className="flex-1 min-w-0 break-words">
              {ta('tenantCreated', 'Tenant {name} created. The owner signs in with {email}.')
                .replace('{name}', () => created.name)
                .replace('{email}', () => created.ownerEmail)}
            </span>
            <button
              type="button"
              onClick={() => setCreated(null)}
              aria-label={t('common', 'close')}
              className="p-1 rounded-lg hover:bg-green-100"
            >
              <X size={16} />
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="flex items-center gap-3 px-4 py-3 rounded-lg border border-red-200 bg-red-50 text-red-700 text-sm" role="alert">
          <AlertCircle size={16} className="shrink-0" />
          <span className="flex-1">
            {ta('loadError', 'Failed to load admin data')}: {errorMessage}
          </span>
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="px-3 py-1 rounded-lg bg-white border border-red-200 font-medium hover:bg-red-100"
          >
            {ta('retry', 'Try again')}
          </button>
        </div>
      )}

      {/* Initial load only: later refetches keep the previous data mounted (dimmed) so search, sort and expanded rows survive. */}
      {loading && !data && <Skeleton />}

      {data && (
        <div className={`space-y-6 transition-opacity ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          {retentionDate && (
            <Banner>{ta('warnRetention', 'Token data is available since {date}').replace('{date}', retentionDate)}</Banner>
          )}
          {aiUnavailable && <Banner>{ta('warnAiUnavailable', 'AI service unreachable — token figures are unavailable')}</Banner>}
          {unpricedCount > 0 && (
            <Banner>
              {ta('warnUnpriced', '{count} calls without a price — cost not included in the totals.').replace(
                '{count}',
                formatInt(unpricedCount, locale)
              )}
              {unpricedModels.length > 0 &&
                ` ${ta('warnUnpricedModels', 'Models: {models}').replace('{models}', unpricedModels.map((m) => modelLabel(ta, m)).join(', '))}`}
            </Banner>
          )}

          <AdminSummaryCards platform={data.platform} ai={data.ai} />
          {data.ai.status === 'ok' && <UsageTrendChart byDay={data.ai.byDay ?? []} period={data.period} />}
          <TenantBillingTable tenants={data.tenants} />
        </div>
      )}

      <AddTenantDialog open={addOpen} onClose={closeAdd} onCreated={onTenantCreated} />
    </div>
  );
}
