'use client';

import { InboxPageSkeleton } from '@/components/inbox/InboxSkeletons';
import { useTranslation } from '@/lib/i18n/I18nContext';

export default function InboxLoading() {
  const { t } = useTranslation();
  return <InboxPageSkeleton title={t('inbox', 'omniInbox')} />;
}
