#!/usr/bin/env node
// ⛔ MEASUREMENT HARNESS — never merged, never shipped (objectstack#40029,
// ruling 7754151888 「先量再做」).
//
// Drives `apps/console/vite.counterfactual.config.ts` and answers, per cut
// target (a spec subpath, the client / formula dists, `@object-ui/types`'
// `src/zod`): how many gzip bytes leave the console's first load if every eager
// reach into it were cut — alone, and cumulatively in CLIFF ORDER (greedy: each
// step adds the cut that frees the most additional bytes).
//
//   node ui/scripts/counterfactual-eager-closure.mjs [--out DIR] [--max-minutes N]
//        [--copy-to DIR] [--report-only]
//
// Resumable: every build is cached under `--out` (default
// `ui/apps/console/node_modules/.cache/counterfactual/`) by its cut set, so a
// run stopped by `--max-minutes` (exit 3) is finished by the same command.
// Exit 0 writes `results.json` and `results.md` into `--out` (and `--copy-to`).
//
// Phases: plain (the shipped config, sanity) → baseline (no cut; its static
// graph is the input of every cut) → singles → all → leave-one-out (all minus
// one: the bytes only that cut frees) → greedy cliff order → all + zod.
// On a greedy step where no remaining cut frees ≥ 1 KiB on its own (a plateau:
// the graph is held by several readers at once), the tie is broken by the
// leave-one-out value, largest first, and the step says so.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const UI_ROOT = path.resolve(HERE, '..');
const REPO_ROOT = path.resolve(UI_ROOT, '..');
const CONSOLE = path.join(UI_ROOT, 'apps/console');
const SPEC_PKG = path.join(REPO_ROOT, 'packages/spec');
const PLATEAU = 1024;

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : dflt;
};
const OUT = path.resolve(opt('--out', path.join(CONSOLE, 'node_modules/.cache/counterfactual')));
const MAX_MS = Number(opt('--max-minutes', '8')) * 60_000;
const COPY_TO = opt('--copy-to', null);
const REPORT_ONLY = args.includes('--report-only');
const STARTED = Date.now();
fs.mkdirSync(path.join(OUT, 'runs'), { recursive: true });

class OutOfTime extends Error {}

const keyOf = (cuts) => (cuts.length ? [...cuts].sort().join('+') : 'none').replace(/[:/]/g, '_');

/** One build, cached by cut set. `plain` = the shipped config. */
function build(cuts, { plain = false } = {}) {
  const key = plain ? 'plain' : keyOf(cuts);
  const cached = path.join(OUT, 'runs', `${key}.json`);
  if (fs.existsSync(cached)) return JSON.parse(fs.readFileSync(cached, 'utf8'));
  if (REPORT_ONLY) throw new OutOfTime(`--report-only and ${key} is not cached`);
  if (Date.now() - STARTED > MAX_MS) throw new OutOfTime(key);
  const graphOut = path.join(OUT, 'runs', `${key}.graph.json`);
  const env = {
    ...process.env,
    CI: '1',
    NODE_OPTIONS: '--max-old-space-size=4096',
    OS_TEST_COUNTERFACTUAL_CUTS: cuts.join(','),
    OS_TEST_COUNTERFACTUAL_REPORT: graphOut,
  };
  if (cuts.length) env.OS_TEST_COUNTERFACTUAL_EAGER = path.join(OUT, 'runs', 'none.graph.json');
  else delete env.OS_TEST_COUNTERFACTUAL_EAGER;
  const t0 = Date.now();
  const res = spawnSync(
    'pnpm',
    ['exec', 'vite', 'build', ...(plain ? [] : ['--config', 'vite.counterfactual.config.ts'])],
    { cwd: CONSOLE, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 25 * 60_000 },
  );
  const seconds = Math.round((Date.now() - t0) / 1000);
  fs.writeFileSync(path.join(OUT, 'runs', `${key}.log`), `${res.stdout}\n${res.stderr}`);
  if (res.status !== 0) {
    throw new Error(`build ${key} failed (exit ${res.status}, signal ${res.signal}); log: ${path.join(OUT, 'runs', `${key}.log`)}`);
  }
  const eager = JSON.parse(fs.readFileSync(path.join(CONSOLE, 'dist/eager-closure.json'), 'utf8'));
  const graph = plain ? null : JSON.parse(fs.readFileSync(graphOut, 'utf8'));
  if (graph && cuts.length) {
    const missing = cuts.filter((c) => c !== 'zod' && !(graph.redirected?.[c]?.length));
    if (missing.length) throw new Error(`build ${key}: cut(s) ${missing.join(', ')} redirected no import`);
  }
  const vendor = eager.files.filter((f) => f.name === 'vendor-objectstack').reduce((n, f) => n + f.gzipBytes, 0);
  const run = {
    key,
    cuts: [...cuts].sort(),
    gzip: eager.eagerGzipBytes,
    raw: eager.eagerRawBytes,
    chunks: eager.eagerChunkCount,
    totalChunks: eager.totalChunkCount,
    vendorObjectstackGzip: vendor,
    zodEager: graph ? graph.zodEager : null,
    zodEagerModules: graph ? graph.zodEagerModuleCount : null,
    zodEagerRenderedBytes: graph ? graph.zodEagerRenderedBytes : null,
    specEagerRenderedBytes: graph ? graph.specEagerRenderedBytes : null,
    guardTrips: graph ? graph.guardTrips.map((t) => t.plugin) : [],
    seconds,
  };
  fs.writeFileSync(cached, `${JSON.stringify(run, null, 2)}\n`);
  process.stderr.write(`  built ${key}: ${run.gzip} B gzip, ${run.chunks} eager chunks, zod eager ${run.zodEager} (${seconds}s)\n`);
  return run;
}

// ---- reader analysis (what each cut would take in real work) ---------------

const require = createRequire(path.join(UI_ROOT, 'package.json'));
const ts = require('typescript');

function specEntryFile(sub) {
  const pkg = JSON.parse(fs.readFileSync(path.join(SPEC_PKG, 'package.json'), 'utf8'));
  const exp = pkg.exports[sub === 'root' ? '.' : `./${sub}`];
  const file = exp?.browser?.import?.default ?? exp?.import?.default;
  return file ? path.join(SPEC_PKG, file) : null;
}

const loaded = new Map();
async function load(file) {
  if (!loaded.has(file)) loaded.set(file, await import(pathToFileURL(file).href));
  return loaded.get(file);
}

/** Value imports (and value re-exports) from `@objectstack/spec[/sub]` in one source file. */
function specValueImports(file) {
  const text = fs.readFileSync(file, 'utf8');
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const out = [];
  const visit = (st) => {
    if (
      (ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) &&
      st.moduleSpecifier &&
      ts.isStringLiteral(st.moduleSpecifier)
    ) {
      const m = /^@objectstack\/spec(?:\/([a-z-]+))?$/.exec(st.moduleSpecifier.text);
      if (!m) return;
      const sub = m[1] ?? 'root';
      if (ts.isImportDeclaration(st)) {
        const clause = st.importClause;
        if (!clause || clause.isTypeOnly) return;
        if (clause.name) out.push({ sub, name: 'default' });
        const nb = clause.namedBindings;
        if (nb && ts.isNamespaceImport(nb)) out.push({ sub, name: '*' });
        if (nb && ts.isNamedImports(nb)) {
          for (const el of nb.elements) if (!el.isTypeOnly) out.push({ sub, name: (el.propertyName ?? el.name).text });
        }
      } else {
        if (st.isTypeOnly) return;
        if (!st.exportClause) out.push({ sub, name: '*' });
        else if (ts.isNamedExports(st.exportClause)) {
          for (const el of st.exportClause.elements) if (!el.isTypeOnly) out.push({ sub, name: (el.propertyName ?? el.name).text });
        }
      }
    }
  };
  src.statements.forEach(visit);
  return { imports: out, text };
}

async function analyseReaders(target, readers) {
  const rows = [];
  const bsFile = specEntryFile('browser-safe');
  const bs = await load(bsFile);
  for (const rel of readers) {
    const file = path.join(REPO_ROOT, rel);
    if (!fs.existsSync(file)) continue;
    const { imports, text } = specValueImports(file);
    const wanted = target.startsWith('spec:')
      ? imports.filter((i) => i.sub === target.slice(5))
      : target === 'client' || target === 'formula'
        ? imports
        : [];
    const blocking = [];
    for (const { sub, name } of wanted) {
      const entry = specEntryFile(sub);
      const mod = entry ? await load(entry) : {};
      const servedByBrowserSafe = name !== '*' && name in bs && bs[name] === mod[name];
      if (!servedByBrowserSafe) blocking.push(sub === target.slice(5) ? name : `${sub}:${name}`);
    }
    const schemaNames = blocking.filter((n) => /Schema$/.test(n));
    rows.push({
      file: rel,
      names: wanted.length,
      blocking: [...new Set(blocking)].sort(),
      schemaNames: [...new Set(schemaNames)].length,
      safeParse: (text.match(/\.safeParse\(|\.safeParseAsync\(|\.parse\(/g) ?? []).length,
      shape: (text.match(/\.shape\b/g) ?? []).length,
      options: (text.match(/\.options\b/g) ?? []).length,
    });
  }
  const sum = (k) => rows.reduce((n, r) => n + (Array.isArray(r[k]) ? r[k].length : r[k]), 0);
  return {
    files: rows,
    blockingNames: [...new Set(rows.flatMap((r) => r.blocking))].sort(),
    filesWithBlocking: rows.filter((r) => r.blocking.length).length,
    filesWithSchemaNames: rows.filter((r) => r.schemaNames > 0).length,
    schemaNameCount: new Set(rows.flatMap((r) => r.blocking.filter((n) => /Schema$/.test(n)))).size,
    safeParse: sum('safeParse'),
    shape: sum('shape'),
    options: sum('options'),
  };
}

// ---- the plan ---------------------------------------------------------------

async function main() {
  const plain = build([], { plain: true });
  const base = build([]);
  const graph = JSON.parse(fs.readFileSync(path.join(OUT, 'runs', 'none.graph.json'), 'utf8'));
  const candidates = Object.keys(graph.readers)
    .filter((k) => k !== 'zod' && k !== 'spec:browser-safe' && graph.readers[k].reachable.length > 0)
    .sort();
  const saving = (cuts) => base.gzip - build(cuts).gzip;

  const singles = Object.fromEntries(candidates.map((c) => [c, saving([c])]));
  const all = build(candidates);
  const allSaving = base.gzip - all.gzip;
  const leaveOneOut = Object.fromEntries(
    candidates.map((c) => [c, allSaving - saving(candidates.filter((x) => x !== c))]),
  );

  // The load-bearing set: every cut whose omission from "all" costs ≥ 1 KiB.
  // Does cutting ONLY these reach the cliff, and what do the rest add on top?
  const loadBearing = candidates.filter((c) => leaveOneOut[c] >= PLATEAU);
  const loadBearingRun = build(loadBearing);

  const order = [];
  let chosen = [];
  let cumulative = 0;
  let remaining = [...candidates];
  while (remaining.length) {
    const scored = remaining.map((c) => ({ c, s: saving([...chosen, c]) }));
    const best = Math.max(...scored.map((x) => x.s));
    let pick;
    let tieBreak = false;
    if (best - cumulative < PLATEAU) {
      tieBreak = true;
      pick = [...scored].sort((a, b) => leaveOneOut[b.c] - leaveOneOut[a.c] || b.s - a.s || a.c.localeCompare(b.c))[0];
    } else {
      pick = scored.sort((a, b) => b.s - a.s || a.c.localeCompare(b.c))[0];
    }
    order.push({ step: order.length + 1, add: pick.c, marginal: pick.s - cumulative, cumulative: pick.s, tieBreak });
    cumulative = pick.s;
    chosen = [...chosen, pick.c];
    remaining = remaining.filter((c) => c !== pick.c);
  }

  const allZod = build([...candidates, 'zod']);
  const zodAlone = build(['zod']);

  const rows = [];
  for (const c of candidates) {
    const g = graph.readers[c];
    // Every statically reachable reader holds the graph: rolldown's `$initial`
    // is decided before tree-shaking, so a reader the bundle later drops still
    // pins its spec modules into the eager `vendor-objectstack` chunk.
    const work = await analyseReaders(c, g.reachable);
    const step = order.find((o) => o.add === c);
    rows.push({
      subpath: c,
      eagerReaders: g.reachable.length,
      eagerRendered: g.rendered.length,
      singleSavingB: singles[c],
      leaveOneOutB: leaveOneOut[c],
      order: step.step,
      marginalB: step.marginal,
      cumulativeB: step.cumulative,
      tieBreak: step.tieBreak,
      work,
    });
  }
  rows.sort((a, b) => a.order - b.order);

  const totalAllCutsB = allSaving;
  const line = totalAllCutsB >= 307_200 ? 'continue' : totalAllCutsB < 153_600 ? 'stop' : 'between';
  const results = {
    measuredAt: new Date().toISOString(),
    plain: { gzip: plain.gzip, chunks: plain.chunks, totalChunks: plain.totalChunks },
    baseline: {
      gzip: base.gzip,
      raw: base.raw,
      chunks: base.chunks,
      totalChunks: base.totalChunks,
      vendorObjectstackGzip: base.vendorObjectstackGzip,
      zodEager: base.zodEager,
      zodEagerModules: base.zodEagerModules,
      guardTrips: base.guardTrips,
    },
    candidates,
    loadBearing: { cuts: loadBearing, gzip: loadBearingRun.gzip, savingB: base.gzip - loadBearingRun.gzip, zodEager: loadBearingRun.zodEager },
    rows,
    all: { ...all, savingB: allSaving },
    allPlusZod: { ...allZod, savingB: base.gzip - allZod.gzip, zodRowB: all.gzip - allZod.gzip },
    zodAlone: { ...zodAlone, savingB: base.gzip - zodAlone.gzip },
    totalAllCutsB,
    totalAllCutsPlusZodB: base.gzip - allZod.gzip,
    line,
    lines: { continueAtB: 307_200, stopBelowB: 153_600 },
  };
  fs.writeFileSync(path.join(OUT, 'results.json'), `${JSON.stringify(results, null, 2)}\n`);
  fs.writeFileSync(path.join(OUT, 'results.md'), renderMarkdown(results));
  if (COPY_TO) {
    fs.mkdirSync(COPY_TO, { recursive: true });
    fs.copyFileSync(path.join(OUT, 'results.json'), path.join(COPY_TO, 'results.json'));
    fs.copyFileSync(path.join(OUT, 'results.md'), path.join(COPY_TO, 'results.md'));
  }
  process.stdout.write(renderMarkdown(results));
}

const fmt = (n) => (n === null || n === undefined ? '—' : n.toLocaleString('en-US'));

function renderMarkdown(r) {
  const L = [];
  L.push('# Counterfactual first-load saving per spec subpath (objectstack#40029)', '');
  L.push(`Baseline (harness, no cut): **${fmt(r.baseline.gzip)} B gzip**, ${r.baseline.chunks}/${r.baseline.totalChunks} eager chunks, zod eager: **${r.baseline.zodEager ? 'yes' : 'no'}** (${r.baseline.zodEagerModules} modules), \`vendor-objectstack\` ${fmt(r.baseline.vendorObjectstackGzip)} B gzip.`);
  L.push(`Shipped config, same tree: ${fmt(r.plain.gzip)} B gzip, ${r.plain.chunks}/${r.plain.totalChunks} chunks (Δ ${fmt(r.baseline.gzip - r.plain.gzip)} B).`, '');
  L.push('| Cliff order | Cut | Eager readers (static-reachable / rendered in an eager chunk) | Names not served by browser-safe | of them `*Schema` | `.safeParse`/`.parse` · `.shape` · `.options` in readers | Single cut saving B | Only-this-cut B (all − all-but-it) | Marginal B | Cumulative B |');
  L.push('|--:|:--|--:|--:|--:|:--|--:|--:|--:|--:|');
  for (const row of r.rows) {
    const w = row.work;
    L.push(
      `| ${row.order}${row.tieBreak ? '*' : ''} | \`${row.subpath}\` | ${row.eagerReaders} / ${row.eagerRendered} | ${w.blockingNames.length} (${w.filesWithBlocking} files) | ${w.schemaNameCount} | ${w.safeParse} · ${w.shape} · ${w.options} | ${fmt(row.singleSavingB)} | ${fmt(row.leaveOneOutB)} | ${fmt(row.marginalB)} | ${fmt(row.cumulativeB)} |`,
    );
  }
  L.push('', `\\* plateau step: no remaining cut freed ≥ ${PLATEAU} B on its own; picked by the only-this-cut column.`, '');
  L.push(`- **All cuts:** ${fmt(r.totalAllCutsB)} B gzip leave the first load (${fmt(r.all.gzip)} B remain, ${r.all.chunks} eager chunks, zod eager: ${r.all.zodEager ? 'yes' : 'no'}, ${r.all.zodEagerModules} zod modules).`);
  L.push(`- **Load-bearing cuts only** (only-this-cut ≥ ${PLATEAU} B: ${r.loadBearing.cuts.map((c) => `\`${c}\``).join(', ')}): ${fmt(r.loadBearing.savingB)} B (zod eager: ${r.loadBearing.zodEager ? 'yes' : 'no'}).`);
  L.push(`- **zod itself, after all cuts:** a further ${fmt(r.allPlusZod.zodRowB)} B (all cuts + zod: ${fmt(r.totalAllCutsPlusZodB)} B). zod stubbed alone, nothing else cut: ${fmt(r.zodAlone.savingB)} B.`);
  L.push(`- **Ruled lines (7754151888):** ≥ 307,200 B ⇒ continue; < 153,600 B ⇒ stop; between ⇒ report. All-cuts total ${fmt(r.totalAllCutsB)} B ⇒ **${r.line}**.`, '');
  L.push('Blocking names per cut (not served by `@objectstack/spec/browser-safe` as the same object):', '');
  for (const row of r.rows) {
    L.push(`- \`${row.subpath}\`: ${row.work.blockingNames.join(', ') || '(none)'}`);
  }
  L.push('');
  return `${L.join('\n')}\n`;
}

main().catch((e) => {
  if (e instanceof OutOfTime) {
    process.stderr.write(`counterfactual: stopped before ${e.message} (time budget); rerun the same command to resume\n`);
    process.exit(3);
  }
  process.stderr.write(`${e.stack ?? e}\n`);
  process.exit(1);
});
