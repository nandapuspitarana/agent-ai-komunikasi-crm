import { describe, it, expect } from 'vitest';
import {
  CONVERSATION_CATEGORIES,
  countByCategory,
  isConversationCategory,
  matchesCategoryFilter,
  parseCategoryFilter,
  suggestCategory,
  visibleChats,
} from '@/lib/conversation-category';

describe('CONVERSATION_CATEGORIES', () => {
  it('lists exactly technical, support, sales', () => {
    expect([...CONVERSATION_CATEGORIES]).toEqual(['technical', 'support', 'sales']);
  });
});

describe('suggestCategory', () => {
  describe('form category (case-insensitive)', () => {
    it.each(['Kendala Teknis', 'Technical Issue', 'kendala teknis', 'TECHNICAL ISSUE', '  Technical Issue  '])(
      'maps %j to technical',
      (formCategory) => {
        expect(suggestCategory({ formCategory })).toBe('technical');
      },
    );

    it.each([
      'Billing & Pembayaran',
      'Billing & Payment',
      'Layanan & Fasilitas',
      'Services & Facilities',
      'billing & payment',
      'LAYANAN & FASILITAS',
    ])('maps %j to support', (formCategory) => {
      expect(suggestCategory({ formCategory })).toBe('support');
    });

    it.each(['Kemitraan', 'Partnership', 'kemitraan', 'PARTNERSHIP'])('maps %j to sales', (formCategory) => {
      expect(suggestCategory({ formCategory })).toBe('sales');
    });

    it.each(['Pertanyaan Umum', 'General Inquiry', 'Lainnya', 'Other', 'something unknown', '', null])(
      'maps %j to null',
      (formCategory) => {
        expect(suggestCategory({ formCategory })).toBeNull();
      },
    );
  });

  describe('technical keywords in text', () => {
    it.each([
      'Saya tidak bisa login',
      "I can't log in",
      'muncul error 500',
      'aplikasinya crash',
      'ada bug di halaman',
      'tidak bisa masuk ke akun',
      'tidak bisa akses dashboard',
      'halaman tidak bisa dibuka',
      'gak bisa login nih',
      'I cannot login',
      'cannot log in',
      'gagal login terus',
      'aplikasi force close',
      'the page is not working',
      'crashing terus',
      'banyak errors',
      'ada beberapa bugs',
      'app crashed',
      'it crashes',
      'aplikasinya lemot',
      'ERROR di checkout',
    ])('maps %j to technical', (text) => {
      expect(suggestCategory({ text })).toBe('technical');
    });

    it('matches whole words only', () => {
      expect(suggestCategory({ text: 'terror' })).toBeNull();
      expect(suggestCategory({ text: 'debugger' })).toBeNull();
      expect(suggestCategory({ text: 'countdown' })).toBeNull();
      expect(suggestCategory({ text: 'crashlytics' })).toBeNull();
    });

    it('does not treat "down" or "hang" as technical (false positives)', () => {
      expect(suggestCategory({ text: 'mau DP down payment dulu' })).toBeNull();
      expect(suggestCategory({ text: 'hang on' })).toBeNull();
    });

    it('treats non-string inputs as absent', () => {
      expect(suggestCategory({ formCategory: 5 as any, text: 7 as any, classification: 9 as any })).toBeNull();
      expect(suggestCategory({ formCategory: 5 as any, text: 'ada bug', classification: 'warm' })).toBe('technical');
      expect(suggestCategory({ text: {} as any, classification: 'warm' })).toBe('sales');
      expect(suggestCategory({ classification: 3 as any })).toBeNull();
    });

    it('returns null for text without technical keywords and no classification', () => {
      expect(suggestCategory({ text: 'mau tanya harga paket' })).toBeNull();
      expect(suggestCategory({ text: '' })).toBeNull();
      expect(suggestCategory({ text: null })).toBeNull();
      expect(suggestCategory({})).toBeNull();
    });
  });

  describe('classification', () => {
    it('maps support to support', () => {
      expect(suggestCategory({ classification: 'support' })).toBe('support');
    });

    it.each(['warm', 'hot_lead', 'booking'])('maps %s to sales', (classification) => {
      expect(suggestCategory({ classification })).toBe('sales');
    });

    it('maps cold to null', () => {
      expect(suggestCategory({ classification: 'cold' })).toBeNull();
    });

    it('maps unknown or empty classification to null', () => {
      expect(suggestCategory({ classification: 'whatever' })).toBeNull();
      expect(suggestCategory({ classification: null })).toBeNull();
    });
  });

  describe('priority', () => {
    it('form category beats text keywords', () => {
      expect(suggestCategory({ formCategory: 'Kemitraan', text: 'error' })).toBe('sales');
    });

    it('text keywords beat classification', () => {
      expect(suggestCategory({ text: 'tidak bisa login', classification: 'hot_lead' })).toBe('technical');
    });

    it('falls through an unmapped form category to text, then classification', () => {
      expect(suggestCategory({ formCategory: 'Other', text: 'ada bug' })).toBe('technical');
      expect(suggestCategory({ formCategory: 'Other', text: 'halo', classification: 'warm' })).toBe('sales');
    });
  });
});

describe('isConversationCategory', () => {
  it('accepts the three valid values', () => {
    expect(isConversationCategory('technical')).toBe(true);
    expect(isConversationCategory('support')).toBe(true);
    expect(isConversationCategory('sales')).toBe(true);
  });

  it('rejects anything else', () => {
    expect(isConversationCategory('billing')).toBe(false);
    expect(isConversationCategory(null)).toBe(false);
    expect(isConversationCategory(3)).toBe(false);
    expect(isConversationCategory(undefined)).toBe(false);
    expect(isConversationCategory('Sales')).toBe(false);
  });
});

describe('parseCategoryFilter', () => {
  it('returns known filter values', () => {
    expect(parseCategoryFilter('technical')).toBe('technical');
    expect(parseCategoryFilter('support')).toBe('support');
    expect(parseCategoryFilter('sales')).toBe('sales');
    expect(parseCategoryFilter('none')).toBe('none');
    expect(parseCategoryFilter('all')).toBe('all');
  });

  it('falls back to all for unknown or missing values', () => {
    expect(parseCategoryFilter('x')).toBe('all');
    expect(parseCategoryFilter(null)).toBe('all');
    expect(parseCategoryFilter('')).toBe('all');
  });
});

describe('matchesCategoryFilter', () => {
  it('none matches only uncategorized chats', () => {
    expect(matchesCategoryFilter(null, 'none')).toBe(true);
    expect(matchesCategoryFilter(undefined, 'none')).toBe(true);
    expect(matchesCategoryFilter('sales', 'none')).toBe(false);
  });

  it('all matches everything', () => {
    expect(matchesCategoryFilter('sales', 'all')).toBe(true);
    expect(matchesCategoryFilter(null, 'all')).toBe(true);
  });

  it('a category filter matches only that category', () => {
    expect(matchesCategoryFilter('sales', 'sales')).toBe(true);
    expect(matchesCategoryFilter('support', 'sales')).toBe(false);
    expect(matchesCategoryFilter(null, 'sales')).toBe(false);
  });
});

describe('countByCategory', () => {
  it('counts per category, none and all', () => {
    expect(countByCategory([{ category: 'sales' }, { category: null }, {}])).toEqual({
      all: 3,
      technical: 0,
      support: 0,
      sales: 1,
      none: 2,
    });
  });

  it('counts an invalid category as none', () => {
    expect(countByCategory([{ category: 'billing' }, { category: 'technical' }])).toEqual({
      all: 2,
      technical: 1,
      support: 0,
      sales: 0,
      none: 1,
    });
  });

  it('returns zeros for an empty list', () => {
    expect(countByCategory([])).toEqual({ all: 0, technical: 0, support: 0, sales: 0, none: 0 });
  });
});

describe('visibleChats', () => {
  const chats = [
    { id: 'a', category: 'sales' },
    { id: 'b', category: 'support' },
    { id: 'c', category: null },
    { id: 'd', category: 'sales' },
    { id: 'e' },
  ];

  it('with a category filter keeps only matching chats plus sticky ones, in input order', () => {
    const result = visibleChats(chats, 'sales', new Set(['b', 'e']));
    expect(result.map((c) => c.id)).toEqual(['a', 'b', 'd', 'e']);
  });

  it('without sticky ids keeps only matching chats', () => {
    expect(visibleChats(chats, 'sales', new Set()).map((c) => c.id)).toEqual(['a', 'd']);
  });

  it('the none filter shows uncategorized chats plus sticky ones', () => {
    expect(visibleChats(chats, 'none', new Set(['a'])).map((c) => c.id)).toEqual(['a', 'c', 'e']);
  });

  it('all returns every chat', () => {
    expect(visibleChats(chats, 'all', new Set()).map((c) => c.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('ignores sticky ids that are not in the list', () => {
    expect(visibleChats(chats, 'sales', new Set(['zzz'])).map((c) => c.id)).toEqual(['a', 'd']);
  });
});
