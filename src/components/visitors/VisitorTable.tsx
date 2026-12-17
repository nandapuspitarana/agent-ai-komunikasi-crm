import React from 'react';
import ClassificationBadge from './ClassificationBadge';
import LeadScoreBadge from './LeadScoreBadge';
import { Eye, Smartphone, Monitor } from 'lucide-react';
import { useTranslation } from '@/lib/i18n/I18nContext';
import { Skeleton } from '@/components/ui/Skeleton';

interface VisitorTableProps {
  visitors: any[];
  isLoading: boolean;
  onViewDetail: (visitorId: string) => void;
}

export default function VisitorTable({ visitors, isLoading, onViewDetail }: VisitorTableProps) {
  const { t } = useTranslation();

  // First load: skeleton rows in the real table frame. Later loads (filter/search changes)
  // keep the current rows on screen, dimmed, so the table does not collapse and jump.
  const initialLoading = isLoading && visitors.length === 0;
  const refreshing = isLoading && visitors.length > 0;

  if (!isLoading && visitors.length === 0) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-8 text-center animate-in fade-in duration-200">
        <p className="text-slate-600">{t('visitors', 'noVisitors')}</p>
      </div>
    );
  }

  return (
    <div className="relative bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden" aria-busy={isLoading}>
      {isLoading && (
        <>
          <span className="sr-only" role="status">{t('visitors', 'loading')}</span>
          {/* Thin indeterminate bar along the top edge while results refresh. */}
          <div className="absolute inset-x-0 top-0 h-0.5 overflow-hidden z-10" aria-hidden="true">
            <div className="h-full w-1/3 bg-brand/70 rounded-full animate-[table-progress_1.1s_ease-in-out_infinite]" />
          </div>
        </>
      )}
      <div className={`overflow-x-auto transition-opacity duration-200 ${refreshing ? 'opacity-50 pointer-events-none' : ''}`}>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="px-4 py-3 text-left font-semibold text-slate-700">{t('visitors', 'score')}</th>
              <th className="px-4 py-3 text-left font-semibold text-slate-700">{t('visitors', 'visitor')}</th>
              <th className="px-4 py-3 text-left font-semibold text-slate-700">{t('visitors', 'classification')}</th>
              <th className="px-4 py-3 text-left font-semibold text-slate-700">{t('visitors', 'deviceSource')}</th>
              <th className="px-4 py-3 text-left font-semibold text-slate-700">{t('visitors', 'sessions')}</th>
              <th className="px-4 py-3 text-left font-semibold text-slate-700">{t('visitors', 'lastSeen')}</th>
              <th className="px-4 py-3 text-right font-semibold text-slate-700">{t('visitors', 'actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {initialLoading && Array.from({ length: 6 }).map((_, i) => (
              <tr key={`skeleton-${i}`} aria-hidden="true">
                <td className="px-4 py-3.5"><Skeleton className="h-6 w-20 rounded-full" /></td>
                <td className="px-4 py-3.5 space-y-1.5"><Skeleton className="h-3.5 w-24" /><Skeleton className="h-3 w-16" /></td>
                <td className="px-4 py-3.5"><Skeleton className="h-5 w-20 rounded-full" /></td>
                <td className="px-4 py-3.5"><Skeleton className="h-3.5 w-32" /></td>
                <td className="px-4 py-3.5"><Skeleton className="h-3.5 w-6" /></td>
                <td className="px-4 py-3.5"><Skeleton className="h-3.5 w-28" /></td>
                <td className="px-4 py-3.5"><Skeleton className="h-7 w-14 ml-auto rounded-lg" /></td>
              </tr>
            ))}
            {visitors.map((visitor) => (
              <tr key={visitor.id} className="hover:bg-slate-50 transition-colors">
                <td className="px-4 py-3">
                  <LeadScoreBadge score={visitor.leadScore} />
                </td>
                <td className="px-4 py-3">
                  <p className="font-bold text-slate-900">{visitor.name || t('visitors', 'anonymous')}</p>
                  {visitor.email && <p className="text-xs text-slate-500">{visitor.email}</p>}
                  {visitor.phone && <p className="text-xs text-slate-500">{visitor.phone}</p>}
                  {!visitor.name && !visitor.email && <p className="text-xs text-slate-400 font-mono">{visitor.contactId.substring(0, 8)}...</p>}
                </td>
                <td className="px-4 py-3">
                  <ClassificationBadge classification={visitor.leadClassification} />
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-1.5 text-slate-600 mb-1">
                    {visitor.deviceType === 'mobile' ? <Smartphone size={14} /> : <Monitor size={14} />}
                    <span className="text-xs">{visitor.browserName || t('visitors', 'unknownBrowser')}</span>
                  </div>
                  {visitor.utmSource && (
                    <span className="inline-block px-1.5 py-0.5 bg-slate-100 text-slate-600 text-[10px] rounded font-medium border border-slate-200">
                      utm: {visitor.utmSource}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-slate-600 font-medium">
                  {visitor.sessions}
                </td>
                <td className="px-4 py-3 text-slate-600 text-xs">
                  {new Date(visitor.lastSeenAt).toLocaleString()}
                </td>
                <td className="px-4 py-3 text-right">
                  <button
                    onClick={() => onViewDetail(visitor.id)}
                    className="p-2 text-brand hover:bg-brand-bg rounded-lg transition-colors inline-flex items-center gap-1 text-xs font-medium"
                  >
                    <Eye size={16} /> {t('visitors', 'view')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
