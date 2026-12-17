import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const lib = require('../../scripts/lib/kb-lib.js');

const root = process.cwd();
const kbDir = path.join(root, 'userjourney', 'knowledge base');
const centresPath = path.join(kbDir, 'KB - List of Centres.json');
const centres: any[] = JSON.parse(fs.readFileSync(centresPath, 'utf8'));

describe('Docker knowledge sync (scripts/docker/sync-knowledge.js)', () => {
  it('TEST-KB-01 Every KB centre becomes a chunk carrying address, phone, email and hours', () => {
    const chunks: string[] = lib.chunksFromCentresJson(fs.readFileSync(centresPath, 'utf8'));
    const cities = new Set(centres.map((c) => c.city));
    // One chunk per centre, then one per city and the overview by city
    expect(chunks.length).toBe(centres.length + cities.size + 1);

    centres.forEach((c, i) => {
      const chunk = chunks[i];
      const ci = c.contact_information;
      expect(chunk).toContain(c.centre_name);
      expect(chunk).toContain(`- **City**: ${c.city}`);
      expect(chunk).toContain(c.brand);
      expect(chunk).toContain(ci.phone);
      expect(chunk).toContain(ci.email);
      expect(chunk).toContain(`${c.operating_hours.opening_time} - ${c.operating_hours.closing_time}`);
      // markdown link artifacts in KB addresses are cleaned
      expect(chunk).not.toMatch(/\]\(https?:/);
      for (const x of c.convenience || []) expect(chunk).toContain(x);
      for (const x of c.amenities || []) expect(chunk).toContain(x);
    });
  });

  // "What time do you open in Jakarta?" retrieved one centre chunk, and the answer gave that centre's hours as an
  // example. A chunk per city states the hours of all its centres.
  it('TEST-KB-01b Every city gets one chunk with the hours of all its centres, plus an overview by city', () => {
    const chunks: string[] = lib.chunksFromCentresJson(fs.readFileSync(centresPath, 'utf8'));
    for (const c of centres) {
      expect(typeof c.city, c.centre_name).toBe('string');
      expect(typeof c.country, c.centre_name).toBe('string');
    }
    const byCity = new Map<string, any[]>();
    for (const c of centres) byCity.set(c.city, [...(byCity.get(c.city) || []), c]);

    byCity.forEach((list, city) => {
      const chunk = chunks.find((t) => new RegExp(`^## Operating hours of CEO SUITE centres in ${city}(,|$)`, 'm').test(t));
      expect(chunk, city).toBeDefined();
      for (const c of list) {
        const oh = c.operating_hours;
        expect(chunk).toContain(`- ${c.centre_name} (${c.brand}): ${oh.opening_time} - ${oh.closing_time} (${oh.timezone})`);
      }
      const hours = new Set(list.map((c) => `${c.operating_hours.opening_time}-${c.operating_hours.closing_time}`));
      if (hours.size === 1) {
        const oh = list[0].operating_hours;
        const s = list.length === 1 ? 's' : '';
        expect(chunk).toContain(`open${s} at ${oh.opening_time} and close${s} at ${oh.closing_time}`);
      }
    });

    const overview = chunks.find((t) => t.includes('## Operating hours of all CEO SUITE centres by city'));
    expect(overview).toBeDefined();
    byCity.forEach((list, city) => expect(overview).toContain(`- ${city}`));

    // Jakarta and Singapore, the cities in the bug report
    const jakarta = chunks.find((t) => t.includes('## Operating hours of CEO SUITE centres in Jakarta'));
    expect(jakarta).toContain('Jakarta has 4 CEO SUITE centres. All of them open at 08:30 and close at 17:30');
    const singapore = chunks.find((t) => t.includes('## Operating hours of CEO SUITE centres in Singapore'));
    expect(singapore).toContain('Singapore has 2 CEO SUITE centres. All of them open at 09:00 and close at 18:00');
  });

  it('TEST-KB-02 Truncated or empty map links from the KB are not indexed', () => {
    const chunks: string[] = lib.chunksFromCentresJson(fs.readFileSync(centresPath, 'utf8'));
    centres.forEach((c, i) => {
      const u: string = c.contact_information.location_url || '';
      const broken = !/^https?:\/\//.test(u) || u.endsWith('...');
      if (broken) expect(chunks[i]).not.toContain('Location map link');
      else expect(chunks[i]).toContain(u);
    });
  });

  it('TEST-KB-03 The stale xlsx centre list is superseded by the JSON, the pricing xlsx is reused', () => {
    expect(lib.SUPERSEDED.has('KB - List of Centres.xlsx')).toBe(true);
    expect(lib.REUSE_FROM_DB.has('KB - Pricing Table.xlsx')).toBe(true);
    expect(lib.getMetaName('KB - List of Centres.json')).toBe('Directory - List of Centres');
    expect(lib.getCategory('KB - List of Centres.json')).toBe('Centres');
  });

  it('TEST-KB-03b RAG isolation columns are written when the proxy migration added them, skipped otherwise', () => {
    // information_schema rows as the sync reads them
    const migrated = [
      { table_name: 'crm_documents', column_name: 'flow_id' },
      { table_name: 'crm_documents', column_name: 'tenant_id' },
      { table_name: 'crm_documents', column_name: 'bot_name' },
      { table_name: 'crm_document_chunks', column_name: 'flow_id' },
      { table_name: 'crm_document_chunks', column_name: 'tenant_id' },
    ];
    const keys = { flowId: 'f1', tenantId: 't1', botName: 'Claire CEOSUITE' };

    const docs = lib.isolationColumns(migrated, 'crm_documents', keys);
    expect(docs).toEqual({ names: ['flow_id', 'tenant_id', 'bot_name'], values: ['f1', 't1', 'Claire CEOSUITE'] });
    const chunks = lib.isolationColumns(migrated, 'crm_document_chunks', keys);
    expect(chunks).toEqual({ names: ['flow_id', 'tenant_id'], values: ['f1', 't1'] });

    // Before the migration: nothing extra, so the insert stays valid
    expect(lib.isolationColumns([], 'crm_document_chunks', keys)).toEqual({ names: [], values: [] });

    // The sync uses it for both tables
    const sync = fs.readFileSync(path.join(root, 'scripts', 'docker', 'sync-knowledge.js'), 'utf8');
    expect(sync).toContain("isolationColumns(isoRows, 'crm_documents'");
    expect(sync).toContain("isolationColumns(isoRows, 'crm_document_chunks'");
  });

  it('TEST-KB-03c No document the sync loads names a centre manager (RAG answers are shown to visitors)', () => {
    const kbDir = path.join(root, 'userjourney', 'knowledge base');
    const centresJson = fs.readFileSync(path.join(kbDir, lib.CENTRES_JSON), 'utf8');
    const names = new Set<string>();
    const walk = (o: any) => {
      if (!o || typeof o !== 'object') return;
      for (const [k, v] of Object.entries(o)) {
        if (k === 'centre_manager' && typeof v === 'string' && v.trim()) names.add(v.trim());
        else walk(v);
      }
    };
    walk(JSON.parse(centresJson));
    expect(names.size).toBeGreaterThan(0); // the KB does hold them; they must stay out of what is indexed

    const loaded: Array<[string, string]> = fs
      .readdirSync(kbDir)
      .filter((f) => /\.(md|txt)$/i.test(f))
      .map((f) => [f, fs.readFileSync(path.join(kbDir, f), 'utf8')]);
    lib.chunksFromCentresJson(centresJson).forEach((c: string, i: number) => loaded.push([`centres chunk ${i}`, c]));

    const leaks = loaded.flatMap(([f, text]) => Array.from(names).filter((n) => text.includes(n)).map((n) => `${f}: ${n}`));
    expect(leaks).toEqual([]);
  });

  describe('Markdown chunking (RAG search quality)', () => {
    const HEADER = /^\[Document: [^\]]*\]\n\n/;
    const body = (chunk: string) => chunk.replace(HEADER, '');
    // Text that is not markdown syntax and not a heading line
    const meaningful = (t: string) => t.split('\n').filter((l) => !/^\s*#{1,6}\s/.test(l)).join('\n').replace(/[\s\-#*|`>_=:]/g, '').length;
    const kbFiles = fs.readdirSync(kbDir).filter((f) => /\.md$/i.test(f));

    it('TEST-KB-06 No chunk is empty, a separator or a heading alone (they outranked real answers)', () => {
      // On 242 89 of 1167 chunks were "[Document: ...]\n\n---" or a bare heading; for "meeting rooms with a
      // projector" they took all 5 RAG slots and the bot answered "I don't have enough information".
      const bad: string[] = [];
      for (const f of kbFiles) {
        const chunks: string[] = lib.chunkMarkdown(fs.readFileSync(path.join(kbDir, f), 'utf8'), 'X', 'Y');
        expect(chunks.length, f).toBeGreaterThan(0);
        chunks.forEach((c, i) => { if (meaningful(body(c)) < 20) bad.push(`${f} #${i}: ${JSON.stringify(body(c).slice(0, 60))}`); });
      }
      expect(bad).toEqual([]);
    });

    it('TEST-KB-07 Chunking keeps every line of text and carries the section heading into continuation chunks', () => {
      const lost: string[] = [];
      for (const f of kbFiles) {
        const md = fs.readFileSync(path.join(kbDir, f), 'utf8').replace(/\r\n/g, '\n');
        const all = lib.chunkMarkdown(md, 'X', 'Y').map(body).join('\n');
        for (const line of md.split('\n').map((l) => l.trim())) {
          if (!line || /^(-{3,}|\*{3,}|_{3,})$/.test(line) || line.length > 1000) continue;
          if (!all.includes(line)) lost.push(`${f}: ${line.slice(0, 60)}`);
        }
      }
      expect(lost).toEqual([]);

      const para = (n: number) => `Paragraph ${n} ` + 'lorem ipsum dolor sit amet '.repeat(20);
      const md = `# Title\n\n## Long section\n\n${[1, 2, 3, 4, 5, 6].map(para).join('\n\n')}\n\n---\n\n## Next\n\nShort text about the next topic here.`;
      const chunks: string[] = lib.chunkMarkdown(md, 'Doc', 'Cat').map(body);
      const long = chunks.filter((c) => c.includes('Paragraph '));
      expect(long.length).toBeGreaterThan(1);
      for (const c of long) expect(c.startsWith('# Title\n## Long section') || c.startsWith('## Long section'), c.slice(0, 40)).toBe(true);
      expect(chunks.some((c) => c.trim() === '# Title')).toBe(false);
      for (const c of chunks) expect(c.length, 'maxChars').toBeLessThanOrEqual(1200);
    });

    it('TEST-KB-08 A chunking change reloads the knowledge base (CHUNKER_VERSION is part of the KB hash)', () => {
      expect(typeof lib.CHUNKER_VERSION).toBe('number');
      const sync = fs.readFileSync(path.join(root, 'scripts', 'docker', 'sync-knowledge.js'), 'utf8');
      expect(sync).toMatch(/kbHasher\.update\(`chunker \$\{lib\.CHUNKER_VERSION\}`\)/);
    });
  });

  it('TEST-KB-04 Dry run plans the flow and all knowledge documents without a database', () => {
    const out = execFileSync('node', ['scripts/docker/sync-knowledge.js', '--dry-run'], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: '' },
    });
    expect(out).toContain('64 intents'); // 38 location intents + FAQ menu, 6 topics, 19 answers
    expect(out).toContain('KB - List of Centres.json -> Directory - List of Centres');
    expect(out).toContain('skipped: KB - List of Centres.xlsx');
    expect(out).toContain('KB - Pricing Table.xlsx');
  });

  it('TEST-KB-05 The runner image ships what the sync needs and runs it before start', () => {
    const docker = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
    const compose = fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8');
    expect(docker).toContain('node userjourney/build_cs_support.js');
    expect(docker).toContain('UserJourney-CS-Support.json');
    expect(docker).toContain('userjourney/knowledge base');
    expect(docker).toContain('/app/scripts/docker');
    expect(docker).toContain('/app/scripts/lib');
    expect(docker).toContain('scripts/docker/sync-knowledge.js');
    expect(compose).toContain('scripts/docker/sync-knowledge.js');
    // a failing sync must not stop the web server
    expect(compose).toMatch(/sync-knowledge\.js \|\| echo/);
    expect(compose).toMatch(/npm run start/);
  });
});
