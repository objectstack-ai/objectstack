// ⛔ MEASUREMENT HARNESS — never merged, never shipped (objectstack#40029,
// ruling 7754151888 「先量再做」). The shipped config is `vite.config.ts`, which
// this file imports unchanged.
//
// A COUNTERFACTUAL console build: "if every eager reach into spec subpath X
// were cut, how many gzip bytes would leave the first load?" Behaviour does not
// matter here, only the static graph. Driven by
// `ui/scripts/counterfactual-eager-closure.mjs`; run by hand as
//
//   OS_TEST_COUNTERFACTUAL_CUTS=spec:data,client \
//   OS_TEST_COUNTERFACTUAL_EAGER=/tmp/eager-modules.json \
//     CI=1 pnpm exec vite build --config vite.counterfactual.config.ts
//
// ## What a cut does
//
// For an importer that is in the BASELINE first-load graph (statically
// reachable from the entry, read from `OS_TEST_COUNTERFACTUAL_EAGER`, which a
// no-cut run of this config writes), a STATIC import of a cut target is
// redirected to a stub module. `import()` sites are never touched, and neither
// is a static import made by a module that only lazy code reaches: those cannot
// put bytes on the first load. The stub exports every runtime name the real
// module exports; a name `@objectstack/spec/browser-safe` serves as the SAME
// object (identity-checked in node) is re-exported from browser-safe, so the
// cut only removes what a real switch to browser-safe could not keep; every
// other name is one opaque value (`globalThis.__OS_CF_STUB__`), so no constant
// folding can delete code a real refactor would keep.
//
// Cut keys (comma-separated in `OS_TEST_COUNTERFACTUAL_CUTS`):
//   spec:<sub>  `@objectstack/spec/<sub>` (`spec:root` = bare `@objectstack/spec`)
//               from every eager importer outside `packages/client`,
//               `packages/formula` and `@object-ui/types`' `src/zod`
//   client      every `@objectstack/spec*` import made by `packages/client`
//   formula     every `@objectstack/spec*` import made by `packages/formula`
//   types-zod   every static import that resolves into `ui/packages/types/src/zod/`
//               from an eager importer outside that directory
//   zod         `zod` / `zod/*` from every eager importer (spec's own dist included)
//
// ## What it writes
//
// `dist/counterfactual-graph.json`: the static-reachability set (the input the
// cut runs read), the eager readers of each cut target, whether zod is in an
// eager chunk, and every build guard that tripped. The guards of the shipped
// config (`assert-eager-preload`, `declared-lazy-views`,
// `ineffective-dynamic-import-ledger`, …) are kept but cannot fail a
// counterfactual build: a cut legitimately turns an ineffective `import()`
// effective or makes a pinned-eager view lazy. Each trip is recorded, not
// hidden. `emit-eager-closure-report` and `emit-chunk-membership-report` keep
// their own refusals: they are the measurement.
import type { Plugin, Rollup, UserConfig } from 'vite';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import baseConfig from './vite.config.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');
const UI_ROOT = path.resolve(import.meta.dirname, '../..');
const toPosix = (p: string): string => p.split(path.sep).join('/');
const CLIENT_DIR = toPosix(path.join(REPO_ROOT, 'packages/client')) + '/';
const FORMULA_DIR = toPosix(path.join(REPO_ROOT, 'packages/formula')) + '/';
const SPEC_DIR = toPosix(path.join(REPO_ROOT, 'packages/spec')) + '/';
const TYPES_ZOD_DIR = toPosix(path.join(UI_ROOT, 'packages/types/src/zod')) + '/';

const SPEC_SPECIFIER = /^@objectstack\/spec(?:\/([a-z-]+))?$/;
const ZOD_SPECIFIER = /^zod(?:\/.*)?$/;
const ZOD_MODULE = /[\\/]node_modules[\\/](?:\.pnpm[\\/]zod@[^\\/]+[\\/]node_modules[\\/])?zod[\\/]/;
const STUB_PREFIX = '\0os-cf-stub:';
const MEASUREMENT_PLUGINS = new Set(['emit-eager-closure-report', 'emit-chunk-membership-report']);
const GUARDED_HOOKS = ['buildEnd', 'renderChunk', 'generateBundle', 'writeBundle', 'closeBundle'] as const;

type ImporterClass = 'client' | 'formula' | 'types-zod' | 'spec' | 'reader';

function importerClass(id: string): ImporterClass {
  const p = toPosix(id);
  if (p.startsWith(CLIENT_DIR)) return 'client';
  if (p.startsWith(FORMULA_DIR)) return 'formula';
  if (p.startsWith(TYPES_ZOD_DIR)) return 'types-zod';
  if (p.startsWith(SPEC_DIR)) return 'spec';
  return 'reader';
}

/** Strip a query so `foo.tsx?raw` and `foo.tsx` compare as one importer. */
const cleanId = (id: string): string => id.split('?')[0];

const cuts = new Set(
  (process.env.OS_TEST_COUNTERFACTUAL_CUTS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);
const eagerPath = process.env.OS_TEST_COUNTERFACTUAL_EAGER;
if (cuts.size > 0 && !eagerPath) {
  throw new Error('[counterfactual] cuts were asked for without OS_TEST_COUNTERFACTUAL_EAGER (the baseline graph)');
}
const baselineEager: ReadonlySet<string> = eagerPath
  ? new Set((JSON.parse(fs.readFileSync(eagerPath, 'utf8')) as { staticReachable: string[] }).staticReachable)
  : new Set();

/** Which cut key (if any) redirects `source`, imported by `importer`, resolving to `resolved`. */
function cutKeyFor(source: string, importer: string, resolved: string | null): string | null {
  const cls = importerClass(importer);
  const spec = SPEC_SPECIFIER.exec(source);
  if (spec) {
    if (cls === 'client') return cuts.has('client') ? 'client' : null;
    if (cls === 'formula') return cuts.has('formula') ? 'formula' : null;
    if (cls === 'types-zod') return cuts.has('types-zod') ? 'types-zod' : null;
    if (cls === 'spec') return null;
    const key = `spec:${spec[1] ?? 'root'}`;
    return cuts.has(key) ? key : null;
  }
  if (ZOD_SPECIFIER.test(source)) return cuts.has('zod') ? 'zod' : null;
  if (
    resolved &&
    toPosix(resolved).startsWith(TYPES_ZOD_DIR) &&
    cls !== 'types-zod' &&
    cuts.has('types-zod')
  ) {
    return 'types-zod';
  }
  return null;
}

/** The observation key of a static import, whether or not it is cut. */
function targetKeyFor(source: string, importer: string, resolved: string | null): string | null {
  const spec = SPEC_SPECIFIER.exec(source);
  const cls = importerClass(importer);
  if (spec) return cls === 'spec' ? null : `spec:${spec[1] ?? 'root'}`;
  if (ZOD_SPECIFIER.test(source)) return 'zod';
  if (resolved && toPosix(resolved).startsWith(TYPES_ZOD_DIR) && cls !== 'types-zod') return 'types-zod';
  return null;
}

let browserSafeFile: string | null = null;
const browserSafeCache = new Map<string, Promise<Record<string, unknown>>>();
const importInNode = (file: string): Promise<Record<string, unknown>> => {
  let hit = browserSafeCache.get(file);
  if (!hit) {
    hit = import(pathToFileURL(file).href) as Promise<Record<string, unknown>>;
    browserSafeCache.set(file, hit);
  }
  return hit;
};

/** Runtime export names of a TypeScript source module (the `types-zod` stub). */
async function tsExportNames(file: string, seen = new Set<string>()): Promise<string[]> {
  if (seen.has(file)) return [];
  seen.add(file);
  const ts = (await import('typescript')).default;
  const src = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const names = new Set<string>();
  const resolveRel = (spec: string): string | null => {
    const base = path.resolve(path.dirname(file), spec.replace(/\.js$/, ''));
    for (const cand of [`${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')]) {
      if (fs.existsSync(cand)) return cand;
    }
    return null;
  };
  for (const st of src.statements) {
    const mods = ts.canHaveModifiers(st) ? ts.getModifiers(st) : undefined;
    const exported = mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (ts.isExportDeclaration(st)) {
      if (st.isTypeOnly) continue;
      if (st.exportClause && ts.isNamedExports(st.exportClause)) {
        for (const el of st.exportClause.elements) if (!el.isTypeOnly) names.add(el.name.text);
      } else if (st.exportClause && ts.isNamespaceExport(st.exportClause)) {
        names.add(st.exportClause.name.text);
      } else if (!st.exportClause && st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
        const target = resolveRel(st.moduleSpecifier.text);
        if (target) for (const n of await tsExportNames(target, seen)) names.add(n);
      }
    } else if (exported && ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) names.add(d.name.text);
    } else if (exported && (ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st))) {
      if (st.name) names.add(st.name.text);
    }
  }
  names.delete('default');
  return [...names];
}

interface GuardTrip {
  plugin: string;
  hook: string;
  message: string;
}
const guardTrips: GuardTrip[] = [];
class GuardTripped extends Error {}

/** Keep a shipped guard running, but turn its refusal into a recorded trip. */
function softenGuards(plugin: Plugin): Plugin {
  if (!plugin || typeof plugin !== 'object' || MEASUREMENT_PLUGINS.has(plugin.name)) return plugin;
  const softened: Record<string, unknown> = { ...plugin };
  for (const hookName of GUARDED_HOOKS) {
    const hook = (plugin as unknown as Record<string, unknown>)[hookName];
    if (!hook) continue;
    const handler = (typeof hook === 'function' ? hook : (hook as { handler: unknown }).handler) as (
      this: Rollup.PluginContext,
      ...args: unknown[]
    ) => unknown;
    const wrapped = async function (this: Rollup.PluginContext, ...args: unknown[]): Promise<unknown> {
      const ctx = this;
      const proxy = new Proxy(ctx, {
        get(target, prop, receiver) {
          if (prop === 'error') {
            return (e: unknown): never => {
              const message = typeof e === 'string' ? e : e instanceof Error ? e.message : JSON.stringify(e);
              guardTrips.push({ plugin: plugin.name, hook: hookName, message: message.slice(0, 600) });
              target.warn(`[counterfactual] guard \`${plugin.name}\` tripped in ${hookName} (recorded, not fatal)`);
              throw new GuardTripped(message);
            };
          }
          return Reflect.get(target, prop, receiver) as unknown;
        },
      });
      try {
        return await handler.apply(proxy, args);
      } catch (e) {
        if (e instanceof GuardTripped) return undefined;
        throw e;
      }
    };
    softened[hookName] = typeof hook === 'function' ? wrapped : { ...(hook as object), handler: wrapped };
  }
  return softened as unknown as Plugin;
}

function flattenPlugins(list: unknown): Plugin[] {
  const out: Plugin[] = [];
  const walk = (p: unknown): void => {
    if (!p) return;
    if (Array.isArray(p)) p.forEach(walk);
    else out.push(p as Plugin);
  };
  walk(list);
  return out;
}

function counterfactualPlugin(): Plugin {
  // importer -> set of target keys it reaches statically (observation, cut or not)
  const staticReach = new Map<string, Set<string>>();
  const redirected = new Map<string, Set<string>>();
  let stubLoads = 0;
  let resolvedKinds = 0;

  return {
    name: 'os-counterfactual-cut',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer || importer.startsWith(STUB_PREFIX)) return null;
      const extra = options as unknown as { kind?: string };
      if (extra.kind !== undefined) resolvedKinds++;
      if (extra.kind === 'dynamic-import') return null;
      const interesting =
        SPEC_SPECIFIER.test(source) ||
        ZOD_SPECIFIER.test(source) ||
        source.startsWith('.') ||
        source.startsWith('@object-ui/types');
      if (!interesting) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!resolved || resolved.external) return null;
      if (source === '@objectstack/spec/browser-safe' && !browserSafeFile) browserSafeFile = cleanId(resolved.id);
      const imp = cleanId(importer);
      const target = targetKeyFor(source, imp, resolved.id);
      if (target) {
        let s = staticReach.get(imp);
        if (!s) staticReach.set(imp, (s = new Set()));
        s.add(target);
      }
      if (cuts.size === 0 || !baselineEager.has(imp)) return null;
      const key = cutKeyFor(source, imp, cleanId(resolved.id));
      if (!key) return null;
      let r = redirected.get(key);
      if (!r) redirected.set(key, (r = new Set()));
      r.add(imp);
      return { id: STUB_PREFIX + cleanId(resolved.id), moduleSideEffects: false };
    },
    async load(id) {
      if (!id.startsWith(STUB_PREFIX)) return null;
      stubLoads++;
      const file = id.slice(STUB_PREFIX.length);
      let names: string[];
      if (/\.(c|m)?js$/.test(file)) {
        const mod = await importInNode(file);
        names = Object.keys(mod);
      } else {
        names = await tsExportNames(file);
      }
      let bs: Record<string, unknown> = {};
      if (toPosix(file).startsWith(SPEC_DIR)) {
        const bsFile = browserSafeFile ?? (await this.resolve('@objectstack/spec/browser-safe', path.join(UI_ROOT, 'packages/core/src/index.ts')))?.id;
        if (bsFile) {
          browserSafeFile = cleanId(bsFile);
          bs = await importInNode(browserSafeFile);
        }
      }
      const real = /\.(c|m)?js$/.test(file) ? await importInNode(file) : {};
      const viaBrowserSafe: string[] = [];
      const opaque: string[] = [];
      for (const n of names) {
        if (n === 'default') continue;
        if (n in bs && bs[n] === real[n]) viaBrowserSafe.push(n);
        else opaque.push(n);
      }
      const lines = ['const __s = globalThis.__OS_CF_STUB__;'];
      if (viaBrowserSafe.length) lines.push(`export { ${viaBrowserSafe.join(', ')} } from '@objectstack/spec/browser-safe';`);
      if (opaque.length) lines.push(`export { ${opaque.map((n) => `__s as ${n}`).join(', ')} };`);
      if (names.includes('default')) lines.push('export default __s;');
      return { code: lines.join('\n'), moduleSideEffects: false };
    },
    generateBundle(_options, bundle) {
      // Static reachability from the entry over the module graph — the
      // first-load graph, before tree-shaking (rolldown's `$initial`).
      const ids = [...this.getModuleIds()];
      const entries = ids.filter((id) => this.getModuleInfo(id)?.isEntry);
      const reach = new Set<string>();
      const queue = [...entries];
      while (queue.length) {
        const id = queue.pop() as string;
        if (reach.has(id)) continue;
        reach.add(id);
        for (const next of this.getModuleInfo(id)?.importedIds ?? []) if (!reach.has(next)) queue.push(next);
      }
      // Eager CHUNKS — the same walk `emit-eager-closure-report` makes.
      const chunks = new Map<string, Rollup.OutputChunk>();
      for (const [fileName, out] of Object.entries(bundle)) if (out.type === 'chunk') chunks.set(fileName, out);
      const eagerChunks = new Set<string>();
      const cq = [...chunks.values()].filter((c) => c.isEntry).map((c) => c.fileName);
      while (cq.length) {
        const f = cq.pop() as string;
        if (eagerChunks.has(f) || !chunks.has(f)) continue;
        eagerChunks.add(f);
        cq.push(...(chunks.get(f)?.imports ?? []));
      }
      const renderedEager = new Map<string, number>();
      for (const f of eagerChunks) {
        for (const [mid, m] of Object.entries(chunks.get(f)?.modules ?? {})) {
          renderedEager.set(cleanId(mid), (renderedEager.get(cleanId(mid)) ?? 0) + m.renderedLength);
        }
      }
      const zodEagerModules = [...renderedEager.keys()].filter((id) => ZOD_MODULE.test(id));
      const zodEagerRendered = zodEagerModules.reduce((n, id) => n + (renderedEager.get(id) ?? 0), 0);
      const specEagerRendered = [...renderedEager.entries()]
        .filter(([id]) => toPosix(id).startsWith(SPEC_DIR))
        .reduce((n, [, b]) => n + b, 0);

      const reachClean = new Set([...reach].map(cleanId));
      const readers: Record<string, { reachable: string[]; rendered: string[] }> = {};
      for (const [imp, targets] of staticReach) {
        if (!reachClean.has(imp)) continue;
        for (const t of targets) {
          const key = importerClass(imp) === 'reader' || t === 'zod' || t === 'types-zod' ? t : importerClass(imp);
          const r = (readers[key] ??= { reachable: [], rendered: [] });
          if (!r.reachable.includes(imp)) r.reachable.push(imp);
          if (renderedEager.has(imp) && !r.rendered.includes(imp)) r.rendered.push(imp);
        }
      }
      const rel = (p: string): string => toPosix(path.relative(REPO_ROOT, p));
      const report = {
        reportVersion: 1,
        cuts: [...cuts].sort(),
        staticReachable: [...reachClean].sort(),
        eagerChunkCount: eagerChunks.size,
        zodEager: zodEagerModules.length > 0,
        zodEagerModuleCount: zodEagerModules.length,
        zodEagerRenderedBytes: zodEagerRendered,
        specEagerRenderedBytes: specEagerRendered,
        readers: Object.fromEntries(
          Object.entries(readers)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => [k, { reachable: v.reachable.map(rel).sort(), rendered: v.rendered.map(rel).sort() }]),
        ),
        redirected: Object.fromEntries([...redirected].map(([k, v]) => [k, [...v].map(rel).sort()])),
        stubLoads,
        resolveKindSeen: resolvedKinds > 0,
        guardTrips,
      };
      const out = process.env.OS_TEST_COUNTERFACTUAL_REPORT ?? path.resolve(import.meta.dirname, 'dist/counterfactual-graph.json');
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
      if (cuts.size > 0 && redirected.size === 0) {
        this.warn('[counterfactual] cuts were asked for but no import was redirected');
      }
    },
  };
}

const base = baseConfig as UserConfig;

export default {
  ...base,
  plugins: [counterfactualPlugin(), ...flattenPlugins(base.plugins).map(softenGuards)],
} satisfies UserConfig;
