// The base AI prompt: answers follow the visitor's language and use the professional FAQ style.
// Indonesian visitors of the English CS flow got English or mixed-language answers, and every answer was capped
// at 3-4 sentences ("In a nutshell, ...").
import { describe, expect, it } from 'vitest';
import { buildSystemPrompt } from '@/lib/ai-rules';

const base = { tenantName: 'CEOSUITE AI Assistant', botName: 'Claire', humanHandoffEnabled: false };

describe('buildSystemPrompt', () => {
  it('answers in the visitor language, with the flow language only as the default (English prompt)', () => {
    const p = buildSystemPrompt({ ...base, language: 'English' });
    expect(p).toContain("in the language of the visitor's latest message");
    expect(p).toContain('Use English only when that language is unclear');
    expect(p).toContain('never mix two languages in one answer');
    expect(p).not.toContain('professionally in English.');
  });

  it('answers in the visitor language (Indonesian prompt)', () => {
    const p = buildSystemPrompt({ ...base, language: 'Bahasa Indonesia' });
    expect(p).toContain('bahasa yang dipakai pengunjung pada pesan terakhirnya');
    expect(p).toContain('jangan mencampur dua bahasa');
  });

  it('asks for a complete FAQ answer instead of a 3-4 sentence summary', () => {
    for (const language of ['English', 'Bahasa Indonesia']) {
      const p = buildSystemPrompt({ ...base, language });
      expect(p).not.toMatch(/3-4 (sentences|kalimat)/);
      expect(p).toContain('In a nutshell');
    }
  });
});
