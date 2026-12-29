import { all } from './measure.mts';
import { runAuthoringRules } from '/home/user/objectstack-issue-46300/packages/lint/src/index.ts';
import { objectViews, targetReader } from '/home/user/objectstack-issue-46300/packages/lint/src/validate-rollup-source-visibility.ts';
const run = (s) => runAuthoringRules('validate', { parsed: s, normalized: s, authored: s, stack: s });
console.log('=== WARN');
for (const [n, s0] of all) { if (n === 'platform') continue; const s = structuredClone(s0); const by = objectViews(s); const to = targetReader(s); let c = 0;
  const arr = Array.isArray(s.objects) ? s.objects : Object.values(s.objects);
  for (const o of arr) for (const [f, d] of [...by.get(o.name).fields]) { if (!['lookup', 'master_detail'].includes(d.type) || d.multiple) continue; const tv = by.get(to(o.name, f)); if (!tv) continue; const nf = [tv.def.nameField, 'name', 'title', 'subject', 'label'].find((x) => x && tv.fields.has(x)); if (!nf) continue;
    const def = { type: 'text', label: 'c', expression: { dialect: 'cel', source: `record.${f}.${nf}` } }; Array.isArray(o.fields) ? o.fields.push({ name: `copy_${f}`, ...def }) : (o.fields[`copy_${f}`] = def); c++; }
  const count = (x) => (run(x) ?? []).filter((f) => f.rule === 'stored-expression-cross-record-input').length;
  console.log(n, 'copies', c, 'cross-record warnings: before', count(s0), 'after', count(s)); }
