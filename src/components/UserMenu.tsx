'use client';

import { useState, useRef, useEffect } from 'react';
import { signOut } from 'next-auth/react';
import { ChevronDown, LogOut, Settings as SettingsIcon } from 'lucide-react';
import Link from 'next/link';
import { useTranslation } from '@/lib/i18n/I18nContext';
import { localizedHref } from '@/lib/dashboard-nav';

interface UserMenuProps {
  user: {
    email: string;
    name: string | null;
  };
  tenant?: {
    name: string;
  };
}

export default function UserMenu({ user, tenant }: UserMenuProps) {
  const { locale, t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false);
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const handleLogout = async () => {
    const callbackUrl = typeof window !== 'undefined' 
      ? `${window.location.origin}/login` 
      : '/login';
    await signOut({ callbackUrl });
  };

  const initials = user.name
    ? user.name
        .split(' ')
        .map((n) => n[0])
        .join('')
        .toUpperCase()
    : user.email[0].toUpperCase();

  return (
    <div className="relative" ref={menuRef}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        className="flex items-center gap-3 hover:bg-slate-100 active:bg-slate-200/70 px-3 py-2 rounded-lg transition-colors"
      >
        <div className="text-sm text-right max-sm:sr-only">
          <p className="font-medium text-slate-700">{user.name || 'User'}</p>
          <p className="text-xs text-slate-500">{tenant?.name || user.email}</p>
        </div>
        <div className="w-10 h-10 bg-brand-bg text-brand-hover rounded-full flex items-center justify-center font-bold text-sm">
          {initials}
        </div>
        <ChevronDown size={16} className={`text-slate-400 transition-transform duration-200 ease-smooth ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {/* Dropdown Menu */}
      {isOpen && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-56 bg-white rounded-xl shadow-lg shadow-slate-900/10 border border-slate-200 py-1 z-50 origin-top-right animate-in fade-in zoom-in-95 slide-in-from-top-1 duration-150"
        >
          <div className="px-4 py-2 border-b border-slate-200">
            <p className="text-sm font-medium text-slate-900">{user.name || 'User'}</p>
            <p className="text-xs text-slate-500">{user.email}</p>
          </div>

          <Link
            href={localizedHref(locale, '/settings')}
            className="flex items-center gap-2 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 transition-colors"
            onClick={() => setIsOpen(false)}
          >
            <SettingsIcon size={16} />
            {t('sidebar', 'settings')}
          </Link>

          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-2 px-4 py-2 text-sm text-red-600 hover:bg-red-50 transition-colors border-t border-slate-200"
          >
            <LogOut size={16} />
            {t('common', 'logout')}
          </button>
        </div>
      )}
    </div>
  );
}
