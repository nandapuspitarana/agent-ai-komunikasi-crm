import React from 'react';
import { Skeleton } from '@/components/ui/Skeleton';

/** Rows shaped like conversation list items, so the list does not jump when data arrives. */
export function ConversationListSkeleton({ rows = 7 }: { rows?: number }) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="p-4 border-b border-slate-100 space-y-2">
          <div className="flex justify-between gap-4">
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-3 w-10" />
          </div>
          <Skeleton className="h-3 w-56 max-w-full" />
          <div className="flex gap-1.5 pt-1">
            <Skeleton className="h-4 w-14 rounded-full" />
            <Skeleton className="h-4 w-16 rounded-full" />
            <Skeleton className="h-4 w-20 rounded-full ml-auto" />
          </div>
        </div>
      ))}
    </div>
  );
}

const BUBBLES: Array<{ side: 'start' | 'end'; width: string; height: string }> = [
  { side: 'start', width: 'w-40', height: 'h-12' },
  { side: 'end', width: 'w-72', height: 'h-16' },
  { side: 'start', width: 'w-56', height: 'h-12' },
  { side: 'end', width: 'w-64', height: 'h-20' },
  { side: 'start', width: 'w-48', height: 'h-12' },
];

export function ThreadSkeleton() {
  return (
    <div className="flex-1 p-6 space-y-4 overflow-hidden" aria-hidden="true">
      {BUBBLES.map((b, i) => (
        <div key={i} className={`flex ${b.side === 'end' ? 'justify-end' : 'justify-start'}`}>
          <Skeleton className={`${b.width} ${b.height} max-w-[70%] rounded-2xl`} />
        </div>
      ))}
    </div>
  );
}

/** Whole inbox while its route loads: same columns as the page's own loading state, so nothing shifts. */
export function InboxPageSkeleton({ title }: { title: string }) {
  return (
    <div className="@container h-full flex bg-white overflow-hidden" aria-busy="true">
      <div className="w-full @3xl:w-72 @5xl:w-80 shrink-0 @3xl:border-r border-slate-200 flex flex-col">
        <div className="p-4 border-b border-slate-200 bg-slate-50">
          <h2 className="font-semibold text-slate-800">{title}</h2>
          <Skeleton className="h-3 w-32 mt-1.5" />
        </div>
        <div className="flex-1 overflow-hidden">
          <ConversationListSkeleton />
        </div>
      </div>
      <div className="flex-1 min-w-0 flex-col bg-slate-50/50 hidden @3xl:flex">
        <div className="p-4 bg-white border-b border-slate-200 flex items-center gap-3" aria-hidden="true">
          <Skeleton className="w-10 h-10 rounded-full" />
          <div className="space-y-2">
            <Skeleton className="h-3.5 w-48" />
            <Skeleton className="h-3 w-20" />
          </div>
        </div>
        <ThreadSkeleton />
        <div className="p-4 bg-white border-t border-slate-200" aria-hidden="true">
          <Skeleton className="h-11 w-full rounded-2xl" />
        </div>
      </div>
    </div>
  );
}

export function VisitorPanelSkeleton() {
  return (
    <div className="p-4 space-y-4" aria-hidden="true">
      <div className="bg-white rounded-xl p-4 border border-slate-200 flex flex-col items-center gap-3">
        <Skeleton className="h-14 w-14 rounded-full" />
        <Skeleton className="h-3.5 w-28" />
        <Skeleton className="h-3 w-36" />
      </div>
      <div className="bg-white rounded-xl p-4 border border-slate-200 space-y-3">
        <Skeleton className="h-3 w-24" />
        <div className="flex justify-between">
          <Skeleton className="h-5 w-20 rounded-full" />
          <Skeleton className="h-4 w-10" />
        </div>
        <Skeleton className="h-2 w-full rounded-full" />
      </div>
      <div className="bg-white rounded-xl p-4 border border-slate-200 grid grid-cols-2 gap-3">
        <Skeleton className="h-10" />
        <Skeleton className="h-10" />
      </div>
    </div>
  );
}
