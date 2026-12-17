/**
 * Team category for inbox conversations: pure rules for suggesting a category,
 * and for filtering/counting chats by category. No I/O, safe for client and server.
 */

export const CONVERSATION_CATEGORIES = ['technical', 'support', 'sales'] as const;

export type ConversationCategory = (typeof CONVERSATION_CATEGORIES)[number];

export function isConversationCategory(v: unknown): v is ConversationCategory {
  return typeof v === 'string' && (CONVERSATION_CATEGORIES as readonly string[]).includes(v);
}

/** Contact-form category names (id + en) -> team category. Keys are lowercase/trimmed. */
const FORM_CATEGORY_MAP: Record<string, ConversationCategory> = {
  'kendala teknis': 'technical',
  'technical issue': 'technical',
  'billing & pembayaran': 'support',
  'billing & payment': 'support',
  'layanan & fasilitas': 'support',
  'services & facilities': 'support',
  kemitraan: 'sales',
  partnership: 'sales',
};

/** Lead classification -> team category. */
const CLASSIFICATION_MAP: Record<string, ConversationCategory> = {
  support: 'support',
  warm: 'sales',
  hot_lead: 'sales',
  booking: 'sales',
};

/** Whole-word / whole-phrase technical keywords, matched case-insensitively. */
const TECHNICAL_KEYWORDS = new RegExp(
  '\\b(?:' +
    [
      'errors?',
      'bugs?',
      'crash(?:es|ed|ing)?',
      'not\\s+working',
      'tidak\\s+bisa\\s+(?:login|masuk|akses|dibuka)',
      'gak\\s+bisa\\s+login',
      "can['’]t\\s+log\\s?in",
      'cannot\\s+log\\s?in',
      'gagal\\s+login',
      'force\\s+close',
      'lemot',
    ].join('|') +
    ')\\b',
  'i',
);

/**
 * Suggests a team category. Priority: contact-form category, then technical
 * keywords in the text, then lead classification. Returns null when nothing matches.
 */
export function suggestCategory(input: {
  formCategory?: string | null;
  text?: string | null;
  classification?: string | null;
}): ConversationCategory | null {
  const form = typeof input.formCategory === 'string' ? input.formCategory.trim().toLowerCase() : undefined;
  if (form && Object.prototype.hasOwnProperty.call(FORM_CATEGORY_MAP, form)) {
    return FORM_CATEGORY_MAP[form];
  }

  if (typeof input.text === 'string' && TECHNICAL_KEYWORDS.test(input.text)) {
    return 'technical';
  }

  const classification =
    typeof input.classification === 'string' ? input.classification.trim().toLowerCase() : undefined;
  if (classification && Object.prototype.hasOwnProperty.call(CLASSIFICATION_MAP, classification)) {
    return CLASSIFICATION_MAP[classification];
  }

  return null;
}

export type CategoryFilter = 'all' | ConversationCategory | 'none';

export function parseCategoryFilter(v: string | null): CategoryFilter {
  if (v === 'all' || v === 'none') return v;
  return isConversationCategory(v) ? v : 'all';
}

export function matchesCategoryFilter(category: string | null | undefined, filter: CategoryFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'none') return !isConversationCategory(category);
  return category === filter;
}

export function countByCategory(chats: { category?: string | null }[]): Record<CategoryFilter, number> {
  const counts: Record<CategoryFilter, number> = { all: chats.length, technical: 0, support: 0, sales: 0, none: 0 };
  for (const chat of chats) {
    if (isConversationCategory(chat.category)) counts[chat.category] += 1;
    else counts.none += 1;
  }
  return counts;
}

/**
 * Chats to show for the active filter. Chats whose id is in `stickyIds` stay visible even when
 * they no longer match, so changing a category under a filter does not make the row vanish
 * until the filter changes. Input order is preserved.
 */
export function visibleChats<T extends { id: string; category?: string | null }>(
  chats: T[],
  filter: CategoryFilter,
  stickyIds: ReadonlySet<string>,
): T[] {
  if (filter === 'all') return chats;
  return chats.filter((chat) => stickyIds.has(chat.id) || matchesCategoryFilter(chat.category, filter));
}
