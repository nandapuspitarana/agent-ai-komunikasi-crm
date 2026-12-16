import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from '@/lib/i18n/I18nContext';

interface VisitorPaginationProps {
  page: number;
  pageSize: number;
  total: number;
  disabled?: boolean;
  onPageChange: (page: number) => void;
}

/** "Showing 21–26 of 26" with Previous / Next. Hidden when everything fits on one page. */
export default function VisitorPagination({ page, pageSize, total, disabled, onPageChange }: VisitorPaginationProps) {
  const { t } = useTranslation();
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (totalPages <= 1) return null;

  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const info = t('visitors', 'pageInfo')
    .replace('{from}', String(from))
    .replace('{to}', String(to))
    .replace('{total}', String(total));

  const btn =
    'inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors';

  return (
    // Controls sit on the left: the bottom-right corner is used by the floating notification banner.
    <nav className="mt-4 flex flex-wrap items-center gap-4" aria-label={t('visitors', 'pagination')}>
      <div className="flex items-center gap-2">
        <button type="button" className={btn} disabled={disabled || page <= 1} onClick={() => onPageChange(page - 1)}>
          <ChevronLeft size={16} aria-hidden="true" />
          {t('visitors', 'prevPage')}
        </button>
        <span className="text-sm text-slate-500 tabular-nums">
          {page} / {totalPages}
        </span>
        <button type="button" className={btn} disabled={disabled || page >= totalPages} onClick={() => onPageChange(page + 1)}>
          {t('visitors', 'nextPage')}
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
      <p className="text-sm text-slate-600" aria-live="polite">{info}</p>
    </nav>
  );
}
