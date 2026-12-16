import { describe, it, expect } from 'vitest';
import { filledCsatStars } from '@/lib/dashboard-display';
import { buildHtmlEmbedSnippet, buildWordPressPluginSnippet } from '@/lib/integration-snippets';

describe('filledCsatStars', () => {
  it('rounds the average to whole stars', () => {
    expect(filledCsatStars('4.3')).toBe(4);
    expect(filledCsatStars('3.5')).toBe(4);
    expect(filledCsatStars(2.4)).toBe(2);
    expect(filledCsatStars('5.0')).toBe(5);
  });
  it('no reviews / bad input shows no filled stars, and never more than 5', () => {
    expect(filledCsatStars('0.0')).toBe(0);
    expect(filledCsatStars('')).toBe(0);
    expect(filledCsatStars(undefined)).toBe(0);
    expect(filledCsatStars('abc')).toBe(0);
    expect(filledCsatStars(9)).toBe(5);
    expect(filledCsatStars(-1)).toBe(0);
  });
});

describe('integration snippets', () => {
  const T = 'c0000000-0000-4000-8000-0000000000c1';
  const BASE = 'https://crm.example.test';

  it('HTML snippet carries the tenant id and the server URL', () => {
    const html = buildHtmlEmbedSnippet(T, BASE);
    expect(html).toContain(`tenantId: "${T}"`);
    expect(html).toContain(`apiUrl: "${BASE}"`);
    expect(html).toContain(`<script src="${BASE}/widget.js" async></script>`);
  });

  it('WordPress plugin embeds the tenant id itself, not an option nothing sets', () => {
    const php = buildWordPressPluginSnippet(T, BASE);
    expect(php).toContain('Plugin Name: CeosuiteBOT Agent Widget');
    expect(php).toContain(`tenantId: "${T}"`);
    expect(php).toContain(`<script src="${BASE}/widget.js" async></script>`);
    expect(php).not.toContain('get_option');
    // no literal "\n" echoed into the page from single-quoted PHP strings
    expect(php).not.toContain('\\n');
    expect(php).toContain("add_action('wp_footer'");
  });

  it('escapes quotes so a value cannot break out of the JS string', () => {
    const html = buildHtmlEmbedSnippet('a"b', 'https://x.test/</script>');
    expect(html).toContain('tenantId: "a\\"b"');
    expect(html).not.toContain('x.test/</script>"');
  });
});
