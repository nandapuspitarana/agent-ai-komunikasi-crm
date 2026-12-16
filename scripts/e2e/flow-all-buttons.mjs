// Sends EVERY button value of a flow JSON (export format) to a widget and checks the bot answers with the
// intent the server's own matching rule picks: exact intent name, else exact training phrase (first in order).
// Works for flows that route by phrase (userjourney/UserJourney-Agent.json) as well as by "Label|Intent name".
// One fresh widget session per button value, so a reply never depends on where an earlier click left the chat.
// Usage: node scripts/e2e/flow-all-buttons.mjs <baseUrl> <tenantId> <flow.json>
//   The tenant's active flow must be that flow (and tenant.aiEnabled false, so no AI rewrites the reply).
import fs from 'fs';

const [base, tenantId, flowPath] = process.argv.slice(2);
if (!base || !tenantId || !flowPath) {
  console.error('usage: node scripts/e2e/flow-all-buttons.mjs <baseUrl> <tenantId> <flow.json>');
  process.exit(2);
}
const intents = JSON.parse(fs.readFileSync(flowPath, 'utf8')).data.intents;
const n = (s) => String(s).toLowerCase().trim();
const values = (i) => (i.options ? i.options.split(/,\s*/).map((o) => { const [l, t] = o.split('|'); return (t || l).trim(); }) : []);
const expected = (v) => intents.find((i) => n(i.name) === n(v) || (i.trainingPhrases || []).some((p) => n(p) === n(v)));
const dec = (s) => s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const text = (h) => dec((h || '').replace(/<div class="flex flex-wrap[\s\S]*$/, '').replace(/<br\s*\/?>/g, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

const all = [...new Set(intents.flatMap(values))];
const failures = [];
let i = 0;
async function worker() {
  while (i < all.length) {
    const v = all[i++];
    const want = expected(v);
    if (!want) { failures.push(`${v}: no intent matches this button value`); continue; }
    const res = await fetch(`${base}/api/widget/message`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tenantId, message: v }),
    });
    const j = await res.json().catch(() => ({}));
    const got = text(j.reply || '');
    const head = text(want.response).slice(0, 40);
    if (res.status !== 200) failures.push(`${v}: HTTP ${res.status} ${j.error || ''}`);
    else if (!got.includes(head)) failures.push(`${v}: expected "${want.name}" ("${head}…"), got "${got.slice(0, 80)}…"`);
  }
}
const t0 = Date.now();
await Promise.all(Array.from({ length: 6 }, worker));
console.log(`button values: ${all.length}, intents: ${intents.length}, time: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
if (failures.length) {
  console.log(`FAILURES (${failures.length}):`);
  for (const f of failures.slice(0, 40)) console.log('  ' + f);
  process.exit(1);
}
console.log('ALL BUTTONS ANSWER WITH THEIR INTENT');
