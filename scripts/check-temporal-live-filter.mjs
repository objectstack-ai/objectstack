#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * check-temporal-live-filter -- every live-server test is run by a CI step that
 * hands it its servers, and every workspace source it loads is on the path list
 * that decides whether the merge queue runs that step's job at all.
 *
 *   node scripts/check-temporal-live-filter.mjs              # judge the checked-in ci.yml
 *   node scripts/check-temporal-live-filter.mjs --list       # each live test, its closure, the row covering each file
 *   node scripts/check-temporal-live-filter.mjs --match P..  # which rows of each list match these paths
 *   node scripts/check-temporal-live-filter.mjs --self-test  # prove the battery can go red
 *
 * Wired in ci.yml's Build Core (one step, self-test then gate), which starts on
 * every diff that can move a closure or the list; the step's comment says why
 * there.
 *
 * ## The gap this closes
 *
 * The legs of `Temporal Conformance (live PG + MySQL)` never run on
 * `pull_request` (their `if:`), and on a `merge_group` entry they run only when the entry's diff
 * matches the `temporal_live` paths of ci.yml's `filter` job. The list named
 * the live test files and the packages they live in, but not the sources those
 * tests LOAD from other packages. `capability-mount.live-postgres.test.ts`
 * loads `packages/core/src/capability-composition.ts` through the vitest
 * alias; an entry that changed only that file skipped the live job in the
 * queue, landed, and the next `main` push run went red with the queue's green
 * already spent. A path filter is only as good as the closure it was cut from,
 * and nothing held the list to the closure.
 *
 * ## The rule, per lane
 *
 *   For every test in a lane's POPULATION, every workspace file in its run-time
 *   import closure is matched by some row of the lane's list.
 *
 * A lane (LIVE_LANES) is a job and the list that schedules it in the queue:
 * `temporal-conformance-drivers` and `temporal-conformance-packages` by
 * `temporal_live`, `dogfood-live-databases` by `live_packages`.
 *
 * POPULATION, read out of the job rather than kept here: every step that hands a test run a live URL (`OS_TEST_POSTGRES_URL` /
 * `OS_TEST_MYSQL_URL` in its `env:`) and runs `pnpm --filter <pkg>...` either
 * as `exec vitest run <positional>...` -- each positional a SUBSTRING of the
 * test path, as vitest reads it, so every test it selects is live -- or as a
 * whole `test` run, where a test is live only when its own closure reads one
 * of those URLs (driver-sql's live matrix cells, service-analytics' live
 * PostgreSQL cells; a server-free test in the same suite is judged by Test
 * Core on the PR already). Plus, for the first lane, every test under
 * `packages/` whose path carries `live-postgres` or `live-mysql`, whichever step
 * runs it. A test file is `*.test.*` / `*.spec.*` in a JS or TS extension.
 * Measured when this landed, the derivation reproduces the 22 service-analytics files the list
 * used to name by hand, exactly.
 *
 * ## The second rule: a live test is run, with its servers
 *
 *   Every test under `packages/` that reads a live URL, itself or through a
 *   helper of its own package, is selected by a step of a lane, and that step's
 *   `env:` sets each URL the test reads.
 *
 * A live cell without a URL is a named skip, green in Test Core. So a file
 * nobody added to a step's list, and a step whose `env:` lost a line, both stop
 * a test from running anywhere and turn nothing red. Files of thirteen packages
 * were in the first state until #45840 and #45972. There is no list of packages
 * to join: a live test in a new package reds here until a step runs it. The one
 * exception is a helper that server-free tests share (SHARED_HELPERS).
 *
 * CLOSURE: the files a test loads when vitest runs it, walked the way vitest
 * resolves them, transitively from the test itself:
 *
 *   - a relative specifier resolves the way TypeScript reads it: the file as
 *     written, a `.js` naming its `.ts`/`.tsx`, an extensionless one gaining
 *     an extension or `/index.*`;
 *   - a bare specifier goes through the TEST PACKAGE's `resolve.alias` first
 *     -- the real table, loaded from its `vitest.config.*`, applied the way
 *     `@rollup/plugin-alias` (Vite's) applies it: entries in order, first match
 *     wins, a string `find` matching the specifier or a `find + '/'` prefix, a
 *     RegExp by `test`, then `String.replace`. Vite applies that table to every
 *     module it loads, aliased source and inlined workspace `dist/` alike, so
 *     it is the consumer's table at every depth;
 *   - a bare workspace specifier no entry matches resolves through the package
 *     link to its `exports` target in `dist/`, which the job's `turbo run
 *     build --filter=<pkg>...` step builds from that package's `src/`; the walk
 *     continues at the source the target is built from (`dist/x.js` ->
 *     `src/x.ts`), because that source is what a diff changes;
 *   - a third-party specifier (`pg`, `vitest`, `node:fs`) ends the walk.
 *
 * Edges are read with the TypeScript parser, not a regex: static `import` /
 * `export ... from` (less `import type` / `export type`, which are erased and
 * load nothing), `import x = require()`, and `import()` / `require()` /
 * `vi.importActual()` calls with a string-literal argument wherever they sit.
 * An import the parser sees inside a string or a comment is not an edge.
 *
 * ## Matching -- the subset of picomatch this gate reads, and the refusal past it
 *
 * `dorny/paths-filter` matches with picomatch (`dot: true`). The rows in these
 * lists use literal paths, `*` (within one segment) and `**` (any
 * number of segments); this gate implements exactly those three and REFUSES a
 * row carrying any other picomatch syntax (`?`, `[`, `{`, `!`, `(`, `+`, `@`)
 * rather than guess at it. A refused row is one line of YAML to rewrite; a
 * guessed one is a silent scheduling gap, which is the subject of this file.
 *
 * ## Refusals -- what this gate does instead of reporting a clean zero
 *
 * A coverage gate that cannot read its subject compares two empty sets and
 * passes. Each of these is exit 1 naming what could not be read: ci.yml
 * unreadable or unparseable, no single `dorny/paths-filter` step in the
 * `filter` job, a lane's list or its job gone, the job no longer reading
 * `needs.filter.outputs.<list>` in its `if:` (a list nothing reads schedules
 * nothing), a row in syntax the matcher does not
 * read, no live step in the job or one whose `run:` this gate cannot read, an
 * empty population, a vitest config that does not load or whose
 * `projects` carry different alias tables, a relative import that resolves
 * to no file, and a workspace import whose `dist/` target maps to no source.
 *
 * ## Bounds, stated so they are not rediscovered as bugs
 *
 *   - Module loads only. A file a test READS (`readFileSync`, `new URL(...)`)
 *     is not an import; that axis is `check:cross-package-test-inputs`', for
 *     Test Core. A non-literal `import(expr)` cannot be resolved and is not
 *     followed.
 *   - It counts an `import { T }` whose bindings are all types (esbuild drops
 *     such a statement): over-scheduling, the safe direction.
 *   - It never says a row is too wide. A row covering no closure file is not
 *     reported: that error over-schedules a job, it never skips one.
 *   - Third-party code (the lockfile) is not followed.
 *   - The vitest config, what it imports, and the `setupFiles` /
 *     `globalSetup` it names are closure files of every test in the package;
 *     a file the config only READS (`vitest.repo-tests.json`) is not.
 */

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { parse } from 'yaml';
import { isEntrypoint } from './invoked-as.mjs';
import { parseSourceFile } from './ts-parse.mjs';

const HERE = resolve(fileURLToPath(import.meta.url), '..');
const REPO_ROOT = resolve(HERE, '..');

/** The workflow that owns the scheduling decision. */
export const CI_WORKFLOW = '.github/workflows/ci.yml';
/**
 * The jobs that run live tests, each with the filter that schedules it. The
 * first also answers for every test under `packages/` whose path carries a live
 * substring, whichever step runs it.
 */
export const LIVE_LANES = Object.freeze([
  Object.freeze({ job: 'temporal-conformance-drivers', filter: 'temporal_live' }),
  Object.freeze({ job: 'temporal-conformance-packages', filter: 'temporal_live' }),
  Object.freeze({ job: 'dogfood-live-databases', filter: 'live_packages' }),
]);
/** The substrings the job's filtered `vitest run` steps select live files by. */
export const LIVE_SUBSTRINGS = Object.freeze(['live-postgres', 'live-mysql']);
/**
 * Helpers that read a live URL and also export what server-free tests use. The
 * second rule reads one as live only for a test whose path carries a live
 * substring. ⛔ Not a way to quiet a finding: a row fits only where every live
 * test of the helper is named that way.
 */
export const SHARED_HELPERS = Object.freeze([
  // `FakeEmbedder`, beside the live pool: nine unit files import only that.
  'packages/plugins/knowledge-pgvector/src/__tests__/live-pg.testkit.ts',
]);
/** The tree the population is drawn from. */
const POPULATION_ROOT = 'packages';
/**
 * The population, declared for `scripts/pm/dispatch-gates.mjs` (the
 * `ROOT_DIR_WATCH_HINTS` idiom): the gate walks every test, manifest and vitest
 * config under `packages/` and follows imports anywhere beneath it, so a change
 * anywhere in that subtree can move its verdict. `--self-test` holds it to
 * POPULATION_ROOT.
 */
const ROOT_DIR_WATCH_HINTS = ['packages/**'];

const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const MODULE_FILE = /\.[cm]?[jt]sx?$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo', 'coverage', '.objectstack', '.next']);
const CONFIG_NAMES = ['vitest.config.ts', 'vitest.config.mts', 'vitest.config.js', 'vitest.config.mjs'];
/** picomatch syntax this gate does not implement; a row carrying any of it is refused. */
const UNSUPPORTED_GLOB = /[?[\]{}!()+@]/;

const toPosix = (p) => p.split(sep).join('/');

// ── Matching ────────────────────────────────────────────────────────────────

/**
 * A filter row as a RegExp over repo-relative POSIX paths, or null
 * when the row carries syntax outside the literal / `*` / `**` subset.
 */
export function globToRegExp(glob) {
  if (typeof glob !== 'string' || glob === '' || UNSUPPORTED_GLOB.test(glob)) return null;
  const segments = glob.split('/');
  let source = '^';
  segments.forEach((segment, i) => {
    const last = i === segments.length - 1;
    if (segment === '**') {
      source += last ? '.*' : '(?:[^/]*/)*';
      return;
    }
    source += segment.split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*');
    if (!last) source += '/';
  });
  return new RegExp(`${source}$`);
}

/** The first row matching `path`, or null. */
export function coveringRow(path, rows) {
  for (const row of rows) if (row.re.test(path)) return row.glob;
  return null;
}

// ── Reading ci.yml ──────────────────────────────────────────────────────────

/**
 * One lane's rows and live steps out of a ci.yml SOURCE STRING, or
 * `{ refusal }` for every state in which the subject was not read.
 * `dorny/paths-filter` takes `filters` as a string and parses it as YAML
 * itself, so this is two parses, in the action's order.
 */
export function readLiveRows(source, { job: jobId, filter } = LIVE_LANES[0]) {
  let doc;
  try {
    doc = parse(source);
  } catch (err) {
    return { refusal: `${CI_WORKFLOW} could not be read as YAML: ${err?.message ?? err}` };
  }
  const jobs = doc?.jobs;
  if (!jobs || typeof jobs !== 'object') return { refusal: `${CI_WORKFLOW} declares no \`jobs:\` map.` };
  const steps = Array.isArray(jobs.filter?.steps) ? jobs.filter.steps : [];
  const filterSteps = steps.filter((s) => String(s?.uses ?? '').startsWith('dorny/paths-filter'));
  if (filterSteps.length !== 1) {
    return {
      refusal:
        `${CI_WORKFLOW}'s \`filter\` job has ${filterSteps.length} \`dorny/paths-filter\` step(s); this gate reads ` +
        'exactly one. The scheduling decision has moved or been split.',
    };
  }
  const raw = filterSteps[0]?.with?.filters;
  if (typeof raw !== 'string') return { refusal: `${CI_WORKFLOW}'s \`dorny/paths-filter\` step carries no \`with.filters\` STRING.` };
  let filters;
  try {
    filters = parse(raw);
  } catch (err) {
    return { refusal: `${CI_WORKFLOW}'s \`filters:\` input is not parseable YAML: ${err?.message ?? err}` };
  }
  const list = filters?.[filter];
  if (!Array.isArray(list) || list.length === 0 || list.some((e) => typeof e !== 'string')) {
    return { refusal: `${CI_WORKFLOW}'s \`filters:\` input declares no \`${filter}:\` list of path strings.` };
  }
  const job = jobs[jobId];
  if (!job) return { refusal: `${CI_WORKFLOW} has no \`${jobId}\` job -- the list schedules nothing this gate knows.` };
  const condition = typeof job.if === 'string' ? job.if : '';
  if (!condition.includes(`needs.filter.outputs.${filter}`)) {
    return {
      refusal:
        `${CI_WORKFLOW}'s \`${jobId}\` job no longer reads \`needs.filter.outputs.${filter}\` in its \`if:\`, ` +
        `so the list schedules nothing and coverage against it means nothing.\n    if: ${condition || '(absent)'}`,
    };
  }
  const rows = [];
  const unreadable = [];
  for (const glob of list) {
    const re = globToRegExp(glob);
    if (re) rows.push({ glob, re });
    else unreadable.push(glob);
  }
  if (unreadable.length > 0) {
    return {
      refusal:
        `${CI_WORKFLOW}'s \`${filter}:\` carries row(s) outside the literal / \`*\` / \`**\` subset this gate ` +
        `matches: ${unreadable.map((g) => JSON.stringify(g)).join(', ')}. Rewrite the row in that subset, or teach ` +
        'globToRegExp the syntax with a --self-test case.',
    };
  }
  const live = liveStepsOf(job, jobId);
  if (live.refusal) return { refusal: live.refusal };
  return { rows, steps: live.steps };
}

/** The env keys that hand a step a live server. */
export const LIVE_URL_KEYS = Object.freeze(['OS_TEST_POSTGRES_URL', 'OS_TEST_MYSQL_URL']);
/** `vitest run` options that take a value, so the value is not read as a positional. */
const VALUE_OPTIONS = new Set(['--project', '--config', '-c', '--root', '-r', '--dir', '--shard', '--reporter', '--maxWorkers', '--pool']);

/**
 * The job's steps that hand a test run a live server, read out of the job:
 * each `run:` whose `env:` carries a live URL, parsed for its `pnpm --filter
 * <pkg>...` and either a whole `test` run or `exec vitest run <positional>...`
 * (vitest reads each positional as a SUBSTRING of the test path). Returns
 * `{ steps: [{ job, name, packages, positionals, urls }] }` -- `positionals` null
 * for a whole-suite run, `urls` the live keys the step sets to a value -- or
 * `{ refusal }`.
 */
export function liveStepsOf(job, jobId) {
  const out = [];
  for (const step of Array.isArray(job?.steps) ? job.steps : []) {
    const env = step?.env && typeof step.env === 'object' ? Object.keys(step.env) : [];
    if (typeof step?.run !== 'string' || !env.some((k) => LIVE_URL_KEYS.includes(k))) continue;
    const text = step.run.replace(/\\\n/g, ' ');
    const at = text.search(/(?:^|\s)pnpm\s+(?:\\\s*)?--filter\b/);
    if (at === -1) return { refusal: `${CI_WORKFLOW}: the \`${jobId}\` step ${JSON.stringify(step.name ?? '')} hands a live URL to no \`pnpm --filter\` run this gate can read.` };
    const tokens = text.slice(at).trim().split(/\s+/).filter((t) => t !== '\\');
    const packages = [];
    let i = 1;
    while (tokens[i] === '--filter' && tokens[i + 1]) {
      packages.push(tokens[i + 1]);
      i += 2;
    }
    let positionals = null;
    if (tokens[i] === 'test') positionals = null;
    else if (tokens[i] === 'exec' && tokens[i + 1] === 'vitest' && tokens[i + 2] === 'run') {
      positionals = [];
      for (let j = i + 3; j < tokens.length; j++) {
        const t = tokens[j];
        if (/^[;&|]/.test(t)) break;
        if (VALUE_OPTIONS.has(t)) j += 1;
        else if (!t.startsWith('-')) positionals.push(t);
      }
    } else {
      return { refusal: `${CI_WORKFLOW}: the \`${jobId}\` step ${JSON.stringify(step.name ?? '')} runs \`pnpm --filter ... ${tokens[i] ?? ''}\`, neither \`test\` nor \`exec vitest run\`.` };
    }
    if (packages.length === 0) return { refusal: `${CI_WORKFLOW}: the \`${jobId}\` step ${JSON.stringify(step.name ?? '')} names no package.` };
    const urls = LIVE_URL_KEYS.filter((k) => String(step.env[k] ?? '').trim() !== '');
    out.push({ job: jobId, name: String(step.name ?? ''), packages, positionals, urls });
  }
  if (out.length === 0) return { refusal: `${CI_WORKFLOW}'s \`${jobId}\` job has no step handing a live URL to a test run: nothing is live to judge.` };
  return { steps: out };
}

// ── The workspace ───────────────────────────────────────────────────────────

/** Every file under `rel` (repo-relative POSIX), skipping build and dependency trees. */
function walkFiles(root, rel) {
  const out = [];
  const visit = (dirRel) => {
    let entries;
    try {
      entries = readdirSync(join(root, dirRel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const childRel = dirRel ? `${dirRel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) visit(childRel);
      } else if (entry.isFile()) {
        out.push(childRel);
      }
    }
  };
  visit(rel);
  return out.sort();
}

/** Workspace package name -> { dir, manifest } for every manifest under `packages/`. */
export function workspacePackages(root) {
  const map = new Map();
  for (const rel of walkFiles(root, POPULATION_ROOT)) {
    if (!rel.endsWith('/package.json')) continue;
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(join(root, rel), 'utf8'));
    } catch {
      continue;
    }
    if (typeof manifest?.name === 'string') map.set(manifest.name, { dir: rel.slice(0, -'/package.json'.length), manifest });
  }
  return map;
}

/** The package directory (repo-relative) holding `rel`: the nearest manifest above it. */
function packageDirOf(root, rel) {
  let dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
  while (dir) {
    if (existsSync(join(root, dir, 'package.json'))) return dir;
    dir = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '';
  }
  return null;
}

/** Does this step run this test of one of its packages? */
const selects = (step, rel) => !step.positionals || step.positionals.some((p) => rel.includes(p));

/**
 * The CANDIDATES of one lane: per live step, the test files of its packages
 * (filtered by its positionals when it has them), plus, for the lane that
 * answers for `strays`, every test under `packages/` whose path carries a live
 * substring. A whole-suite candidate joins the population
 * only if its closure reads a live URL (`judge` decides that, once it has the
 * closure); a positional-selected one is live because the step selects it.
 */
export function candidatesOf(root, steps, packages, strays = true) {
  const out = new Map();
  for (const step of steps) {
    for (const name of step.packages) {
      const pkg = packages.get(name);
      if (!pkg) continue;
      for (const rel of walkFiles(root, pkg.dir)) {
        if (!TEST_FILE.test(rel)) continue;
        if (!selects(step, rel)) continue;
        const mode = step.positionals ? 'selected' : 'suite';
        const prior = out.get(rel);
        if (!prior || (prior.mode === 'suite' && mode === 'selected')) out.set(rel, { test: rel, mode, step: step.name });
      }
    }
  }
  for (const rel of strays ? walkFiles(root, POPULATION_ROOT) : []) {
    if (!TEST_FILE.test(rel) || out.get(rel)?.mode === 'selected') continue;
    const substring = LIVE_SUBSTRINGS.find((sub) => rel.includes(sub));
    if (substring) out.set(rel, { test: rel, mode: 'substring', step: null });
  }
  return [...out.values()].sort((a, b) => a.test.localeCompare(b.test));
}

/** The live URL keys these files read, in LIVE_URL_KEYS order. */
function liveUrlsOf(root, files, cache) {
  const found = new Set();
  for (const f of files) {
    if (!cache.has(f)) {
      const text = MODULE_FILE.test(f) ? readFileSync(join(root, f), 'utf8') : '';
      cache.set(f, LIVE_URL_KEYS.filter((k) => new RegExp(`\\b${k}\\b`).test(text)));
    }
    for (const k of cache.get(f)) found.add(k);
  }
  return LIVE_URL_KEYS.filter((k) => found.has(k));
}

// ── Resolution ──────────────────────────────────────────────────────────────

/** The file a relative target names, read the way TypeScript does, or null. */
export function resolveFileTarget(absTarget) {
  const isFile = (p) => {
    try {
      return statSync(p).isFile();
    } catch {
      return false;
    }
  };
  if (isFile(absTarget)) return absTarget;
  const candidates = [];
  const ext = absTarget.match(/\.[cm]?js$/)?.[0];
  if (ext) {
    const stem = absTarget.slice(0, -ext.length);
    candidates.push(...(ext === '.mjs' ? ['.mts'] : ext === '.cjs' ? ['.cts'] : ['.ts', '.tsx']).map((e) => stem + e));
  }
  candidates.push(...['.ts', '.tsx', '.mts', '.js', '.mjs'].map((e) => absTarget + e));
  candidates.push(...['index.ts', 'index.tsx', 'index.js', 'index.mjs'].map((f) => join(absTarget, f)));
  return candidates.find(isFile) ?? null;
}

/**
 * The alias entry `specifier` resolves through, applied the way
 * `@rollup/plugin-alias` applies Vite's table: first match wins; a string
 * `find` matches the specifier itself or as a `find + '/'` prefix, a RegExp by
 * `test`; the result is `specifier.replace(find, replacement)`.
 */
export function applyAlias(specifier, aliases) {
  for (const { find, replacement } of aliases) {
    const hit =
      find instanceof RegExp
        ? (() => {
            find.lastIndex = 0;
            return find.test(specifier);
          })()
        : specifier === find || specifier.startsWith(`${find}/`);
    if (hit) {
      if (find instanceof RegExp) find.lastIndex = 0;
      return specifier.replace(find, replacement);
    }
  }
  return null;
}

/** `@scope/name/sub` -> { name: '@scope/name', subpath: './sub' }. */
function splitBare(specifier) {
  const parts = specifier.split('/');
  const take = specifier.startsWith('@') ? 2 : 1;
  const name = parts.slice(0, take).join('/');
  const rest = parts.slice(take).join('/');
  return { name, subpath: rest ? `./${rest}` : '.' };
}

/** The `import`-side target string of one `exports` entry. */
function exportTarget(entry) {
  if (typeof entry === 'string') return entry;
  if (!entry || typeof entry !== 'object') return null;
  for (const key of ['import', 'default', 'node', 'require']) {
    if (key in entry) {
      const found = exportTarget(entry[key]);
      if (found) return found;
    }
  }
  return null;
}

/**
 * The SOURCE a workspace package's `exports` target is built from, repo-
 * relative, or `{ unresolved }`. `dist/x.js` -> `src/x.ts` (or `.tsx`,
 * `src/x/index.ts`); a target already outside `dist/` is resolved as written.
 */
export function workspaceSource(root, pkg, subpath) {
  const { dir, manifest } = pkg;
  let target = null;
  const exp = manifest.exports;
  if (exp && typeof exp === 'object' && !Array.isArray(exp) && Object.keys(exp).some((k) => k.startsWith('.'))) {
    target = exportTarget(exp[subpath]);
  } else if (subpath === '.') {
    target = exportTarget(exp) ?? manifest.module ?? manifest.main ?? null;
  }
  if (!target) return { unresolved: `${manifest.name} publishes no \`exports\` entry for ${JSON.stringify(subpath)}` };
  const clean = target.replace(/^\.\//, '');
  const distMatch = clean.match(/^dist\/(.+?)\.(?:d\.)?[cm]?[jt]s$/);
  const abs = distMatch ? resolveFileTarget(join(root, dir, 'src', distMatch[1])) : resolveFileTarget(join(root, dir, clean));
  if (!abs) {
    return {
      unresolved:
        `${manifest.name}${subpath === '.' ? '' : subpath.slice(1)} resolves to ${dir}/${clean}, and no source under ` +
        `${dir}/src builds it`,
    };
  }
  return { rel: toPosix(relative(root, abs)) };
}

// ── Edges ───────────────────────────────────────────────────────────────────

/** The run-time module specifiers one source file names, in source order, deduped. */
export function runtimeSpecifiers(source, fileName = 'x.ts') {
  // Through the one checked parser: a source TypeScript cannot read is a
  // loud refusal there, never a recovered tree read here as "no imports".
  const sf = parseSourceFile(fileName, String(source ?? ''));
  const out = [];
  const add = (node) => {
    if (node && ts.isStringLiteralLike(node) && !out.includes(node.text)) out.push(node.text);
  };
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      if (!node.importClause?.isTypeOnly) add(node.moduleSpecifier);
    } else if (ts.isExportDeclaration(node)) {
      if (!node.isTypeOnly) add(node.moduleSpecifier);
    } else if (ts.isImportEqualsDeclaration(node)) {
      if (!node.isTypeOnly && ts.isExternalModuleReference(node.moduleReference)) add(node.moduleReference.expression);
    } else if (ts.isCallExpression(node) && node.arguments.length > 0) {
      const callee = node.expression;
      const isImport = callee.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(callee) && callee.text === 'require';
      const isImportActual =
        ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'vi' && callee.name.text === 'importActual';
      if (isImport || isRequire || isImportActual) add(node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/**
 * `runtimeSpecifiers`, once per file text: the packages judged here load the
 * same sources, each through an alias table of its own, and the parse is what
 * they share.
 */
const parsed = new Map();
function specifiersOf(source, rel) {
  if (parsed.get(rel)?.source !== source) parsed.set(rel, { source, specifiers: runtimeSpecifiers(source, rel) });
  return parsed.get(rel).specifiers;
}

// ── Configs ─────────────────────────────────────────────────────────────────

/**
 * A config's `resolve.alias` as an ordered `{ find, replacement }` list, or
 * `{ refusal }`. Object form keeps its key order, as Vite normalizes it.
 */
export function aliasesOf(config, configRel) {
  let alias = config?.resolve?.alias;
  const tables = (Array.isArray(config?.test?.projects) ? config.test.projects : []).filter((p) => p?.resolve).map((p) => p.resolve.alias ?? []);
  if (tables.length > 0) {
    // An inline project inherits no root table, so each spells its own. One
    // that carries none is judged through its siblings': an alias and a package
    // link end at the same source file here.
    const spelled = (table) => JSON.stringify(table, (_, v) => (v instanceof RegExp ? String(v) : v));
    if (alias != null || tables.some((t) => spelled(t) !== spelled(tables[0]))) {
      return { refusal: `${configRel}: its \`test.projects\` entries carry different \`resolve.alias\` tables, or one beside the root's; this gate reads one table per package.` };
    }
    alias = tables[0];
  }
  if (alias == null) return { aliases: [] };
  if (Array.isArray(alias)) return { aliases: alias.map((a) => ({ find: a.find, replacement: a.replacement })) };
  if (typeof alias === 'object') return { aliases: Object.entries(alias).map(([find, replacement]) => ({ find, replacement })) };
  return { refusal: `${configRel}: \`resolve.alias\` is neither a list nor a map.` };
}

/**
 * The `setupFiles` / `globalSetup` a config names (root and `projects`),
 * repo-relative: vitest loads them around every test, through the same alias
 * table, so they are closure roots beside the test itself.
 */
export function setupFilesOf(root, config, pkgDir) {
  const out = [];
  const tests = [config?.test, ...(Array.isArray(config?.test?.projects) ? config.test.projects.map((p) => p?.test) : [])];
  for (const t of tests) {
    for (const key of ['setupFiles', 'globalSetup']) {
      const v = t?.[key];
      for (const f of Array.isArray(v) ? v : v ? [v] : []) {
        if (typeof f !== 'string') continue;
        const rel = toPosix(isAbsolute(f) ? relative(root, f) : join(pkgDir, f));
        if (!out.includes(rel)) out.push(rel);
      }
    }
  }
  return out;
}

/** Load the vitest config of `pkgDir` and return its alias table, or `{ refusal }`. */
export async function loadAliases(root, pkgDir) {
  const name = CONFIG_NAMES.find((n) => existsSync(join(root, pkgDir, n)));
  if (!name) return { aliases: [], config: null };
  const configRel = `${pkgDir}/${name}`;
  try {
    // Through tsx's ESM loader (a config may import an ESM-only module such as
    // `vitest/node`). Vite's own loader bundles the config and defines
    // `__dirname` / `__filename` for it, and most configs here spell their
    // replacements with `__dirname`, which an ESM module does not have: the
    // free identifier is supplied on `globalThis` for the one load, the way
    // Vite supplies it, and restored after. Configs load one at a time.
    const { tsImport } = await import('tsx/esm/api');
    const saved = { dirname: globalThis.__dirname, filename: globalThis.__filename };
    globalThis.__dirname = join(root, pkgDir);
    globalThis.__filename = join(root, configRel);
    let mod;
    try {
      mod = await tsImport(pathToFileURL(join(root, configRel)).href, import.meta.url);
    } finally {
      globalThis.__dirname = saved.dirname;
      globalThis.__filename = saved.filename;
    }
    let config = mod?.default ?? mod;
    if (typeof config === 'function') config = await config({ command: 'serve', mode: 'test' });
    const resolved = await config;
    return { ...aliasesOf(resolved, configRel), config: configRel, setupFiles: setupFilesOf(root, resolved, pkgDir) };
  } catch (err) {
    return { refusal: `${configRel} did not load: ${err?.message ?? err}` };
  }
}

// ── The walk ────────────────────────────────────────────────────────────────

/**
 * The run-time closure of one test: Map of repo-relative file -> the file that
 * first reached it (null for the test itself). Throws on a relative import that
 * resolves to nothing or a workspace target with no source.
 */
export function closureOf(root, testRel, aliases, packages, edgeCache = new Map()) {
  const parent = new Map([[testRel, null]]);
  const queue = [testRel];
  for (let head = 0; head < queue.length; head++) {
    const rel = queue[head];
    if (!edgeCache.has(rel)) edgeCache.set(rel, targetsOf(root, rel, aliases, packages));
    for (const targetRel of edgeCache.get(rel)) {
      if (!parent.has(targetRel)) {
        parent.set(targetRel, rel);
        queue.push(targetRel);
      }
    }
  }
  return parent;
}

/**
 * The workspace files ONE module loads, repo-relative, under one alias table.
 * Cached per table by the caller: the edges of a file do not depend on which
 * test reached it.
 */
function targetsOf(root, rel, aliases, packages) {
  const out = [];
  if (!MODULE_FILE.test(rel)) return out;
  const abs = join(root, rel);
  {
    for (const spec of specifiersOf(readFileSync(abs, 'utf8'), rel)) {
      let target = null;
      if (spec.startsWith('.') || spec.startsWith('/')) {
        const found = resolveFileTarget(resolve(dirname(abs), spec));
        if (!found) throw new Error(`${rel} imports ${JSON.stringify(spec)}, which resolves to no file`);
        target = found;
      } else {
        const aliased = applyAlias(spec, aliases);
        if (aliased != null) {
          const found = resolveFileTarget(resolve(root, aliased));
          if (!found) throw new Error(`${rel} imports ${JSON.stringify(spec)}; the test package's alias sends it to ${aliased}, which is no file`);
          target = found;
        } else {
          const { name, subpath } = splitBare(spec);
          const pkg = packages.get(name);
          if (!pkg) continue; // third-party: the walk ends
          const src = workspaceSource(root, pkg, subpath);
          if (src.unresolved) throw new Error(`${rel} imports ${JSON.stringify(spec)}: ${src.unresolved}`);
          target = join(root, src.rel);
        }
      }
      const targetRel = toPosix(relative(root, target));
      if (targetRel.startsWith('..') || targetRel.includes('/node_modules/')) continue;
      if (!out.includes(targetRel)) out.push(targetRel);
    }
  }
  return out;
}

/** The import chain from the test down to `file`. */
function chainTo(parent, file) {
  const chain = [];
  for (let at = file; at != null; at = parent.get(at)) chain.unshift(at);
  return chain;
}

/**
 * Every live test under `packages/` held to the steps: `missing`, the tests no
 * step selects, and `unset`, the steps that select a test and do not set a URL
 * it reads. A test is live here when it, or a file of its OWN package it loads,
 * reads a live URL: the walk stays inside the package, so `driver-sql`'s
 * matrix, reached through an alias, does not make its consumers live; a
 * `shared` helper (SHARED_HELPERS) counts only for a test named live.
 * `loadedOf` answers the package's `{ aliases, edges }`.
 */
async function heldToSteps(root, steps, packages, loadedOf, urlCache, shared) {
  const missing = [];
  const unset = [];
  for (const [name, pkg] of packages) {
    // A nested manifest's files are that package's own.
    const files = walkFiles(root, pkg.dir).filter((rel) => packageDirOf(root, rel) === pkg.dir);
    if (liveUrlsOf(root, files, urlCache).length === 0) continue;
    const loaded = await loadedOf(pkg.dir);
    if (loaded.refusal) return { refusal: loaded.refusal };
    const serving = steps.filter((s) => s.packages.includes(name));
    for (const rel of files) {
      if (!TEST_FILE.test(rel)) continue;
      const own = new Set([rel]);
      try {
        for (const file of own) {
          if (!loaded.edges.has(file)) loaded.edges.set(file, targetsOf(root, file, loaded.aliases, packages));
          for (const target of loaded.edges.get(file)) if (target.startsWith(`${pkg.dir}/`)) own.add(target);
        }
      } catch (err) {
        return { refusal: `walking ${rel}: ${err?.message ?? err}` };
      }
      const named = LIVE_SUBSTRINGS.some((sub) => rel.includes(sub));
      const urls = liveUrlsOf(root, named ? own : [...own].filter((f) => !shared.includes(f)), urlCache);
      if (urls.length === 0) continue;
      const by = serving.filter((s) => selects(s, rel));
      if (by.length === 0) missing.push(rel);
      for (const s of by) for (const key of urls) if (!s.urls.includes(key)) unset.push({ step: s.name, job: s.job, key, test: rel });
    }
  }
  return { missing, unset };
}

/**
 * The verdict over a tree: per lane its rows, its tests with their closures,
 * and every closure file no row of that lane matches, with the tests reaching
 * it; over all lanes, what `heldToSteps` finds. Async because configs are
 * loaded.
 */
export async function judge(root, source, lanes = LIVE_LANES, shared = SHARED_HELPERS) {
  const read = [];
  for (const lane of lanes) {
    const { refusal, rows, steps } = readLiveRows(source, lane);
    if (refusal) return { refusal };
    read.push({ ...lane, rows, steps });
  }
  const packages = workspacePackages(root);
  const aliasCache = new Map();
  const loadedOf = async (pkgDir) => {
    if (!aliasCache.has(pkgDir)) {
      const loaded = pkgDir ? await loadAliases(root, pkgDir) : { aliases: [], config: null };
      aliasCache.set(pkgDir, { ...loaded, edges: new Map() });
    }
    return aliasCache.get(pkgDir);
  };
  const urlCache = new Map();
  const judged = [];
  for (const lane of read) {
    const verdict = await judgeLane(root, lane, packages, loadedOf, urlCache, lane === read[0]);
    if (verdict.refusal) return { refusal: verdict.refusal };
    judged.push({ ...lane, ...verdict });
  }
  const held = await heldToSteps(root, read.flatMap((lane) => lane.steps), packages, loadedOf, urlCache, shared);
  if (held.refusal) return { refusal: held.refusal };
  return { lanes: judged, missing: held.missing, unset: held.unset };
}

/** One lane's tests with their closures, and the closure files on none of its rows. */
async function judgeLane(root, { job, rows, steps }, packages, loadedOf, urlCache, strays) {
  const tests = [];
  const uncovered = new Map();
  for (const member of candidatesOf(root, steps, packages, strays)) {
    const loaded = await loadedOf(packageDirOf(root, member.test));
    if (loaded.refusal) return { refusal: loaded.refusal };
    let parent;
    try {
      parent = closureOf(root, member.test, loaded.aliases, packages, loaded.edges);
      // A whole-suite candidate is live only if the test itself loads a live
      // cell; the harness (driver-sql's globalSetup reads the URL for every
      // file) does not make a server-free test live.
      if (member.mode === 'suite' && liveUrlsOf(root, parent.keys(), urlCache).length === 0) continue;
      // The config and what it imports decide how every specifier resolves, so
      // they are inputs of the test's verdict too: walked once per package,
      // WITHOUT the alias table (Vite loads its own config unaliased); the
      // setup files it names are walked WITH it, as vitest loads them.
      if (!loaded.harness) {
        loaded.harness = new Map();
        if (loaded.config) {
          for (const [f, from] of closureOf(root, loaded.config, [], packages, (loaded.configEdges = new Map()))) loaded.harness.set(f, from);
        }
        for (const setup of loaded.setupFiles ?? []) {
          for (const [f, from] of closureOf(root, setup, loaded.aliases, packages, loaded.edges)) if (!loaded.harness.has(f)) loaded.harness.set(f, from);
        }
      }
      for (const [f, from] of loaded.harness) if (!parent.has(f)) parent.set(f, from);
    } catch (err) {
      return { refusal: `walking ${member.test}: ${err?.message ?? err}` };
    }
    const files = [...parent.keys()];
    tests.push({ ...member, config: loaded.config, files, parent });
    for (const file of files) {
      if (coveringRow(file, rows)) continue;
      if (!uncovered.has(file)) uncovered.set(file, { file, tests: [], chain: chainTo(parent, file) });
      uncovered.get(file).tests.push(member.test);
    }
  }
  if (tests.length === 0) {
    return { refusal: `the \`${job}\` job's live steps select no test that loads a live cell${strays ? `, and no test carries ${LIVE_SUBSTRINGS.join(' / ')}` : ''}: the gate would judge nothing.` };
  }
  return { tests, uncovered: [...uncovered.values()].sort((a, b) => a.file.localeCompare(b.file)) };
}

// ── Reporting ───────────────────────────────────────────────────────────────

const remedy = ({ job, filter }) =>
  `Add a \`${filter}\` row in ${CI_WORKFLOW} covering each file -- a glob at the grain of what the live\n` +
  'tests load (a directory a test pulls in whole, or the files themselves), with a comment naming the test that\n' +
  `loads it. Without it a merge-queue entry changing only that file skips \`${job}\`, lands, and the live test\n` +
  'goes red first on `main`. `--list` prints every closure and the row covering each file.';

function report(verdict) {
  if (verdict.refusal) {
    console.error(`✗ check-temporal-live-filter: REFUSED -- ${verdict.refusal}`);
    return 1;
  }
  const sizeOf = (lane) => new Set(lane.tests.flatMap((t) => t.files)).size;
  let red = false;
  if (verdict.missing.length > 0) {
    red = true;
    console.error(`✗ check-temporal-live-filter: ${verdict.missing.length} live test(s) no step of ${verdict.lanes.map((l) => `\`${l.job}\``).join(' or ')} selects, so their live cells skip in every CI job:\n`);
    for (const f of verdict.missing) console.error(`  ${f}`);
    console.error(`\nAdd a positional for each to its package's live step in ${CI_WORKFLOW}, or a step for its package.\n`);
  }
  if (verdict.unset.length > 0) {
    red = true;
    console.error(`✗ check-temporal-live-filter: a step does not set a database address its tests read, so those cells skip:\n`);
    const bySetting = new Map();
    for (const u of verdict.unset) {
      const at = `\`${u.job}\`, step ${JSON.stringify(u.step)}: ${u.key}`;
      bySetting.set(at, [...(bySetting.get(at) ?? []), u.test]);
    }
    for (const [at, tests] of bySetting) console.error(`  ${at}\n      read by ${tests.length} test(s), e.g. ${tests[0]}`);
    console.error(`\nSet it in the step's \`env:\` in ${CI_WORKFLOW}.\n`);
  }
  for (const lane of verdict.lanes) {
    if (lane.uncovered.length === 0) continue;
    red = true;
    console.error(
      `✗ check-temporal-live-filter: ${lane.uncovered.length} workspace file(s) a live test of \`${lane.job}\` loads are on no ` +
        `\`${lane.filter}\` row (${lane.tests.length} live test(s), ${sizeOf(lane)} closure file(s)):\n`,
    );
    for (const u of lane.uncovered) {
      console.error(`  ${u.file}`);
      console.error(`      loaded by ${u.tests.length} test(s), e.g. ${u.chain.join(' -> ')}`);
    }
    console.error(`\n${remedy(lane)}`);
  }
  if (red) return 1;
  for (const lane of verdict.lanes) {
    console.log(
      `✓ check-temporal-live-filter: every workspace file the ${lane.tests.length} live test(s) of \`${lane.job}\` load ` +
        `(${sizeOf(lane)} file(s)) is on a \`${lane.filter}\` row of ${CI_WORKFLOW} (${lane.rows.length} row(s)).`,
    );
  }
  console.log('✓ check-temporal-live-filter: every live test under `packages/` is selected by a step that sets each database address it reads.');
  return 0;
}

function list(verdict) {
  if (verdict.refusal) return report(verdict);
  for (const lane of verdict.lanes) {
    console.log(`${lane.job}, scheduled by ${lane.filter}:\n`);
    const byRow = new Map();
    for (const t of lane.tests) {
      console.log(`${t.test}  [${t.mode}${t.step ? ` by step "${t.step}"` : ''}; config ${t.config ?? '(none)'}]`);
      const counts = new Map();
      for (const f of t.files) {
        const row = coveringRow(f, lane.rows) ?? 'UNCOVERED';
        counts.set(row, (counts.get(row) ?? 0) + 1);
        if (!byRow.has(row)) byRow.set(row, new Set());
        byRow.get(row).add(f);
      }
      for (const [row, n] of [...counts].sort()) console.log(`    ${String(n).padStart(5)}  ${row}`);
    }
    console.log('\nUnion of closures, by covering row:');
    for (const [row, files] of [...byRow].sort()) console.log(`  ${String(files.size).padStart(5)}  ${row}`);
    console.log('');
  }
  return report(verdict);
}

function match(source, paths) {
  let unmatched = 0;
  for (const lane of LIVE_LANES) {
    const read = readLiveRows(source, lane);
    if (read.refusal) return report(read);
    for (const p of paths) {
      const row = coveringRow(p, read.rows);
      console.log(`${row ? 'MATCH  ' : 'NO MATCH'}  ${lane.filter}  ${p}${row ? `  <- ${row}` : ''}`);
      if (!row) unmatched += 1;
    }
  }
  return unmatched === 0 ? 0 : 1;
}

// ── Self-test ───────────────────────────────────────────────────────────────

// Set by `selfTest()` only after its verdict prints, and read at the dispatch:
// a `return` above that line would print nothing and exit 0 -- a self-test that
// never finished, reported as one that passed.
let selfTestReachedVerdict = false;

// The roster: battery NAME -> minimum case count. Every assertion is filed under
// the battery most recently opened; the floor requires the opened set to equal
// the declared set, each at or above its count. ⛔ Not one pinned total.
const SELF_TEST_BATTERIES = Object.freeze({
  '(1) the matcher: literal, `*`, `**`, and the refused syntax': 12,
  '(2) reading ci.yml: the rows, the live steps, and every refusal over a subject not read': 12,
  '(3) edges: the parser, not a regex': 8,
  '(4) resolution: relative, alias, workspace dist -> src, third-party': 9,
  '(5) the verdict, end to end over a fixture tree': 10,
  '(6) the real tree': 9,
  '(7) WIRING: the gate and its self-test run in CI': 3,
  '(8) a live test no step runs, or runs without its server': 11,
  '(9) what a config names: setup files and per-project alias tables': 4,
});
// Deleting a battery deletes its own floor, so the roster's size is pinned too.
const SELF_TEST_BATTERY_FLOOR = 9;
const UNATTRIBUTED_BATTERY = '(no battery open)';

async function selfTest() {
  let failed = 0;
  let current = UNATTRIBUTED_BATTERY;
  const seen = new Map();
  const battery = (name) => {
    current = name;
    if (!seen.has(name)) seen.set(name, 0);
    console.log(`\n${name}`);
  };
  const assert = (cond, label) => {
    seen.set(current, (seen.get(current) ?? 0) + 1);
    if (cond) console.log(`  ✓ ${label}`);
    else {
      failed += 1;
      console.error(`  ✗ ${label}`);
    }
  };

  battery('(1) the matcher: literal, `*`, `**`, and the refused syntax');
  const m = (glob, path) => globToRegExp(glob)?.test(path) ?? false;
  assert(m('packages/core/src/a.ts', 'packages/core/src/a.ts'), 'a literal row matches its own path');
  assert(!m('packages/core/src/a.ts', 'packages/core/src/a.tsx'), 'a literal row does not match a longer path');
  assert(m('packages/core/**', 'packages/core/src/deep/a.ts'), '`dir/**` matches any depth below dir');
  assert(!m('packages/core/**', 'packages/core-x/src/a.ts'), '`dir/**` does not match a sibling sharing the prefix');
  assert(m('packages/x/src/**/*live-mysql*', 'packages/x/src/migrations/a.live-mysql.test.ts'), '`**/*sub*` matches a nested file carrying the substring');
  assert(m('packages/x/src/**/*live-mysql*', 'packages/x/src/a.live-mysql.test.ts'), '`**/` matches zero directories');
  assert(!m('packages/x/src/**/*live-mysql*', 'packages/x/src/a.live-postgres.test.ts'), '`**/*sub*` does not match a file without the substring');
  assert(!m('packages/x/src/*.ts', 'packages/x/src/sub/a.ts'), '`*` stays inside one segment');
  assert(m('packages/x/src/*.ts', 'packages/x/src/.hidden.ts'), '`*` matches a dot file (picomatch `dot: true`, as dorny/paths-filter sets it)');
  assert(m('packages/a.b/c.ts', 'packages/a.b/c.ts') && !m('packages/a.b/c.ts', 'packages/aXb/c.ts'), 'a `.` is literal, not a regex wildcard');
  assert(['a/{b,c}/**', 'a/!(b)/**', 'a/?.ts', 'a/[ab].ts', 'a/@(b)/c', 'a/+(b)'].every((g) => globToRegExp(g) === null), 'every picomatch syntax outside the subset is REFUSED, never guessed');
  assert(globToRegExp('') === null && globToRegExp(7) === null, 'an empty or non-string row is refused');

  battery('(2) reading ci.yml: the rows, the live steps, and every refusal over a subject not read');
  const SUITE_STEP = ['      - name: suite', '        env:', '          OS_TEST_POSTGRES_URL: postgres://x', '        run: |', '          pnpm \\', '            --filter @objectstack/types \\', '            test'];
  const SELECT_STEP = ['      - name: selected', '        env:', '          OS_TEST_MYSQL_URL: mysql://x', '        run: pnpm --filter @objectstack/core exec vitest run --project local live-postgres live-mysql'];
  const LANE = LIVE_LANES.slice(0, 1);
  const ci = ({ rows = ["- 'packages/a/**'"], uses = 'dorny/paths-filter@v4', ifLine = "${{ needs.filter.outputs.temporal_live != 'false' }}", job = true, filterName = 'temporal_live', steps = [...SUITE_STEP, ...SELECT_STEP] } = {}) =>
    [
      'jobs:',
      '  filter:',
      '    steps:',
      `      - uses: ${uses}`,
      '        with:',
      '          filters: |',
      `            ${filterName}:`,
      ...rows.map((r) => `              ${r}`),
      ...(job ? [`  ${LIVE_LANES[0].job}:`, `    if: ${ifLine}`, '    steps:', '      - name: no url', '        run: pnpm --filter @objectstack/formula test', ...steps] : []),
      '',
    ].join('\n');
  const okRead = readLiveRows(ci());
  assert(!okRead.refusal && okRead.rows.length === 1 && okRead.rows[0].glob === 'packages/a/**', 'a well-formed ci.yml yields its rows');
  assert(
    okRead.steps?.length === 2 && okRead.steps[0].packages.join() === '@objectstack/types' && okRead.steps[0].positionals === null,
    'a step handing a live URL to a whole `test` run of one filtered package (continued lines) is a whole-suite live step; a step with no URL is not one',
  );
  assert(
    okRead.steps?.[1]?.packages.join() === '@objectstack/core' && okRead.steps[1].positionals?.join() === 'live-postgres,live-mysql',
    '`exec vitest run` positionals are read as the selectors, an option value (`--project local`) is not',
  );
  assert(/YAML/.test(readLiveRows('jobs: [unclosed').refusal ?? ''), 'unparseable YAML ⇒ REFUSAL');
  assert(/paths-filter/.test(readLiveRows(ci({ uses: 'actions/checkout@v7' })).refusal ?? ''), 'no paths-filter step ⇒ REFUSAL');
  assert(/temporal_live/.test(readLiveRows(ci({ filterName: 'other' })).refusal ?? ''), 'no `temporal_live` list ⇒ REFUSAL');
  assert(/no `temporal-conformance-drivers` job/.test(readLiveRows(ci({ job: false })).refusal ?? ''), 'the job gone ⇒ REFUSAL');
  assert(/no longer reads/.test(readLiveRows(ci({ ifLine: "${{ needs.filter.outputs.core != 'false' }}" })).refusal ?? ''), 'the job no longer reading the output ⇒ REFUSAL');
  assert(/outside the literal/.test(readLiveRows(ci({ rows: ["- 'packages/{a,b}/**'"] })).refusal ?? ''), 'a row in unread syntax ⇒ REFUSAL naming it');
  assert(/declares no/.test(readLiveRows(ci({ rows: ['- 7'] })).refusal ?? ''), 'a non-string row ⇒ REFUSAL');
  assert(/nothing is live/.test(readLiveRows(ci({ steps: [] })).refusal ?? ''), 'a job with no step handing a test run a live URL ⇒ REFUSAL');
  assert(
    /neither/.test(readLiveRows(ci({ steps: ['      - name: odd', '        env:', '          OS_TEST_POSTGRES_URL: x', '        run: pnpm --filter @objectstack/spec lint'] })).refusal ?? ''),
    'a live step whose run this gate cannot read ⇒ REFUSAL, never skipped',
  );

  battery('(3) edges: the parser, not a regex');
  const edges = (src, name) => runtimeSpecifiers(src, name);
  assert(edges("import { a } from './a.js';\nexport * from './b';").join() === './a.js,./b', 'static import and export-from are edges');
  assert(edges("import type { A } from './t.js';\nexport type { B } from './u.js';").length === 0, '`import type` / `export type` are erased and load nothing');
  assert(edges("const s = \"import { x } from './fixture.js'\";\n// import { y } from './c.js'").length === 0, 'an import inside a string or a comment is not an edge');
  assert(edges("async function f() { await import('./lazy.js'); }").join() === './lazy.js', 'a dynamic import inside a function body is an edge');
  assert(edges("const m = require('./cjs.cjs');", 'x.cjs').join() === './cjs.cjs', 'a `require()` call is an edge');
  assert(edges("const a = await vi.importActual('@objectstack/core');").join() === '@objectstack/core', '`vi.importActual()` is an edge');
  assert(edges('const n = "./x"; await import(n);').length === 0, 'a non-literal import() is not followed (a stated bound)');
  assert(edges("import x = require('./eq');").join() === './eq', '`import x = require()` is an edge');

  battery('(4) resolution: relative, alias, workspace dist -> src, third-party');
  assert(applyAlias('@objectstack/core', [{ find: '@objectstack/core', replacement: '/r/core/src/index.ts' }]) === '/r/core/src/index.ts', 'a string `find` matches the specifier itself');
  assert(applyAlias('@objectstack/core/logger', [{ find: '@objectstack/core', replacement: '/r/i.ts' }]) === '/r/i.ts/logger', 'a string `find` matches a `find/` prefix (and mangles a file replacement -- what Vite does)');
  assert(applyAlias('@objectstack/core-x', [{ find: '@objectstack/core', replacement: '/r/i.ts' }]) === null, 'a string `find` does not match a longer package name');
  assert(applyAlias('@objectstack/spec/data', [{ find: /^@objectstack\/spec\/([a-z-]+)$/, replacement: '/r/spec/src/$1/index.ts' }]) === '/r/spec/src/data/index.ts', 'a RegExp `find` replaces with its back-reference');
  assert(
    applyAlias('@objectstack/core', [{ find: /^@objectstack\/core$/, replacement: '/first' }, { find: '@objectstack/core', replacement: '/second' }]) === '/first',
    'the first matching entry wins',
  );
  const fx = mkdtempSync(join(tmpdir(), 'temporal-live-filter-'));
  const put = (rel, text) => {
    mkdirSync(dirname(join(fx, rel)), { recursive: true });
    writeFileSync(join(fx, rel), text);
  };
  try {
    put('packages/lib/package.json', JSON.stringify({ name: '@objectstack/lib', exports: { '.': { import: { default: './dist/index.js' } }, './sub': { import: './dist/sub.js' } } }));
    put('packages/lib/src/index.ts', 'export const lib = 1;\n');
    put('packages/lib/src/sub/index.ts', 'export const sub = 1;\n');
    put('packages/bare/package.json', JSON.stringify({ name: '@objectstack/bare', exports: { '.': './dist/gone.js' } }));
    const pkgs = workspacePackages(fx);
    assert(workspaceSource(fx, pkgs.get('@objectstack/lib'), '.').rel === 'packages/lib/src/index.ts', 'a `dist/index.js` export maps to the `src/index.ts` it is built from');
    assert(workspaceSource(fx, pkgs.get('@objectstack/lib'), './sub').rel === 'packages/lib/src/sub/index.ts', 'a subpath export maps to its source, `/index.ts` included');
    assert(/no source/.test(workspaceSource(fx, pkgs.get('@objectstack/bare'), '.').unresolved ?? ''), 'a `dist/` target with no source is UNRESOLVED, never skipped');
    put('packages/lib/src/rel.ts', "import { lib } from './index.js';\nimport 'pg';\n");
    const walked = closureOf(fx, 'packages/lib/src/rel.ts', [], pkgs);
    assert(walked.has('packages/lib/src/index.ts') && walked.size === 2, 'a `.js` relative specifier resolves to its `.ts` source; a third-party one ends the walk');

    battery('(5) the verdict, end to end over a fixture tree');
    // `live`: selected by the step's positionals; its config aliases `lib` to source.
    put('packages/live/package.json', JSON.stringify({ name: '@objectstack/core' }));
    put(
      'packages/live/vitest.config.mjs',
      "import path from 'node:path';\nexport default { resolve: { alias: [{ find: /^@objectstack\\/lib$/, replacement: path.resolve(import.meta.dirname, '../lib/src/index.ts') }] } };\n",
    );
    put('packages/live/src/a.live-postgres.test.ts', "import { lib } from '@objectstack/lib';\nimport { sub } from '@objectstack/lib/sub';\nimport { h } from './helper.js';\n");
    put('packages/live/src/helper.ts', 'export const h = 1;\n');
    put('packages/live/src/unit.test.ts', "import { h } from './helper.js';\n");
    // `suite`: run whole; only the test whose closure reads a live URL is live.
    put('packages/suite/package.json', JSON.stringify({ name: '@objectstack/types' }));
    put('packages/suite/src/kit.ts', "import { sub } from '@objectstack/lib/sub';\nexport const url = process.env.OS_TEST_POSTGRES_URL;\n");
    put('packages/suite/src/cell.test.ts', "import { url } from './kit.js';\n");
    put('packages/suite/src/pure.test.ts', "import { lib } from '@objectstack/lib';\n");
    const tree = async (rows) => {
      const { refusal, lanes } = await judge(fx, ci({ rows: rows.map((r) => `- '${r}'`) }), LANE);
      return { refusal, ...lanes?.[0] };
    };
    const full = await tree(['packages/live/**', 'packages/suite/**', 'packages/lib/src/**']);
    assert(!full.refusal && full.uncovered.length === 0, 'every closure file on a row ⇒ GREEN');
    const aliased = full.tests.find((t) => t.test.endsWith('a.live-postgres.test.ts'));
    assert(aliased?.files.includes('packages/lib/src/index.ts'), 'the vitest alias is LOADED from the config and followed into the dependency source');
    assert(aliased?.files.includes('packages/lib/src/sub/index.ts'), 'an unaliased workspace subpath is followed through `dist/` to its source');
    assert(aliased?.files.includes('packages/live/vitest.config.mjs'), 'the vitest config is part of every closure of its package');
    const names = (full.tests ?? []).map((t) => t.test).sort().join();
    assert(
      names === 'packages/live/src/a.live-postgres.test.ts,packages/suite/src/cell.test.ts',
      'the population: the positional-selected file and the whole-suite file reading a live URL -- not the unselected unit test, not the server-free suite test',
    );
    const gap = await tree(['packages/live/**', 'packages/suite/**', 'packages/lib/src/sub/**']);
    assert(gap.uncovered.map((u) => u.file).join() === 'packages/lib/src/index.ts', 'the source a live test loads from ANOTHER package, on no row ⇒ RED naming exactly that file');
    assert(gap.uncovered[0]?.chain.join(' -> ') === 'packages/live/src/a.live-postgres.test.ts -> packages/lib/src/index.ts', 'the finding carries the import chain that reaches it');
    put('packages/stray/package.json', JSON.stringify({ name: '@objectstack/stray' }));
    put('packages/stray/src/b.live-mysql.test.ts', 'export {};\n');
    const stray = await tree(['packages/live/**', 'packages/suite/**', 'packages/lib/src/**']);
    assert(stray.uncovered.map((u) => u.file).join() === 'packages/stray/src/b.live-mysql.test.ts', 'a live-substring test outside every step is still judged, and reds when no row lists it');
    rmSync(join(fx, 'packages/stray'), { recursive: true, force: true });
    put('packages/live/src/broken.live-mysql.test.ts', "import './missing.js';\n");
    assert(/resolves to no file/.test((await tree(['packages/**'])).refusal ?? ''), 'a relative import resolving to nothing ⇒ REFUSAL, never a short closure');
    rmSync(join(fx, 'packages/live/src/broken.live-mysql.test.ts'));
    const empty = mkdtempSync(join(tmpdir(), 'temporal-live-empty-'));
    try {
      assert(/judge nothing/.test((await judge(empty, ci(), LANE)).refusal ?? ''), 'an empty population ⇒ REFUSAL, never a clean zero');
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }

    battery('(8) a live test no step runs, or runs without its server');
    const held = (steps, shared = []) => judge(fx, ci({ rows: ["- 'packages/**'"], ...(steps && { steps }) }), LANE, shared);
    const none = await held();
    assert(!none.refusal && none.missing.length === 0 && none.unset.length === 0, 'every live test selected, each URL set ⇒ GREEN; the server-free unit test is not a finding');
    put('packages/live/src/cell.test.ts', "const url = process.env.OS_TEST_MYSQL_URL;\n");
    assert((await held()).missing.join() === 'packages/live/src/cell.test.ts', 'a test reading a live URL that no positional matches ⇒ RED naming it');
    put('packages/live/src/cell.test.ts', "import { url } from './kit.js';\n");
    put('packages/live/src/kit.ts', 'export const url = process.env.OS_TEST_POSTGRES_URL;\n');
    assert((await held()).missing.join() === 'packages/live/src/cell.test.ts', 'the URL read by a helper of the same package ⇒ RED too');
    assert((await held(undefined, ['packages/live/src/kit.ts'])).missing.length === 0, '…unless the helper is a declared shared one and the test is not named live');
    put('packages/live/src/cell.test.ts', "import { url } from './kit.js';\nconst own = process.env.OS_TEST_MYSQL_URL;\n");
    assert((await held(undefined, ['packages/live/src/kit.ts'])).missing.length === 1, 'a shared helper excuses no URL the test reads itself');
    rmSync(join(fx, 'packages/live/src/cell.test.ts'));
    put('packages/lib/src/index.ts', 'export const lib = process.env.OS_TEST_POSTGRES_URL;\n');
    put('packages/live/src/consumer.test.ts', "import { lib } from '@objectstack/lib';\n");
    assert((await held()).missing.length === 0, 'the URL read only in ANOTHER package does not make a test live');
    put('packages/fresh/package.json', JSON.stringify({ name: '@objectstack/fresh' }));
    put('packages/fresh/src/new.test.ts', 'const url = process.env.OS_TEST_POSTGRES_URL;\n');
    assert((await held()).missing.join() === 'packages/fresh/src/new.test.ts', 'a live test in a package no step names ⇒ RED, with no list to join first');
    rmSync(join(fx, 'packages/fresh'), { recursive: true, force: true });
    const unset = async (steps) => (await held(steps)).unset.map((u) => `${u.step}:${u.key}:${u.test}`).join();
    put('packages/live/src/a.live-postgres.test.ts', 'const urls = [process.env.OS_TEST_POSTGRES_URL, process.env.OS_TEST_MYSQL_URL];\n');
    assert((await unset()) === 'selected:OS_TEST_POSTGRES_URL:packages/live/src/a.live-postgres.test.ts', "a step that lost one of two URLs its test reads ⇒ RED naming the step, the variable and the test");
    const withPg = (value) => [...SUITE_STEP, ...SELECT_STEP.slice(0, 2), `          OS_TEST_POSTGRES_URL: ${value}`, ...SELECT_STEP.slice(2)];
    assert((await unset(withPg("''"))).startsWith('selected:OS_TEST_POSTGRES_URL:'), 'a URL set to an empty value is not set');
    assert((await unset(withPg('postgres://x'))) === '', 'both set ⇒ GREEN');
    put('packages/suite/src/kit.ts', 'export const url = process.env.OS_TEST_MYSQL_URL;\n');
    assert((await unset(withPg('postgres://x'))) === 'suite:OS_TEST_MYSQL_URL:packages/suite/src/cell.test.ts', 'a whole-suite step is held to the URLs its live tests read');

    battery('(9) what a config names: setup files and per-project alias tables');
    assert(setupFilesOf('/r', { test: { globalSetup: '/r/packages/a/test/g.ts', setupFiles: ['./s.ts'] } }, 'packages/a').sort().join() === 'packages/a/s.ts,packages/a/test/g.ts', 'an absolute setup path and a relative one both come out repo-relative');
    const project = (alias) => ({ test: { name: 'p' }, ...(alias && { resolve: { alias } }) });
    const table = [{ find: /^x$/, replacement: '/x' }];
    assert(aliasesOf({ test: { projects: [project(table), project([{ find: /^x$/, replacement: '/x' }]), project()] } }, 'c').aliases?.length === 1, 'projects that spell one table, and one that spells none ⇒ that table');
    assert(/different/.test(aliasesOf({ test: { projects: [project(table), project([{ find: /^y$/, replacement: '/x' }])] } }, 'c').refusal ?? ''), 'projects that spell different tables ⇒ REFUSAL');
    assert(/different/.test(aliasesOf({ resolve: { alias: table }, test: { projects: [project(table)] } }, 'c').refusal ?? ''), "a project's table beside the root's ⇒ REFUSAL");
  } finally {
    rmSync(fx, { recursive: true, force: true });
  }

  battery('(6) the real tree');
  assert(ROOT_DIR_WATCH_HINTS.length === 1 && ROOT_DIR_WATCH_HINTS[0] === `${POPULATION_ROOT}/**`, 'the dispatch-gates declaration names exactly the subtree the population is walked from');
  const realSource = readFileSync(join(REPO_ROOT, CI_WORKFLOW), 'utf8');
  const real = await judge(REPO_ROOT, realSource);
  assert(!real.refusal, `the checked-in ${CI_WORKFLOW} is read without refusal${real.refusal ? ` -- ${real.refusal}` : ''}`);
  const [conformance, packagesLeg, others] = real.lanes ?? [];
  const tests = conformance?.tests ?? [];
  assert(tests.filter((t) => LIVE_SUBSTRINGS.some((s) => t.test.includes(s))).length >= 10, 'the population holds the live-postgres / live-mysql files (at least ten)');
  const mount = tests.find((t) => t.test.endsWith('knowledge-pgvector/src/__tests__/capability-mount.live-postgres.test.ts'));
  assert(mount?.files.includes('packages/core/src/capability-composition.ts'), 'the closure of capability-mount.live-postgres reaches packages/core/src/capability-composition.ts (the file whose skip turned main red)');
  assert(
    coveringRow('packages/core/src/capability-composition.ts', conformance?.rows ?? []) !== null,
    'a change to packages/core/src/capability-composition.ts alone matches a `temporal_live` row',
  );
  assert(SHARED_HELPERS.every((f) => existsSync(join(REPO_ROOT, f)) && liveUrlsOf(REPO_ROOT, [f], new Map()).length > 0), 'every SHARED_HELPERS row is a file that still reads a live URL');
  assert((packagesLeg?.tests ?? []).length >= 40, 'the second lane is read too, and selects its live tests (at least forty)');
  assert((others?.tests ?? []).length >= 60, 'and so is the third (at least sixty)');
  const oneLineLess = realSource.replace(/(- name: Run the REST live cells\n {8}env:\n.*\n) {10}OS_TEST_MYSQL_URL: .*\n/, '$1');
  const lost = oneLineLess === realSource ? {} : await judge(REPO_ROOT, oneLineLess);
  assert((lost.unset ?? []).length > 0 && lost.unset.every((u) => u.step === 'Run the REST live cells' && u.key === 'OS_TEST_MYSQL_URL'), "deleting the MySQL line of the REST step's `env:` ⇒ RED naming that step and variable");

  battery('(7) WIRING: the gate and its self-test run in CI');
  const wired = parse(realSource);
  const buildSteps = Array.isArray(wired?.jobs?.['build-core']?.steps) ? wired.jobs['build-core'].steps : [];
  assert(
    buildSteps.some((s) => s?.run === 'node scripts/check-temporal-live-filter.mjs --self-test && node scripts/check-temporal-live-filter.mjs'),
    'Build Core runs the self-test, then the gate, in one step',
  );
  const coreRows = (() => {
    try {
      return parse(wired.jobs.filter.steps.find((s) => String(s?.uses ?? '').startsWith('dorny/paths-filter')).with.filters).core ?? [];
    } catch {
      return [];
    }
  })();
  assert(coreRows.includes('scripts/check-temporal-live-filter.mjs'), 'a `core` row starts Build Core on a change to the gate itself');
  const listAt = realSource.search(new RegExp(`\\n {12}${LIVE_LANES[0].filter}:\\n`));
  assert(listAt > 0 && /check-temporal-live-filter\.mjs/.test(realSource.slice(Math.max(0, listAt - 3000), listAt)), `${CI_WORKFLOW} names this gate in the comment above the first list it holds`);

  // ── The floor: every declared battery ran, at or above its count ──────
  const declared = Object.keys(SELF_TEST_BATTERIES);
  const floor = (message) => {
    failed += 1;
    console.error(`✗ self-test floor: ${message}`);
  };
  if (declared.length < SELF_TEST_BATTERY_FLOOR) floor(`SELF_TEST_BATTERIES declares ${declared.length} batteries, below the pinned ${SELF_TEST_BATTERY_FLOOR}.`);
  for (const [name, count] of seen) if (!declared.includes(name)) floor(`battery "${name}" registered ${count} case(s) but is not declared.`);
  for (const name of declared) {
    const count = seen.get(name) ?? 0;
    if (count < SELF_TEST_BATTERIES[name]) {
      floor(count === 0 ? `battery "${name}" DID NOT RUN (${SELF_TEST_BATTERIES[name]} pinned).` : `battery "${name}" ran ${count} case(s), below its floor of ${SELF_TEST_BATTERIES[name]}.`);
    }
  }
  if (failed > 0) {
    console.error(`\n✗ check-temporal-live-filter self-test: ${failed} failure(s) (cases and floor).`);
    process.exitCode = 1;
    return;
  }
  const total = [...seen.values()].reduce((a, b) => a + b, 0);
  console.log(`\n✓ check-temporal-live-filter self-test: ${total} case(s) across ${declared.length} batteries hold.`);
  selfTestReachedVerdict = true;
}

// ── Dispatch ────────────────────────────────────────────────────────────────

async function main(argv) {
  if (argv.includes('--self-test')) {
    await selfTest();
    if (process.exitCode) return process.exitCode;
    if (!selfTestReachedVerdict) {
      console.error('\n✗ check-temporal-live-filter self-test: selfTest() returned without reaching its verdict; exiting 0 would report a self-test that never finished as one that passed.');
      return 1;
    }
    return 0;
  }
  let source;
  try {
    source = readFileSync(join(REPO_ROOT, CI_WORKFLOW), 'utf8');
  } catch (err) {
    return report({ refusal: `${CI_WORKFLOW} could not be read: ${err?.message ?? err}` });
  }
  const at = argv.indexOf('--match');
  if (at !== -1) return match(source, argv.slice(at + 1));
  const verdict = await judge(REPO_ROOT, source);
  return argv.includes('--list') ? list(verdict) : report(verdict);
}

if (isEntrypoint(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
