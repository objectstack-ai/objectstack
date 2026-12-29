import { load, flatten } from './load.mts';
import { platform } from './platform.mts';
import { detectStoredCopies } from '/home/user/objectstack-issue-46300/packages/lint/src/validate-stored-copy-visibility.ts';
import { validateRollupSourceVisibility } from '/home/user/objectstack-issue-46300/packages/lint/src/validate-rollup-source-visibility.ts';
export const EX = '/home/user/objectstack-issue-46300/examples/';
const p = await platform();
console.log('platform: files', p.files, 'objects', p.objects.length, 'sets', p.permissions.length, 'failed', JSON.stringify(p.failed));
const stacks = [['platform', { objects: p.objects, permissions: p.permissions }]];
for (const a of ['app-crm', 'app-multi-package', 'app-showcase', 'app-starter', 'app-todo']) stacks.push([a, flatten((await load(`${EX}${a}/objectstack.config.ts`, a)).mod.default)]);
stacks.push(['hotcrm', flatten((await load('/home/user/hotcrm/objectstack.config.ts', 'hotcrm', '/tmp/issue-46300/hotspec/node_modules/@objectstack/spec')).mod.default)]);
const plain = (s) => JSON.parse(JSON.stringify({ objects: s.objects, permissions: s.permissions, objectExtensions: s.objectExtensions }));
export const all = stacks.map(([n, s]) => [n, plain(s)]);
const plat = plain(stacks[0][1]);
const report = (name, s) => {
  const r = detectStoredCopies(s); let formulas = 0, stored = 0, fHop = 0, sHop = 0; const st = [];
  for (const [o, fs] of r.computed) for (const [f, reads] of fs) { const t = r.byName.get(o).fields.get(f).type; const hop = reads.hops.some((h) => h.leaves.some((l) => l !== 'id') && r.targetOf(o, h.ref));
    if (t === 'formula') { formulas++; if (hop) fHop++; } else { stored++; if (hop) sHop++; st.push(`${o}.${f}(${t})`); } }
  let exprs = 0; for (const o of r.byName.values()) for (const d of o.fields.values()) if (d.expression) exprs++;
  console.log(`${name}: objects ${r.byName.size} sets ${(s.permissions ?? []).length} · expressions ${exprs} (read ${formulas + stored}) = formula ${formulas} (hop ${fHop}) + stored ${stored} (hop ${sHop}) · pairs judged ${r.judged} · hits ${r.hits.length}`, st.join(' '));
  for (const h of r.hits) console.log('   HIT', JSON.stringify(h));
};
for (const [n, s] of all) { report(n, s);
  if (n !== 'platform') report(`${n} + platform`, { objects: [...(s.objects ?? []), ...plat.objects], permissions: [...(s.permissions ?? []), ...plat.permissions], objectExtensions: s.objectExtensions }); }
