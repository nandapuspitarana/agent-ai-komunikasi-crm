import { describe, it, expect } from 'vitest';
import {
  sanitizeMessageHtml,
  sanitizeWidgetHtml,
  handlerToDataAttributes,
  escapeMessageText,
  isAllowedMessageUrl,
  filterMessageClasses,
  MESSAGE_ALLOWED_TAGS,
  MESSAGE_ALLOWED_ATTR,
} from '@/lib/sanitize-message-html';

// Inbox messages (bot cards, agent replies, widget visitor text) are rendered with
// dangerouslySetInnerHTML. DOMPurify needs a DOM, which this node environment lacks, so
// these tests cover the allowlist itself and the fail-closed path the helper takes when
// no DOM is available (SSR, tests): everything is escaped to inert text.
describe('sanitizeMessageHtml', () => {
  it('TEST-INBOX-S01 without a DOM, markup is escaped to inert text (fail closed)', () => {
    const out = sanitizeMessageHtml('<img src=x onerror=alert(1)>');
    expect(out).toBe('&lt;img src=x onerror=alert(1)&gt;');
    expect(out).not.toContain('<img');
  });

  it('TEST-INBOX-S02 without a DOM, a javascript: link is escaped, not rendered', () => {
    const out = sanitizeMessageHtml('<a href="javascript:alert(1)">x</a>');
    expect(out).not.toContain('<a');
    expect(out).toContain('&lt;a href=&quot;javascript:alert(1)&quot;&gt;');
  });

  it('TEST-INBOX-S03 empty and nullish input give an empty string', () => {
    expect(sanitizeMessageHtml('')).toBe('');
    expect(sanitizeMessageHtml(undefined as unknown as string)).toBe('');
  });

  it('TEST-INBOX-S04 a window DOMPurify cannot run on is never trusted', () => {
    // DOMPurify returns its input unchanged when unsupported; the helpers must not pass it through.
    expect(sanitizeMessageHtml('<script>alert(1)</script>', {} as never)).toBe('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(sanitizeWidgetHtml('<script>alert(1)</script>', {} as never)).toBe('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('TEST-INBOX-S04b the widget helper fails closed without a DOM too', () => {
    expect(sanitizeWidgetHtml('<img src=x onerror=alert(1)>')).toBe('&lt;img src=x onerror=alert(1)&gt;');
    expect(sanitizeWidgetHtml('')).toBe('');
  });

  it('TEST-INBOX-S05 escapeMessageText escapes every HTML-significant character', () => {
    expect(escapeMessageText(`<a href="x" title='y'>&</a>`)).toBe('&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  });
});

describe('message HTML allowlist', () => {
  it('TEST-INBOX-S06 keeps the tags bot cards, forms and quick replies need', () => {
    for (const tag of ['div', 'span', 'br', 'b', 'i', 'strong', 'em', 'ul', 'ol', 'li', 'a', 'form', 'label', 'input', 'textarea', 'button']) {
      expect(MESSAGE_ALLOWED_TAGS).toContain(tag);
    }
  });

  it('TEST-INBOX-S07 allows no script, embed, image or style vectors', () => {
    for (const tag of ['script', 'style', 'iframe', 'object', 'embed', 'img', 'svg', 'math', 'link', 'meta', 'base']) {
      expect(MESSAGE_ALLOWED_TAGS).not.toContain(tag);
    }
    expect(MESSAGE_ALLOWED_ATTR.some((a) => /^on/i.test(a))).toBe(false);
    for (const attr of ['style', 'src', 'srcset', 'action', 'formaction', 'id', 'name']) {
      expect(MESSAGE_ALLOWED_ATTR).not.toContain(attr);
    }
  });

  it('TEST-INBOX-S08 links: http(s), mailto and tel only', () => {
    expect(isAllowedMessageUrl('https://example.com/a?b=1&c=2')).toBe(true);
    expect(isAllowedMessageUrl('http://example.com')).toBe(true);
    expect(isAllowedMessageUrl('mailto:cs@example.com')).toBe(true);
    expect(isAllowedMessageUrl('tel:+6221123')).toBe(true);
    expect(isAllowedMessageUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedMessageUrl(' JaVaScRiPt:alert(1)')).toBe(false);
    expect(isAllowedMessageUrl('java\tscript:alert(1)')).toBe(false);
    expect(isAllowedMessageUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isAllowedMessageUrl('vbscript:msgbox(1)')).toBe(false);
    expect(isAllowedMessageUrl('/relative')).toBe(false);
  });

  it('TEST-INBOX-S09 class tokens: bot card and quick-reply classes stay, layout-escaping ones go', () => {
    expect(filterMessageClasses('card')).toBe('card');
    expect(filterMessageClasses('form-card')).toBe('form-card');
    expect(filterMessageClasses('form-card_label form-card_input form-grid submit-btn required')).toBe(
      'form-card_label form-card_input form-grid submit-btn required',
    );
    expect(filterMessageClasses('card-title small cta-note')).toBe('card-title small cta-note');
    expect(filterMessageClasses('flex flex-wrap gap-2 mt-3')).toBe('flex flex-wrap gap-2 mt-3');
    // A visitor could otherwise lay a fake full-screen panel over the dashboard.
    expect(filterMessageClasses('fixed inset-0 z-50 card')).toBe('card');
    expect(filterMessageClasses('absolute top-0 left-0 w-screen h-screen')).toBe('');
  });
});

// The widget's bot HTML used inline handlers; the widget profile keeps what they meant as
// data attributes ChatUI acts on, and drops every other handler.
describe('handlerToDataAttributes', () => {
  it('TEST-WIDGET-S01 a legacy quick-reply button keeps its text and label', () => {
    // As the browser hands the decoded attribute value to DOMPurify (see quick-replies.ts toLegacyHtml).
    const code = `window.postMessage({type: 'widget_quick_reply', text: "Centre: Axa \\"Tower\\"", label: "Axa's"}, '*')`;
    expect(handlerToDataAttributes('BUTTON', 'onclick', code)).toEqual({
      'data-quick-reply': 'Centre: Axa "Tower"',
      'data-quick-reply-label': "Axa's",
    });
  });

  it('TEST-WIDGET-S02 a form-card submit button keeps its webhook URL and key strategy', () => {
    const byPlaceholder =
      "const c=this.closest('.form-card');const i=c.querySelectorAll('input');let d={};i.forEach(el=>d[el.placeholder||el.type]=el.value);" +
      "window.postMessage({type:'widget_form_submit',url:'https://n8n.example/webhook/abc?venue=Axa+Tower&city=Jakarta',payload:d}, '*');";
    expect(handlerToDataAttributes('BUTTON', 'onclick', byPlaceholder)).toEqual({
      'data-form-submit-url': 'https://n8n.example/webhook/abc?venue=Axa+Tower&city=Jakarta',
      'data-form-keys': 'placeholder',
    });
    const byName = byPlaceholder.replace('el.placeholder||', 'el.name||el.placeholder||');
    expect(handlerToDataAttributes('BUTTON', 'onclick', byName)?.['data-form-keys']).toBe('name');
  });

  it('TEST-WIDGET-S03 a builder lead form keeps its webhook', () => {
    const code = "event.preventDefault(); var fd=new FormData(this); fetch('https://hook.example/x?a=1',{method:'POST'})";
    expect(handlerToDataAttributes('FORM', 'onsubmit', code)).toEqual({ 'data-form-webhook': 'https://hook.example/x?a=1' });
    expect(handlerToDataAttributes('FORM', 'onsubmit', 'event.preventDefault();')).toBeNull();
  });

  it('TEST-WIDGET-S04 unsafe URLs and unknown handlers give nothing', () => {
    expect(handlerToDataAttributes('BUTTON', 'onclick', "postMessage({type:'widget_form_submit',url:'javascript:alert(1)',payload:d})")).toBeNull();
    expect(handlerToDataAttributes('FORM', 'onsubmit', "fetch('data:text/html,x')")).toBeNull();
    expect(handlerToDataAttributes('IMG', 'onerror', 'alert(1)')).toBeNull();
    expect(handlerToDataAttributes('BUTTON', 'onclick', 'alert(1)')).toBeNull();
    expect(handlerToDataAttributes('BUTTON', 'onmouseover', "postMessage({type: 'widget_quick_reply', text: \"x\"})")).toBeNull();
  });
});
