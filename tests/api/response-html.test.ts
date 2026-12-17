import { describe, expect, it } from 'vitest';
import {
  buildCardHtml,
  buildFormHtml,
  cardHasManualEdits,
  formHasManualEdits,
  normalizeWebhookUrl,
  parseCardHtml,
  parseFormHtml,
} from '@/components/agent/response-builders/responseHtml';

// The widget (ChatUI) and the Flutter SDK (card_payload.dart, form_payload.dart)
// both read this exact markup, so the builders must keep emitting it.

describe('buildCardHtml', () => {
  it('emits the card markup the widget and SDK parse', () => {
    expect(
      buildCardHtml({ title: 'Axiata Tower', desc: 'Line 1\nLine 2', url: 'https://x.test/a', cta: 'Ask us' }),
    ).toBe(
      "<div class='card'><div class='card-title'>Axiata Tower</div><div class='small'>Line 1<br/>Line 2" +
        '<br/><br/>Explore this space in detail here: https://x.test/a</div></div>' +
        "<div class='cta-note'>Ask us</div>",
    );
  });

  it('escapes HTML in user text so "<" and "&" show as typed', () => {
    const html = buildCardHtml({ title: 'Rooms <5 pax & more', desc: '<img src=x onerror=alert(1)>', url: '', cta: '' });
    expect(html).toContain('Rooms &lt;5 pax &amp; more');
    expect(html).not.toContain('<img');
  });
});

describe('parseCardHtml', () => {
  it('reads back every field of a generated card', () => {
    const fields = { title: 'A & B', desc: 'One\nTwo', url: 'https://x.test/a?b=1', cta: 'Next step' };
    expect(parseCardHtml(buildCardHtml(fields))).toEqual(fields);
  });

  it('reads a card without link or CTA', () => {
    const fields = { title: 'T', desc: 'D', url: '', cta: '' };
    expect(parseCardHtml(buildCardHtml(fields))).toEqual(fields);
  });

  it('returns null for text that is not a card', () => {
    expect(parseCardHtml('Hello there')).toBeNull();
    expect(parseCardHtml('')).toBeNull();
  });
});

describe('cardHasManualEdits', () => {
  it('is false for an empty answer or an untouched generated card', () => {
    expect(cardHasManualEdits('')).toBe(false);
    expect(cardHasManualEdits(buildCardHtml({ title: 'T', desc: 'D', url: '', cta: '' }))).toBe(false);
  });

  it('is true when the HTML was edited by hand', () => {
    const html = buildCardHtml({ title: 'T', desc: 'D', url: '', cta: '' });
    expect(cardHasManualEdits(html.replace("class='small'>", "class='small'><b>Hot</b> "))).toBe(true);
    expect(cardHasManualEdits('plain text answer')).toBe(true);
  });
});

describe('normalizeWebhookUrl', () => {
  it('accepts http(s) URLs', () => {
    expect(normalizeWebhookUrl('https://n8n.test/webhook/abc?x=1&y=2')).toBe('https://n8n.test/webhook/abc?x=1&y=2');
  });

  it('percent-encodes quotes and backslashes so the URL cannot break out of the script', () => {
    const url = normalizeWebhookUrl("https://n8n.test/a');alert(1);('");
    expect(url).not.toBeNull();
    expect(url).not.toMatch(/['"\\]/);
  });

  it('rejects anything that is not an http(s) URL', () => {
    expect(normalizeWebhookUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeWebhookUrl('n8n.test/webhook')).toBeNull();
  });
});

describe('buildFormHtml', () => {
  const fields = [
    { label: 'Full Name', placeholder: 'Your Name', type: 'text', required: true },
    { label: 'Phone', placeholder: '', type: 'tel', required: false },
    { label: 'Notes', placeholder: 'Anything else?', type: 'textarea', required: false },
  ];

  it('keeps the markup the SDK parses (labels, controls, submit, fetch URL)', () => {
    const html = buildFormHtml({ intro: 'Please fill in:', fields, webhookUrl: 'https://n8n.test/hook' });
    expect(html.startsWith("Please fill in:<form class='form-card' onsubmit=\"")).toBe(true);
    expect(html).toContain("<label class='form-card_label'>Full Name <span class=\"required\">*</span></label>");
    expect(html).toContain("<input type='text' name='full_name' placeholder='Your Name' class='form-card_input' required/>");
    expect(html).toContain("placeholder='Enter Phone'");
    expect(html).toContain("<textarea name='notes' placeholder='Anything else?' class='form-card_input' ></textarea>");
    expect(html).toContain("fetch('https://n8n.test/hook'");
    expect(html.endsWith("<button type='submit' class='submit-btn'>Submit</button></form>")).toBe(true);
  });

  it('escapes labels, placeholders and the intro', () => {
    const html = buildFormHtml({
      intro: '<b>Hi</b>',
      fields: [{ label: "Name' onfocus='x", placeholder: "a'b", type: 'text', required: false }],
      webhookUrl: '',
    });
    expect(html).toContain('&lt;b&gt;Hi&lt;/b&gt;');
    expect(html).not.toContain("onfocus='x");
    expect(html).toContain('placeholder=\'a&#39;b\'');
  });

  it('skips rows without a label and has no fetch without a webhook', () => {
    const html = buildFormHtml({ intro: '', fields: [...fields, { label: '  ', placeholder: '', type: 'text', required: false }], webhookUrl: '' });
    expect(html.match(/<label/g)).toHaveLength(3);
    expect(html).not.toContain('fetch(');
    expect(html.startsWith('Silakan lengkapi form berikut:<form')).toBe(true);
  });
});

describe('parseFormHtml', () => {
  it('reads back intro, fields and webhook of a generated form', () => {
    const state = {
      intro: 'Tell us about you',
      fields: [
        { label: 'Full Name', placeholder: 'Your Name', type: 'text', required: true },
        { label: 'Email', placeholder: '', type: 'email', required: true },
        { label: 'Phone', placeholder: '', type: 'tel', required: false },
        { label: 'Notes', placeholder: 'Anything & more', type: 'textarea', required: false },
      ],
      webhookUrl: 'https://n8n.test/hook?a=1',
    };
    expect(parseFormHtml(buildFormHtml(state))).toEqual(state);
  });

  it('returns null for text that is not a form', () => {
    expect(parseFormHtml('Hello')).toBeNull();
  });
});

describe('formHasManualEdits', () => {
  it('is false for an untouched generated form and true after a hand edit', () => {
    const html = buildFormHtml({
      intro: 'Hi',
      fields: [{ label: 'Name', placeholder: '', type: 'text', required: true }],
      webhookUrl: '',
    });
    expect(formHasManualEdits('')).toBe(false);
    expect(formHasManualEdits(html)).toBe(false);
    expect(formHasManualEdits(html.replace('Submit</button>', 'Send now</button>'))).toBe(true);
  });
});
