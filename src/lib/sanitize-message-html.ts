// Sanitizes chat message HTML before it is rendered with dangerouslySetInnerHTML: in the
// dashboard inbox (sanitizeMessageHtml) and in the web chat widget (sanitizeWidgetHtml).
//
// Messages come from the bot (answer cards, lead forms and quick-reply buttons built in
// responseHtml.ts, quick-replies.ts and the intent data), from agents and from widget
// visitors, so the content must be treated as hostile. The allowlist keeps the markup bot
// cards need and drops scripts, event handlers, styles, images and unsafe URLs.
//
// Bot HTML used inline handlers for its interactive parts. Those never run now; the widget
// profile turns the three known shapes into inert data attributes that ChatUI handles itself:
//   quick reply   onclick="window.postMessage({type:'widget_quick_reply', text, label}, '*')"
//                 -> data-quick-reply / data-quick-reply-label
//   form card     onclick="...postMessage({type:'widget_form_submit', url:'...', payload:d}...)"
//                 -> data-form-submit-url (+ data-form-keys="name" when keys use el.name)
//   builder form  <form onsubmit="...fetch('<webhook>', ...)"> -> data-form-webhook
// The inbox is a transcript, so there form controls and buttons are rendered disabled.
//
// DOMPurify needs a DOM. Without one (server render, node tests) DOMPurify returns its input
// unchanged, so these helpers fail closed instead and escape the whole message to text.

import DOMPurify, { type Config, type DOMPurify as Purifier } from 'dompurify';

export type MessageHtmlProfile = 'inbox' | 'widget';

export const MESSAGE_ALLOWED_TAGS = [
  'a', 'b', 'blockquote', 'br', 'button', 'code', 'div', 'em', 'form', 'hr', 'i', 'input', 'label',
  'li', 'ol', 'option', 'p', 'pre', 's', 'select', 'small', 'span', 'strong', 'sub', 'sup',
  'textarea', 'u', 'ul',
];

export const MESSAGE_ALLOWED_ATTR = [
  'class', 'href', 'target', 'rel', 'title', 'type', 'placeholder', 'required', 'pattern',
  'rows', 'cols', 'value', 'selected', 'checked', 'disabled', 'maxlength',
];

/** The widget also needs `name`: lead forms build their payload from field names. */
export const WIDGET_ALLOWED_ATTR = [...MESSAGE_ALLOWED_ATTR, 'name'];

// Bot card / lead form classes, the widget's card styles (ChatUI) and the quick-reply button
// classes (quick-replies.ts). Unknown classes are dropped so a message cannot use utility
// classes such as `fixed inset-0` to lay a fake panel over the page.
const ALLOWED_CLASSES = new Set([
  'card', 'card-title', 'small', 'cta-note',
  'form-card', 'form-card_label', 'form-card_input', 'form-grid', 'submit-btn', 'required',
  'options', 'option', 'primary-choice', 'secondary-choice', 'centre-list', 'package-list',
  'centre-card', 'package-card', 'centre-content', 'centre-select', 'package-select',
  'feature-list', 'price', 'price-option', 'cta-row', 'cta', 'primary', 'secondary', 'notice',
  'flex', 'flex-wrap', 'gap-2', 'mt-3',
  'px-3', 'py-1.5', 'text-xs', 'font-medium', 'text-brand', 'bg-brand-bg', 'hover:bg-brand-bg',
  'border', 'border-brand/30', 'rounded-full', 'transition-colors',
]);

const SAFE_URL = /^(?:https?:|mailto:|tel:)/i;
const WEB_URL = /^https?:\/\//i;

const BASE_CONFIG = {
  ALLOWED_TAGS: MESSAGE_ALLOWED_TAGS,
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  // DOMPurify's default URI check stays on (it also vets plain values such as `type`); the
  // `href` hook below narrows links further to http(s), mailto and tel.
} satisfies Config;

const CONFIGS: Record<MessageHtmlProfile, Config> = {
  inbox: { ...BASE_CONFIG, ALLOWED_ATTR: MESSAGE_ALLOWED_ATTR },
  widget: { ...BASE_CONFIG, ALLOWED_ATTR: WIDGET_ALLOWED_ATTR },
};

const FORM_CONTROLS = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON']);

export function escapeMessageText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** True for link targets a message may carry: absolute http(s), mailto and tel URLs. */
export function isAllowedMessageUrl(url: string): boolean {
  // Browsers ignore leading control characters / spaces and tabs or newlines inside the scheme.
  const compact = url.replace(/[\u0000- \u007f]/g, '');
  return SAFE_URL.test(compact);
}

/** Keeps only the class tokens bot cards and quick replies use. */
export function filterMessageClasses(value: string): string {
  return value
    .split(/\s+/)
    .filter((token) => ALLOWED_CLASSES.has(token))
    .join(' ');
}

function webUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const url = raw.trim();
  if (!WEB_URL.test(url)) return null;
  try {
    return new URL(url).href;
  } catch {
    return null;
  }
}

function jsonString(source: string, key: string): string | null {
  const m = new RegExp(`\\b${key}\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(source);
  if (!m) return null;
  try {
    const value: unknown = JSON.parse(m[1]);
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

/**
 * Reads what a known bot-HTML inline handler meant to do and returns it as data attributes.
 * Anything else yields null and the handler is simply dropped.
 */
export function handlerToDataAttributes(
  tagName: string,
  attrName: string,
  code: string,
): Record<string, string> | null {
  const tag = tagName.toLowerCase();
  const attr = attrName.toLowerCase();

  if (attr === 'onclick' && /['"]widget_quick_reply['"]/.test(code)) {
    const text = jsonString(code, 'text');
    if (!text) return null;
    const label = jsonString(code, 'label');
    return label ? { 'data-quick-reply': text, 'data-quick-reply-label': label } : { 'data-quick-reply': text };
  }

  if (attr === 'onclick' && /['"]widget_form_submit['"]/.test(code)) {
    const url = webUrl(/\burl\s*:\s*'([^']*)'/.exec(code)?.[1] ?? /\burl\s*:\s*"([^"]*)"/.exec(code)?.[1]);
    if (!url) return null;
    const keys = /el\.name\s*\|\|/.test(code) ? 'name' : 'placeholder';
    return { 'data-form-submit-url': url, 'data-form-keys': keys };
  }

  if (attr === 'onsubmit' && tag === 'form') {
    const webhook = webUrl(/\bfetch\(\s*'([^']*)'/.exec(code)?.[1]);
    return webhook ? { 'data-form-webhook': webhook } : null;
  }

  return null;
}

function configure(purifier: Purifier, profile: MessageHtmlProfile): Purifier {
  const pending = new WeakMap<Element, Record<string, string>>();

  purifier.addHook('uponSanitizeAttribute', (node, data) => {
    const name = data.attrName.toLowerCase();
    if (name === 'class') {
      data.attrValue = filterMessageClasses(data.attrValue);
      if (!data.attrValue) data.keepAttr = false;
    } else if (name === 'href' && !isAllowedMessageUrl(data.attrValue)) {
      data.keepAttr = false;
    } else if (profile === 'widget' && name.startsWith('on')) {
      const extra = handlerToDataAttributes(node.nodeName, name, data.attrValue);
      if (extra) pending.set(node, { ...pending.get(node), ...extra });
      data.keepAttr = false;
    }
  });

  purifier.addHook('afterSanitizeAttributes', (node) => {
    if (node.nodeName === 'A' && node.hasAttribute('href')) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer nofollow');
    }
    if (profile === 'inbox' && FORM_CONTROLS.has(node.nodeName)) {
      node.setAttribute('disabled', '');
      if (node.nodeName === 'BUTTON') node.setAttribute('type', 'button');
    }
    const extra = pending.get(node);
    if (extra) {
      for (const [key, value] of Object.entries(extra)) node.setAttribute(key, value);
      pending.delete(node);
    }
  });

  return purifier;
}

/** A window-like object DOMPurify can run on (the browser window, or a jsdom window in tests). */
export type PurifierWindow = NonNullable<Parameters<Purifier>[0]>;

// Private instances, one per window and profile: the hooks must not leak into other users of
// the shared DOMPurify (CardBuilder's preview, for example) or into the other profile.
const purifiers = new WeakMap<object, Partial<Record<MessageHtmlProfile, Purifier>>>();

function purifierFor(profile: MessageHtmlProfile, win: PurifierWindow): Purifier {
  const perWindow = purifiers.get(win) ?? {};
  purifiers.set(win, perWindow);
  if (!perWindow[profile]) {
    const purifier = DOMPurify(win);
    // An unsupported instance has no hook API; sanitize() never calls it.
    perWindow[profile] = purifier.isSupported ? configure(purifier, profile) : purifier;
  }
  return perWindow[profile];
}

const caches: Record<MessageHtmlProfile, Map<string, string>> = { inbox: new Map(), widget: new Map() };
const CACHE_LIMIT = 500;

function sanitize(html: string, profile: MessageHtmlProfile, win?: PurifierWindow): string {
  if (typeof html !== 'string' || html === '') return '';

  const target = win ?? (typeof window === 'undefined' ? undefined : window);
  if (!target) return escapeMessageText(html);
  const instance = purifierFor(profile, target);
  if (!instance.isSupported) return escapeMessageText(html);

  const cache = win ? null : caches[profile];
  const hit = cache?.get(html);
  if (hit !== undefined) return hit;

  const clean = String(instance.sanitize(html, CONFIGS[profile]));

  if (cache) {
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
    cache.set(html, clean);
  }
  return clean;
}

/**
 * Dashboard inbox: `html` reduced to the message allowlist, with form controls disabled.
 * Pass `win` to sanitize outside the browser (a jsdom window in tests); without a usable DOM
 * the message is escaped.
 */
export function sanitizeMessageHtml(html: string, win?: PurifierWindow): string {
  return sanitize(html, 'inbox', win);
}

/**
 * Web chat widget: like sanitizeMessageHtml, but controls stay usable and the known bot
 * handlers become data attributes (see the top of this file) for ChatUI to act on.
 */
export function sanitizeWidgetHtml(html: string, win?: PurifierWindow): string {
  return sanitize(html, 'widget', win);
}
