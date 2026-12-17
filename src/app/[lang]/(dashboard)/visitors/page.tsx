'use client';

export const dynamic = 'force-dynamic';

import React, { useState, useEffect, useRef } from 'react';
import { Search, Filter } from 'lucide-react';
import VisitorStatsCards from '@/components/visitors/VisitorStatsCards';
import VisitorTable from '@/components/visitors/VisitorTable';
import VisitorDetailDrawer from '@/components/visitors/VisitorDetailDrawer';
import VisitorPagination from '@/components/visitors/VisitorPagination';
import { useTranslation } from '@/lib/i18n/I18nContext';
import { VISITOR_PAGE_SIZE } from '@/lib/visitor-list';

export default function VisitorsPage() {
  const { t } = useTranslation();
  const [data, setData] = useState<any[]>([]);
  const [stats, setStats] = useState({ total: 0, hot_leads: 0, booking_ready: 0, avg_score: 0 });
  const [loading, setLoading] = useState(true);
  
  // Filters
  const [search, setSearch] = useState('');
  const [classification, setClassification] = useState('');
  const [minScore, setMinScore] = useState('');
  
  // Drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedVisitorId, setSelectedVisitorId] = useState<string | null>(null);

  // Paging: the API returns one page plus the total number of matching visitors.
  const [page, setPage] = useState(1);
  const [totalMatching, setTotalMatching] = useState(0);

  // Debounce search
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    // Nothing new to search for (e.g. on mount): do not touch the current page.
    if (search === debouncedSearch) return;
    // A new search starts again at the first page (both updates land in one render, so one request).
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 500);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    fetchVisitors();
  }, [debouncedSearch, classification, minScore, page]);

  // Filters can change faster than the API answers: only the latest request may update the table.
  const requestSeq = useRef(0);

  const fetchVisitors = async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    try {
      const query = new URLSearchParams();
      if (debouncedSearch) query.append('search', debouncedSearch);
      if (classification) query.append('classification', classification);
      if (minScore) query.append('minScore', minScore);
      if (page > 1) query.append('page', String(page));
      query.append('limit', String(VISITOR_PAGE_SIZE));

      const res = await fetch(`/api/visitors?${query.toString()}`);
      if (seq !== requestSeq.current) return;
      if (res.ok) {
        const json = await res.json();
        if (seq !== requestSeq.current) return;
        const rows = json.data || [];
        const total = typeof json.total === 'number' ? json.total : rows.length;
        // The list shrank under us (e.g. visitors were removed): go back to the last page that exists.
        const lastPage = Math.max(1, Math.ceil(total / VISITOR_PAGE_SIZE));
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        setData(rows);
        setTotalMatching(total);
        if (json.stats) setStats(json.stats);
      }
    } catch (err) {
      console.error('Failed to fetch visitors', err);
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  };

  const handleViewDetail = (id: string) => {
    setSelectedVisitorId(id);
    setDrawerOpen(true);
  };

  return (
    <div className="p-8 max-w-7xl mx-auto">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-slate-900">{t('visitors', 'title')}</h1>
        <p className="text-slate-600 mt-2">{t('visitors', 'subtitle')}</p>
      </div>

      <VisitorStatsCards stats={stats} />

      {/* Filters */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm mb-6 flex flex-col md:flex-row gap-4 items-center justify-between">
        <div className="relative flex-1 w-full max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
          <input
            type="text"
            placeholder={t('visitors', 'searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand focus:bg-white transition-all text-sm"
          />
        </div>
        
        <div className="flex gap-4 w-full md:w-auto">
          <div className="flex items-center gap-2">
            <Filter size={16} className="text-slate-500" />
            <select
              value={classification}
              onChange={(e) => { setClassification(e.target.value); setPage(1); }}
              className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand text-sm"
            >
              <option value="">{t('visitors', 'allIntents')}</option>
              <option value="hot_lead">{t('visitors', 'hotLeads')}</option>
              <option value="booking">{t('visitors', 'booking')}</option>
              <option value="warm">{t('visitors', 'warm')}</option>
              <option value="cold">{t('visitors', 'cold')}</option>
              <option value="support">{t('visitors', 'support')}</option>
            </select>
          </div>
          
          <select
            value={minScore}
            onChange={(e) => { setMinScore(e.target.value); setPage(1); }}
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand text-sm"
          >
            <option value="">{t('visitors', 'anyScore')}</option>
            <option value="50">{t('visitors', 'scoreGt50')}</option>
            <option value="75">{t('visitors', 'scoreGt75')}</option>
            <option value="90">{t('visitors', 'scoreGt90')}</option>
          </select>
        </div>
      </div>

      <VisitorTable 
        visitors={data} 
        isLoading={loading} 
        onViewDetail={handleViewDetail} 
      />

      <VisitorPagination
        page={page}
        pageSize={VISITOR_PAGE_SIZE}
        total={totalMatching}
        disabled={loading}
        onPageChange={setPage}
      />

      <VisitorDetailDrawer 
        isOpen={drawerOpen} 
        onClose={() => setDrawerOpen(false)} 
        visitorId={selectedVisitorId} 
      />
    </div>
  );
}
