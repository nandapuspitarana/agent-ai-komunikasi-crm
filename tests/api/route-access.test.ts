import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  LOCALES,
  getPathLocale,
  stripLocale,
  isAuthPage,
  isProtectedPage,
  isPublicFilePath,
} from '@/lib/route-access';

describe('getPathLocale', () => {
  it('returns the locale that prefixes the path', () => {
    expect(getPathLocale('/id/inbox')).toBe('id');
    expect(getPathLocale('/zh')).toBe('zh');
    expect(getPathLocale('/en/')).toBe('en');
    expect(getPathLocale('/th/settings/users')).toBe('th');
  });

  it('returns null when the first segment is not a supported locale', () => {
    expect(getPathLocale('/')).toBeNull();
    expect(getPathLocale('/inbox')).toBeNull();
    expect(getPathLocale('/fr/inbox')).toBeNull();
    // a segment that merely starts with a locale code is not a locale
    expect(getPathLocale('/idx/inbox')).toBeNull();
    expect(getPathLocale('/english')).toBeNull();
  });

  it('covers every supported locale', () => {
    for (const l of LOCALES) expect(getPathLocale(`/${l}/login`)).toBe(l);
  });
});

describe('stripLocale', () => {
  it('removes only a whole locale segment', () => {
    expect(stripLocale('/id/inbox')).toBe('/inbox');
    expect(stripLocale('/en')).toBe('/');
    expect(stripLocale('/en/')).toBe('/');
    expect(stripLocale('/idx/inbox')).toBe('/idx/inbox');
    expect(stripLocale('/inbox')).toBe('/inbox');
  });
});

describe('isAuthPage', () => {
  it('matches the login page and nothing that merely starts with "login"', () => {
    expect(isAuthPage('/login')).toBe(true);
    expect(isAuthPage('/login/')).toBe(true);
    expect(isAuthPage('/loginx')).toBe(false);
    expect(isAuthPage('/forgot-password')).toBe(false);
  });
});

describe('isProtectedPage (default deny: everything except the public pages)', () => {
  it('protects every dashboard section, including admin, visitors and knowledge', () => {
    for (const p of ['/inbox', '/dashboard', '/agent', '/agent/builder', '/integration', '/settings', '/settings/users', '/admin', '/visitors', '/knowledge']) {
      expect(isProtectedPage(p), p).toBe(true);
    }
  });

  it('protects pages that do not exist yet (new sections cannot be forgotten)', () => {
    expect(isProtectedPage('/reports')).toBe(true);
    expect(isProtectedPage('/loginx')).toBe(true);
  });

  it('keeps the public pages public', () => {
    for (const p of ['/', '/login', '/forgot-password', '/reset-password', '/reset-password/']) {
      expect(isProtectedPage(p), p).toBe(false);
    }
  });

  it('agrees with the pages in src/app/[lang]: every (dashboard) page is protected, every other page is public', () => {
    const root = path.resolve(__dirname, '../../src/app/[lang]');
    const pages: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (e.name === 'page.tsx') pages.push(path.relative(root, dir).split(path.sep).join('/'));
      }
    };
    walk(root);
    expect(pages.length).toBeGreaterThan(5);
    for (const rel of pages) {
      const inDashboard = rel.split('/')[0] === '(dashboard)';
      // route groups "(x)" are not part of the URL
      const url = '/' + rel.split('/').filter((s) => s && !/^\(.*\)$/.test(s)).join('/');
      expect(isProtectedPage(url), `${rel} -> ${url}`).toBe(inDashboard);
    }
  });
});

describe('isPublicFilePath (files from public/ are served as-is, not locale-redirected)', () => {
  it('matches root-level files with an extension', () => {
    for (const p of ['/notification.mp3', '/manifest.json', '/icon-192.png', '/preview.html']) expect(isPublicFilePath(p), p).toBe(true);
  });
  it('does not match pages or localized paths', () => {
    for (const p of ['/', '/inbox', '/en/inbox', '/en/manifest.json', '/settings/users']) expect(isPublicFilePath(p), p).toBe(false);
  });
});
