import { all } from './measure.mts';
import { detectStoredCopies } from '/home/user/objectstack-issue-46300/packages/lint/src/validate-stored-copy-visibility.ts';
import { grantFor } from '/home/user/objectstack-issue-46300/packages/lint/src/validate-rollup-source-visibility.ts';
console.log('\n=== WHAT-IF: one stored copy of the linked record\'s title per reference field to an object of the same app ===');
const arm = (b) => b.startsWith('row-level policy') ? 'policy' : b.startsWith('the default row scope') ? 'default' : 'sharing';
for (const [n, s0] of all) {
  const s = structuredClone(s0); const base = detectStoredCopies(s); const meta = new Map(); 
  const arr = Array.isArray(s.objects) ? s.objects : Object.values(s.objects);
  for (const o of arr) { const v = base.byName.get(o.name); if (!v) continue;
    for (const [f, d] of [...v.fields]) { if (!['lookup', 'master_detail'].includes(d.type) || d.multiple) continue; const t = base.targetOf(o.name, f); const tv = t && base.byName.get(t); if (!tv) continue;
      const nf = [tv.def.nameField, 'name', 'title', 'subject', 'label'].find((x) => x && tv.fields.has(x)); if (!nf) continue;
      const c = `copy_${f}`; const def = { type: 'text', expression: { dialect: 'cel', source: `record.${f}.${nf}` } };
      Array.isArray(o.fields) ? o.fields.push({ name: c, ...def }) : (o.fields[c] = def);
      const m = v.def.sharingModel === 'controlled_by_parent' && d.type === 'master_detail';
      meta.set(`${o.name}.${c}`, { master: m, target: t, model: tv.def.sharingModel }); } }
  if (meta.size === 0) { console.log(n, 'no reference inside the app'); continue; }
  const r = detectStoredCopies(s); const hits = r.hits.filter((h) => meta.has(h.field));
  const judged = r.judged - base.judged; const tally = {}; const copies = new Map(); const left = [];
  for (const h of hits) { const m = meta.get(h.field); const set = s.permissions.find((p) => p.name === h.set); const tv = r.byName.get(m.target);
    const a = arm(h.by); const org = grantFor(set, m.target, tv.isPrivate)?.readScope === 'org';
    const k = m.master ? `${a}: own master` : a === 'sharing' && org ? 'sharing: readScope org' : a; tally[k] = (tally[k] ?? 0) + 1; if (k === a) { copies.set(h.field, (copies.get(h.field) ?? 0) + 1); if (a !== 'sharing') left.push(h); } }
  console.log(`${n}: copies added ${meta.size} · pairs judged ${judged} · hits ${hits.length} ${JSON.stringify(tally)} · copies with a true note ${copies.size}/${meta.size}`);
  for (const h of left.slice(0, 40)) console.log('   non-sharing:', h.set, h.field, '<-', h.linked, '|', h.by);
  if (n !== 'platform') console.log('   per copy (sets noted):', [...copies].map(([k, v]) => `${k}=${v}`).join(' '));
}
