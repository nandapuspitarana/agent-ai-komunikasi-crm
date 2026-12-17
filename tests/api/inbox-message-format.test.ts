import { describe, it, expect } from 'vitest';
import {
  decorateInboxHtml,
  hasQuickReplies,
  isFormMessage,
  matchSubmissionValues,
  parseFormSubmission,
  threadContext,
  tokenizeText,
} from '@/lib/inbox-message-format';

const FORM = "Please provide your details.<div class='form-card'><input type='text' placeholder='Name' class='form-card_input'/></div>";
const QUICK = `Pick one<div class="flex"><button onclick="window.postMessage({type: 'widget_quick_reply', text: &quot;A&quot;}, '*')">A</button></div>`;
const SUBMITTED = '📝 [Form Submitted]\n- Name: Budi Santoso\n- Email: budi@contoh.test\n- date: 2026-12-20';

describe('parseFormSubmission', () => {
  it('reads a widget form submission as a field list', () => {
    expect(parseFormSubmission(SUBMITTED)).toEqual({
      kind: 'form',
      title: 'Form Submitted',
      entries: [
        { key: 'Name', value: 'Budi Santoso' },
        { key: 'Email', value: 'budi@contoh.test' },
        { key: 'date', value: '2026-12-20' },
      ],
    });
  });

  it('reads a contact report, keeping a multi-line description and colons inside values', () => {
    const text = '📝 [Laporan Masalah ke Perusahaan]\n• Kategori: Billing\n• Deskripsi: Jam 10:30 error\nbaris kedua';
    expect(parseFormSubmission(text)).toEqual({
      kind: 'report',
      title: 'Laporan Masalah ke Perusahaan',
      entries: [
        { key: 'Kategori', value: 'Billing' },
        { key: 'Deskripsi', value: 'Jam 10:30 error\nbaris kedua' },
      ],
    });
  });

  it('keeps an empty value and ignores other messages', () => {
    expect(parseFormSubmission('📝 [Form Submitted]\n- Phone: ')?.entries).toEqual([{ key: 'Phone', value: '' }]);
    expect(parseFormSubmission('Halo, saya mau tanya')).toBeNull();
    expect(parseFormSubmission('📝 [Form Submitted]')).toBeNull();
    expect(parseFormSubmission('x\n📝 [Form Submitted]\n- a: b')).toBeNull();
    expect(parseFormSubmission(undefined)).toBeNull();
  });
});

describe('message kinds', () => {
  it('recognises forms and quick replies', () => {
    expect(isFormMessage(FORM)).toBe(true);
    expect(isFormMessage(`<form class="form-card" onsubmit="x">`)).toBe(true);
    expect(isFormMessage(`<label class='form-card_label'>`)).toBe(false);
    expect(hasQuickReplies(QUICK)).toBe(true);
    expect(hasQuickReplies('plain')).toBe(false);
  });
});

describe('threadContext', () => {
  it('pairs a form with the next submission and quick replies with the next visitor message', () => {
    const ctx = threadContext([
      { id: '1', sender: 'bot', text: QUICK },
      { id: '2', sender: 'system', text: 'Agent joined' },
      { id: '3', sender: 'user', text: 'A' },
      { id: '4', sender: 'bot', text: FORM },
      { id: '5', sender: 'user', text: 'tunggu sebentar' },
      { id: '6', sender: 'user', text: SUBMITTED },
    ]);
    expect(ctx.get('1')).toEqual({ chosenReply: 'A' });
    expect(ctx.get('4')?.submission?.entries[0]).toEqual({ key: 'Name', value: 'Budi Santoso' });
    expect(ctx.has('3')).toBe(false);
  });

  it('leaves a form unsubmitted when the next form comes first, and ignores reports', () => {
    const ctx = threadContext([
      { id: 'f1', sender: 'bot', text: FORM },
      { id: 'r', sender: 'user', text: '📝 [Inquiry / Issue Report to Company]\n• Category: Billing' },
      { id: 'f2', sender: 'bot', text: FORM },
      { id: 's', sender: 'user', text: SUBMITTED },
    ]);
    expect(ctx.get('f1')).toEqual({ submission: null });
    expect(ctx.get('f2')?.submission?.kind).toBe('form');
  });

  it('does not pick a reply when the bot speaks next', () => {
    const ctx = threadContext([
      { id: 'q', sender: 'bot', text: QUICK },
      { id: 'b', sender: 'bot', text: 'still there?' },
      { id: 'u', sender: 'user', text: 'A' },
    ]);
    expect(ctx.has('q')).toBe(false);
  });
});

describe('matchSubmissionValues', () => {
  it('matches by key first (name, placeholder or type), then fills the rest in order', () => {
    const values = matchSubmissionValues(
      [{ keys: ['', 'Name', 'text'] }, { keys: ['', 'Email', 'email'] }, { keys: ['', '', 'date'] }, { keys: ['notes', '', 'textarea'] }],
      [
        { key: 'date', value: '2026-12-20' },
        { key: 'email', value: 'b@c.test' },
        { key: 'Full name', value: 'Budi' },
        { key: 'other', value: 'x' },
      ],
    );
    expect(values).toEqual(['Budi', 'b@c.test', '2026-12-20', 'x']);
  });

  it('returns null for controls without a value', () => {
    expect(matchSubmissionValues([{ keys: ['a'] }, { keys: ['b'] }], [{ key: 'a', value: '1' }])).toEqual(['1', null]);
  });
});

describe('tokenizeText', () => {
  it('finds links (without trailing punctuation) and bold runs', () => {
    expect(tokenizeText('See https://ceosuite.com/a/, then **Private Office** now.')).toEqual([
      { type: 'text', value: 'See ' },
      { type: 'link', value: 'https://ceosuite.com/a/' },
      { type: 'text', value: ', then ' },
      { type: 'bold', value: 'Private Office' },
      { type: 'text', value: ' now.' },
    ]);
  });

  it('leaves text without links or bold as one part', () => {
    expect(tokenizeText('javascript:alert(1) ** not bold')).toEqual([{ type: 'text', value: 'javascript:alert(1) ** not bold' }]);
  });
});

describe('decorateInboxHtml', () => {
  it('returns the HTML unchanged without a DOM', () => {
    expect(decorateInboxHtml('<b>x</b>', { chosenReply: 'A' }, { submitted: 's', notSubmitted: 'n' })).toBe('<b>x</b>');
  });
});
