'use client';

import { ClipboardList, FileText } from 'lucide-react';
import type { FormSubmission } from '@/lib/inbox-message-format';

/** A visitor's form submission or report, shown in the inbox as a field list. */
export function FormSubmissionCard({ submission, title }: { submission: FormSubmission; title: string }) {
  const Icon = submission.kind === 'form' ? ClipboardList : FileText;
  return (
    <div data-testid="form-submission" className="min-w-[14rem]">
      <div className="flex items-center gap-1.5 mb-2 text-xs font-semibold text-emerald-700">
        <Icon size={14} aria-hidden="true" />
        <span>{title}</span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        {submission.entries.map((entry, i) => (
          <div key={i} className="contents">
            <dt className="text-slate-500 [overflow-wrap:anywhere]">{entry.key}</dt>
            <dd className="font-medium text-slate-800 whitespace-pre-wrap [overflow-wrap:anywhere]">
              {entry.value || <span className="text-slate-400 font-normal">—</span>}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
