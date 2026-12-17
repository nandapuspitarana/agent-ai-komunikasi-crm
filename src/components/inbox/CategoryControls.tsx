'use client';

import React from 'react';
import { useTranslation } from '@/lib/i18n/I18nContext';
import {
  CONVERSATION_CATEGORIES,
  isConversationCategory,
  type CategoryFilter,
  type ConversationCategory,
} from '@/lib/conversation-category';

const CATEGORY_LABEL_KEY: Record<ConversationCategory, string> = {
  technical: 'catTechnical',
  support: 'catSupport',
  sales: 'catSales',
};

const CATEGORY_LABEL_FALLBACK: Record<ConversationCategory, string> = {
  technical: 'Technical',
  support: 'Support',
  sales: 'Sales',
};

const CATEGORY_BADGE_CLASS: Record<ConversationCategory, string> = {
  technical: 'bg-sky-100 text-sky-800',
  support: 'bg-amber-100 text-amber-800',
  sales: 'bg-emerald-100 text-emerald-800',
};

const FILTER_ORDER: CategoryFilter[] = ['all', ...CONVERSATION_CATEGORIES, 'none'];

const FILTER_LABEL_KEY: Record<CategoryFilter, string> = {
  all: 'catAll',
  technical: 'catTechnical',
  support: 'catSupport',
  sales: 'catSales',
  none: 'catNone',
};

const FILTER_LABEL_FALLBACK: Record<CategoryFilter, string> = {
  all: 'All',
  technical: 'Technical',
  support: 'Support',
  sales: 'Sales',
  none: 'Uncategorized',
};

function useCategoryLabel() {
  const { t } = useTranslation();
  return (category: ConversationCategory) =>
    t('inbox', CATEGORY_LABEL_KEY[category], CATEGORY_LABEL_FALLBACK[category]);
}

/** Small pill for a conversation's team category. Renders nothing when there is none. */
export function CategoryBadge({ category }: { category?: string | null }) {
  const label = useCategoryLabel();
  if (!isConversationCategory(category)) return null;
  return (
    <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${CATEGORY_BADGE_CLASS[category]}`}>
      {label(category)}
    </span>
  );
}

interface CategoryFilterTabsProps {
  value: CategoryFilter;
  counts: Record<CategoryFilter, number>;
  onChange: (next: CategoryFilter) => void;
}

/** Compact filter tabs (All / Technical / Support / Sales / Uncategorized) with counts; wrap to a second row instead of scrolling. */
export function CategoryFilterTabs({ value, counts, onChange }: CategoryFilterTabsProps) {
  const { t } = useTranslation();

  // Arrow keys move between tabs (roving tabindex), as expected from a tablist.
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const index = FILTER_ORDER.indexOf(value);
    const next = FILTER_ORDER[(index + step + FILTER_ORDER.length) % FILTER_ORDER.length];
    onChange(next);
    const tabs = event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]');
    tabs[FILTER_ORDER.indexOf(next)]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label={t('inbox', 'categoryFilter', 'Filter by team')}
      onKeyDown={handleKeyDown}
      className="flex flex-wrap items-center gap-1 mt-3"
    >
      {FILTER_ORDER.map((key) => {
        const selected = key === value;
        return (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(key)}
            className={`flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-brand/30 ${
              selected
                ? 'bg-brand text-white border-brand'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            {t('inbox', FILTER_LABEL_KEY[key], FILTER_LABEL_FALLBACK[key])}
            <span className={`tabular-nums text-[10px] ${selected ? 'text-white/80' : 'text-slate-400'}`}>{counts[key] ?? 0}</span>
          </button>
        );
      })}
    </div>
  );
}

interface CategoryPickerProps {
  value?: string | null;
  suggested?: string | null;
  /** Name of the agent who last set the category (shown only while a category is set). */
  setByName?: string | null;
  onChange: (next: ConversationCategory | null) => void;
  disabled?: boolean;
}

/** Native select to set or clear the team, plus a one-click chip to apply the suggested team. */
export function CategoryPicker({ value, suggested, setByName, onChange, disabled }: CategoryPickerProps) {
  const { t } = useTranslation();
  const label = useCategoryLabel();
  const current = isConversationCategory(value) ? value : null;
  const suggestion = !current && isConversationCategory(suggested) ? suggested : null;

  return (
    <div className="flex items-center gap-2 min-w-0">
      {suggestion && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange(suggestion)}
          className="shrink-0 whitespace-nowrap rounded-full border border-dashed border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-600 transition-colors duration-150 hover:bg-slate-100 disabled:opacity-50 outline-none focus-visible:ring-2 focus-visible:ring-brand/30 animate-in fade-in duration-200"
        >
          {t('inbox', 'categorySuggested', 'Suggested')}: <span className="font-semibold text-slate-800">{label(suggestion)}</span>
          {' · '}
          <span className="font-semibold text-brand">{t('inbox', 'categoryApply', 'Apply')}</span>
        </button>
      )}
      <div className="flex items-center gap-1.5 min-w-0">
        <select
          aria-label={t('inbox', 'category', 'Team')}
          title={t('inbox', 'category', 'Team')}
          className="px-3 py-1.5 bg-white border border-slate-300 text-slate-700 text-xs rounded-lg outline-none cursor-pointer transition-colors hover:border-slate-400 focus-visible:ring-2 focus-visible:ring-brand/30 disabled:opacity-50 disabled:cursor-not-allowed"
          value={current ?? ''}
          disabled={disabled}
          onChange={(e) => onChange(isConversationCategory(e.target.value) ? e.target.value : null)}
        >
          <option value="">{t('inbox', 'categoryNone', 'No team')}</option>
          {CONVERSATION_CATEGORIES.map((category) => (
            <option key={category} value={category}>
              {label(category)}
            </option>
          ))}
        </select>
        {current && setByName && (
          <span
            className="max-w-[7rem] truncate whitespace-nowrap text-[10px] text-slate-400"
            title={`${t('inbox', 'categoryBy', 'by')} ${setByName}`}
          >
            {t('inbox', 'categoryBy', 'by')} {setByName}
          </span>
        )}
      </div>
    </div>
  );
}
