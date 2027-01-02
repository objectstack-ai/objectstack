#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * check-undeclared-type-imports — every typings file our code reaches must find
 * what it imports through its own package's links, never only through pnpm's
 * hidden hoist (#37068, the durable guard for #37015).
 *
 *   node scripts/check-undeclared-type-imports.mjs
 *   node scripts/check-undeclared-type-imports.mjs --self-test
 *
 * ## The failure it prevents
 *
 * A library ships a `.d.ts` that imports a package it neither depends on nor
 * peers. In pnpm's layout that import resolves only because pnpm also links
 * every package of the store into `node_modules/.pnpm/node_modules`, the hidden
 * hoist. An install without that directory leaves the import unresolved;
 * `skipLibCheck` hides the error inside the library, its types degrade to `any`
 * or `{}`, and a build stops in one of OUR files, far from the cause. CI
 * installs with the hoist, so CI stays green. `packageExtensions` in
 * `pnpm-workspace.yaml` is the repair, and this check says when a line is missing.
 *
 * ## How it reads
 *
 * 1. Seeds: every package specifier in a tracked TypeScript file, resolved from
 *    the workspace package that holds the file.
 * 2. From there it follows the imports of each `.d.ts`, so a library's own test
 *    or config typings, which no program of ours loads, are never judged.
 * 3. Each import is resolved by TypeScript twice, with the hidden hoist and
 *    without it. Resolved with and not without = a finding.
 *
 * An import that resolves under NEITHER setting (an optional peer nobody
 * installed) is not a finding: every machine reads it the same way.
 *
 * It reads the installed tree, so it needs `pnpm install` with the hoist on. An
 * install without the hoist has nothing to compare: exit 3, never a pass.
 *
 * Exit: 0 clean · 1 findings · 3 prerequisite not met.
 *
 * dispatch-gates: no-path-population -- reads the installed store, which the manifests and the lockfile decide, and imports of every tracked TypeScript file
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXIT_FINDINGS, EXIT_PREREQUISITE_NOT_MET, packageNameOf, requireDefaultExport } from './import-prerequisite.mjs';
import { isEntrypoint } from './invoked-as.mjs';

const ts = await requireDefaultExport('typescript', () => import('typescript'), import.meta.url);

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HIDDEN_HOIST = join('node_modules', '.pnpm', 'node_modules');
const BUILTINS = new Set(builtinModules);

/**
 * The imports that stood on `main` when this check landed: importing package →
 * imported packages. Shrink-only. ⛔ Never add a line to get a pass: declare the
 * missing package under `packageExtensions` instead. A line that no longer
 * matches anything is reported, not failed, because an unrelated dependency
 * update is what usually retires one; delete it then.
 */
const KNOWN = Object.freeze({
  '@ai-sdk/provider': ['json-schema'],
  '@maplibre/vt-pbf': ['@maplibre/geojson-vt'],
  '@mdx-js/mdx': ['mdast'],
  '@testing-library/jest-dom': ['aria-query'],
  '@tiptap/extension-list': ['prosemirror-model'],
  'express-rate-limit': ['express'],
  mermaid: ['@iconify/types', 'd3-selection', 'type-fest'],
  'micromark-util-events-to-acorn': ['acorn'],
  'pg-connection-string': ['pg'],
  'playwright-core': ['zod'],
  'prosemirror-markdown': ['markdown-it'],
  recharts: ['redux'],
  'remark-github-blockquote-alert': ['mdast', 'unified'],
  'remark-mdx': ['unified'],
  streamdown: ['hast', 'shiki'],
  'vite-plugin-compression2': ['vite'],
});

const isPackageSpecifier = (s) => !/^[./#]/.test(s) && !s.startsWith('node:') && !BUILTINS.has(s);

/** The package whose directory holds `file`. The hoist answers store files only, so a file of ours never asks. */
const owningPackage = (file) => packageNameOf(file.slice(file.lastIndexOf('/node_modules/') + '/node_modules/'.length));

function memo(read) {
  const seen = new Map();
  return (path) => {
    if (!seen.has(path)) seen.set(path, read(path));
    return seen.get(path);
  };
}

/** TypeScript's own resolution, with the hidden hoist visible or hidden. Types only: a `.js` answer is no answer. */
function makeResolver(root) {
  const hoist = join(root, HIDDEN_HOIST);
  const fileExists = memo(ts.sys.fileExists);
  const directoryExists = memo(ts.sys.directoryExists);
  const options = { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, typeRoots: [] };
  const host = (withHoist) => {
    const hidden = (p) => !withHoist && (p === hoist || p.startsWith(`${hoist}/`));
    return {
      fileExists: (p) => !hidden(p) && fileExists(p),
      directoryExists: (p) => !hidden(p) && directoryExists(p),
      readFile: (p) => (hidden(p) ? undefined : ts.sys.readFile(p)),
      realpath: (p) => realpathSync(p),
    };
  };
  const hosts = { hoisted: host(true), own: host(false) };
  return (setting, specifier, from, isTypeReference) => {
    const found = isTypeReference
      ? ts.resolveTypeReferenceDirective(specifier, from, options, hosts[setting]).resolvedTypeReferenceDirective
      : ts.resolveModuleName(specifier, from, options, hosts[setting]).resolvedModule;
    return found && /\.[cm]?tsx?$/.test(found.resolvedFileName) ? found.resolvedFileName : undefined;
  };
}

function importsOf(file) {
  const info = ts.preProcessFile(readFileSync(file, 'utf8'), true, true);
  return [
    ...info.importedFiles.map((r) => ({ specifier: r.fileName, isTypeReference: false })),
    ...info.typeReferenceDirectives.map((r) => ({ specifier: r.fileName, isTypeReference: true })),
    ...info.referencedFiles.map((r) => ({ specifier: `./${r.fileName}`, isTypeReference: false })),
  ];
}

/**
 * Follow the typings reachable from `seeds` ({ specifier, from }) and return
 * every import that resolves with the hidden hoist and not without it.
 */
export function scan(root, seeds) {
  const resolveFrom = makeResolver(root);
  const findings = new Map();
  const queue = [];
  const queued = new Set();
  const asked = new Set();
  const visit = (specifier, isTypeReference, from, seed) => {
    const question = `${dirname(from)}|${isTypeReference}|${specifier}`;
    if (asked.has(question)) return;
    asked.add(question);
    let target = resolveFrom('own', specifier, from, isTypeReference);
    if (!target && isPackageSpecifier(specifier)) {
      target = resolveFrom('hoisted', specifier, from, isTypeReference);
      if (target) {
        const importer = owningPackage(from);
        const imported = packageNameOf(specifier);
        const key = `${importer} ${imported}`;
        if (!findings.has(key)) {
          findings.set(key, { importer, imported, provider: owningPackage(target), typings: relative(root, from), seed });
        }
      }
    }
    if (target?.includes('/node_modules/') && !queued.has(target)) {
      queued.add(target);
      queue.push({ file: target, seed });
    }
  };
  for (const { specifier, from } of seeds) visit(specifier, false, from, relative(root, from));
  for (let i = 0; i < queue.length; i += 1) {
    const { file, seed } = queue[i];
    for (const { specifier, isTypeReference } of importsOf(file)) {
      if (specifier.startsWith('node:') || BUILTINS.has(specifier)) continue;
      visit(specifier, isTypeReference, file, seed);
    }
  }
  return { findings: [...findings.values()], typingsRead: queue.length };
}

/** Split findings into the ones to refuse and the KNOWN lines nothing matches any more. */
export function judge(findings, known) {
  const isKnown = (f) => known[f.importer]?.includes(f.imported) ?? false;
  const stale = Object.entries(known).flatMap(([importer, names]) =>
    names.filter((n) => !findings.some((f) => f.importer === importer && f.imported === n)).map((n) => `${importer} → ${n}`));
  return { refused: findings.filter((f) => !isKnown(f)), stale };
}

/**
 * One seed per workspace package and specifier. `git grep` instead of a parse of
 * every source file: it is ten times faster, and a specifier it lifts out of a
 * comment or a string can only add a library to the walk.
 */
function workspaceSeeds(root) {
  const pattern = '(from|import|require|types=)[ (]*[\'"][^\'" ./#][^\'" ]*[\'"]';
  const out = execFileSync('git', ['grep', '-oE', pattern, '--', '*.ts', '*.tsx', '*.mts', '*.cts'], {
    cwd: root, encoding: 'utf8', maxBuffer: 1 << 28,
  });
  const packageDir = memo((dir) => (dir === '.' || existsSync(join(root, dir, 'package.json')) ? dir : packageDir(dirname(dir))));
  const seeds = new Map();
  for (const line of out.split('\n')) {
    const match = /^(.+?):(?:from|import|require|types=)[ (]*['"]([^'"]+)['"]$/.exec(line);
    if (!match || !isPackageSpecifier(match[2])) continue;
    const key = `${packageDir(dirname(match[1]))}|${match[2]}`;
    if (!seeds.has(key)) seeds.set(key, { specifier: match[2], from: join(root, match[1]) });
  }
  return [...seeds.values()];
}

function main() {
  if (!existsSync(join(ROOT, HIDDEN_HOIST))) {
    console.error(
      `✗ check-undeclared-type-imports: PREREQUISITE NOT MET — ${HIDDEN_HOIST} does not exist.\n` +
        '  This check compares resolution with and without pnpm\'s hidden hoist, so it needs an\n' +
        '  install that has one: run `pnpm install` without `hoist=false`. NOTHING WAS MEASURED.');
    process.exit(EXIT_PREREQUISITE_NOT_MET);
  }
  const seeds = workspaceSeeds(ROOT);
  const { findings, typingsRead } = scan(ROOT, seeds);
  const { refused, stale } = judge(findings, KNOWN);
  for (const line of stale) {
    console.log(`note: the KNOWN line "${line}" matches nothing any more; delete it from scripts/check-undeclared-type-imports.mjs.`);
  }
  if (refused.length > 0) {
    console.error(`✗ check-undeclared-type-imports: ${refused.length} import(s) in typings our code reaches resolve only through pnpm's hidden hoist.\n`);
    for (const f of refused) {
      console.error(
        `  ${f.importer} imports '${f.imported}' and declares no package that types it\n` +
          `    typings:     ${f.typings}\n` +
          `    reached by:  ${f.seed}\n` +
          `    declare it:  '${f.importer}': { peerDependencies: { '${f.provider}': '*' } }\n`);
    }
    console.error(
      'On an install without the hoist these types degrade to `any` or `{}`, and a build fails in a file\n' +
        'that has nothing to do with the cause. Add the line(s) above under `packageExtensions` in\n' +
        'pnpm-workspace.yaml, run `pnpm install`, and commit the lockfile with them.');
    process.exit(EXIT_FINDINGS);
  }
  console.log(
    `✓ check-undeclared-type-imports: ${typingsRead} typings file(s) reached from ${seeds.length} import(s) of our code; ` +
      `no new import resolves only through pnpm's hidden hoist (${findings.length} known).`);
}

// ---------------------------------------------------------------------------
// Self-test — a real store layout on disk, so TypeScript's own resolution runs.
// ---------------------------------------------------------------------------

let selfTestReachedVerdict = false;

const SELF_TEST_BATTERIES = Object.freeze({
  'an undeclared type import that only the hoist answers is found': 1,
  'the same import, declared, is not': 1,
  'an import nothing answers is not': 1,
  'typings our code does not reach are not read': 1,
  'a library behind another library is read': 1,
  'a known import passes, a new one does not, a stale line is named': 3,
});
const SELF_TEST_BATTERY_FLOOR = 6;

function selfTest() {
  const registered = new Map();
  const failures = [];
  const check = (battery, ok, detail) => {
    registered.set(battery, (registered.get(battery) ?? 0) + 1);
    if (!ok) failures.push(`${battery}${detail ? ` — ${detail}` : ''}`);
  };

  const root = realpathSync(mkdtempSync(join(tmpdir(), 'undeclared-type-imports-')));
  try {
    const store = join(root, 'node_modules/.pnpm');
    const link = (target, at) => {
      mkdirSync(dirname(at), { recursive: true });
      symlinkSync(target, at, 'dir');
    };
    /** A store package with its typings, hoisted, and linked to what it declares. */
    const add = (name, files, declares = []) => {
      const home = join(store, `${name.replace('/', '+')}@1.0.0/node_modules`);
      mkdirSync(join(home, name), { recursive: true });
      writeFileSync(join(home, name, 'package.json'), JSON.stringify({ name, version: '1.0.0', main: 'index.js' }));
      for (const [file, text] of Object.entries(files)) writeFileSync(join(home, name, file), text);
      link(join(home, name), join(store, 'node_modules', name));
      for (const dep of declares) link(join(store, `${dep.replace('/', '+')}@1.0.0/node_modules`, dep), join(home, dep));
    };
    const react = "import { Context } from 'react';\nexport declare const C: Context;\n";
    add('react', { 'index.js': '' });
    add('@types/react', { 'index.d.ts': 'export interface Context {}\n' });
    add('bare', { 'index.d.ts': react }, ['react']);
    add('declared', { 'index.d.ts': react }, ['react', '@types/react']);
    add('optional', { 'index.d.ts': "import 'nobody-installed-this';\nexport {};\n" });
    add('partly', { 'index.d.ts': 'export {};\n', 'vitest.config.d.ts': react }, ['react']);
    add('inner', { 'index.d.ts': "import 'types-only';\nexport {};\n" });
    add('types-only', { 'index.d.ts': 'export {};\n' });
    add('outer', { 'index.d.ts': "export * from './more';\n", 'more.d.ts': "export * from 'inner';\n" }, ['inner']);
    const app = join(root, 'app');
    mkdirSync(app);
    const appDependencies = ['bare', 'declared', 'optional', 'partly', 'outer'];
    for (const name of appDependencies) link(join(store, `${name}@1.0.0/node_modules`, name), join(app, 'node_modules', name));

    const run = (...specifiers) =>
      scan(root, specifiers.map((specifier) => ({ specifier, from: join(app, 'index.ts') }))).findings
        .map((f) => `${f.importer}>${f.imported}>${f.provider}`).join();
    const expectRun = (battery, specifier, expected) => {
      const got = run(specifier);
      check(battery, got === expected, `expected "${expected}", got "${got}"`);
    };
    expectRun('an undeclared type import that only the hoist answers is found', 'bare', 'bare>react>@types/react');
    expectRun('the same import, declared, is not', 'declared', '');
    expectRun('an import nothing answers is not', 'optional', '');
    expectRun('typings our code does not reach are not read', 'partly', '');
    expectRun('a library behind another library is read', 'outer', 'inner>types-only>types-only');

    const battery = 'a known import passes, a new one does not, a stale line is named';
    const found = [{ importer: 'bare', imported: 'react' }, { importer: 'inner', imported: 'types-only' }];
    const verdict = judge(found, { bare: ['react', 'gone'] });
    check(battery, !verdict.refused.some((f) => f.importer === 'bare'));
    check(battery, verdict.refused.length === 1 && verdict.refused[0].importer === 'inner');
    check(battery, verdict.stale.join() === 'bare → gone', verdict.stale.join());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }

  const declared = Object.keys(SELF_TEST_BATTERIES);
  if (declared.length < SELF_TEST_BATTERY_FLOOR) failures.push(`the roster declares ${declared.length} batteries, below ${SELF_TEST_BATTERY_FLOOR}`);
  for (const name of registered.keys()) if (!declared.includes(name)) failures.push(`case of an undeclared battery: ${name}`);
  for (const name of declared) {
    const count = registered.get(name) ?? 0;
    if (count < SELF_TEST_BATTERIES[name]) failures.push(`battery "${name}" registered ${count} case(s), floor ${SELF_TEST_BATTERIES[name]}`);
  }
  if (failures.length > 0) {
    console.error(`✗ check-undeclared-type-imports self-test: ${failures.length} failure(s)\n  - ${failures.join('\n  - ')}`);
    process.exit(EXIT_FINDINGS);
  }
  console.log(`✓ check-undeclared-type-imports self-test: ${declared.length} batteries pass.`);
  selfTestReachedVerdict = true;
}

if (isEntrypoint(import.meta.url)) {
  if (process.argv.includes('--self-test')) {
    selfTest();
    if (!selfTestReachedVerdict) {
      console.error('✗ check-undeclared-type-imports self-test: returned without reaching its verdict.');
      process.exit(EXIT_FINDINGS);
    }
  } else {
    main();
  }
}
