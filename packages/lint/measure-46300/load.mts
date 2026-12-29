// Loads app stacks and platform objects as data, by bundling with non-spec @objectstack packages stubbed.
import { build } from 'esbuild';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const WT = '/home/user/objectstack-issue-46300';
const REAL = /^@objectstack\/(spec|formula|platform-objects|metadata-core)(\/|$)/;
const pkgDirs = { spec: 'packages/spec', formula: 'packages/formula', 'platform-objects': 'packages/platform-objects', 'metadata-core': 'packages/metadata-core' };
function resolvePkg(spec) {
  const m = /^@objectstack\/([^/]+)(\/.*)?$/.exec(spec); const dir = path.join(WT, pkgDirs[m[1]]);
  const pj = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const e = pj.exports['.' + (m[2] ?? '')]; const imp = e.import ?? e; return path.join(dir, typeof imp === 'string' ? imp : imp.default);
}
export async function load(entry, tag, specRoot) {
  const out = `/tmp/issue-46300/out/${tag}.mjs`;
  const stubbed = new Set(); const names = new Map();
  await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', logLevel: 'error', keepNames: true,
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    define: { 'import.meta.url': JSON.stringify(pathToFileURL(entry).href) },
    plugins: [{ name: 'r', setup(b) {
      b.onResolve({ filter: /.*/ }, (a) => {
        if (a.kind === 'entry-point' || a.path.startsWith('.') || a.path.startsWith('/')) return;
        if (a.path.startsWith('node:') || ['fs','path','url','module','crypto','os','child_process'].includes(a.path)) return { path: a.path, external: true };
        if (specRoot && a.path.startsWith('@objectstack/spec')) { const pj = JSON.parse(fs.readFileSync(specRoot + '/package.json', 'utf8')); const e = pj.exports['.' + a.path.slice('@objectstack/spec'.length)]; const imp = e.import ?? e; return { path: path.join(specRoot, typeof imp === 'string' ? imp : imp.default), external: true }; }
        if (REAL.test(a.path)) return { path: resolvePkg(a.path), external: true };
        const src = fs.readFileSync(a.importer, 'utf8'); const set = names.get(a.path) ?? names.set(a.path, new Set()).get(a.path);
        for (const m of src.matchAll(/(?:import|export)\s+(?:type\s+)?(?:\w+\s*,\s*)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) if (m[2] === a.path) for (const n of m[1].split(',')) { const x = n.replace(/\/\/.*$/gm,'').replace(/^\s*type\s+/, '').trim().split(/\s+as\s+/)[0].trim(); if (/^\w+$/.test(x)) set.add(x); }
        stubbed.add(a.path); return { path: a.path, namespace: 'stub' };
      });
      b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ loader: 'js', contents:
        `const mk=(n)=>new Proxy(function(){}, { get:(t,k)=>k===Symbol.toPrimitive?()=>n:k==='then'?undefined:k==='prototype'?t.prototype:mk(n+'.'+String(k)), apply:()=>mk(n+'()'), construct:()=>({name:n}) }); export default mk(${JSON.stringify(a.path)}); ${[...names.get(a.path)].filter(n=>n!=='default').map(n=>`export const ${n}=mk('${n}');`).join('')}` }));
    } }] });
  const mod = await import(pathToFileURL(out).href);
  return { mod, stubbed: [...stubbed] };
}
/** One flat stack from a possibly multi-package one. */
export function flatten(stack) {
  if (!Array.isArray(stack.packages)) return stack;
  const flat = { ...stack, packages: undefined };
  for (const k of ['objects', 'permissions', 'objectExtensions', 'positions', 'sharingRules']) {
    const all = [...(stack[k] ?? [])];
    for (const p of stack.packages) all.push(...(p.manifest?.[k] ?? []));
    flat[k] = all;
  }
  return flat;
}
