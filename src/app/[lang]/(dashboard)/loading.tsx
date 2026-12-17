'use client';

import { PageSkeleton } from '@/components/ui/Skeleton';
import { useTranslation } from '@/lib/i18n/I18nContext';

// Shown inside the (persistent) dashboard shell while the next page's code loads.
export default function DashboardLoading() {
  const { t } = useTranslation();
  return <PageSkeleton label={t('common', 'loading', 'Loading...')} />;
}
