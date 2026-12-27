import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  changedFiles,
  changedOutsideTree,
  BENIGN_DISK_MODULES,
  CHANGE_RULE_FILE,
  closureSummaries,
  dedupeFilters,
  isBenignDiskModule,
  libraryReadsDisk,
  listWorkspacePackages,
  moduleSpecifiers,
  ownerDirName,
  PATH_WALKER,
  PATH_WALKER_FILE,
  outsideTreeReasons,
  ownPackageChanges,
  packageClosures,
  parseWorkspaceGlobs,
  readHeavyProject,
  scanMemo,
  selectAffectedTests,
  trackedFiles,
  urlLiteralsLeavingTree,
} from '../select-affected-tests.mjs';
import { shardTotal } from '../../../scripts/ci-shard-matrix.mjs';
import { parse as parseYaml } from 'yaml';

import { jobBlock, rootCi, rootWorkflowsDir, triggerBlock, UI_JOBS, uiRun, withoutComments } from './helpers/root-ci';

/**
 * objectui#12214 — the affected-test selector behind the two-speed `Test` lane.
 *
 * The fixture tree below is the smallest workspace that exercises every rule
 * the selector's header states, each in BOTH directions: a change that must
 * reach a test, and a change that must not. The live-tree cases at the end hold
 * the selector to the real repository: the package graph agrees with turbo's,
 * the `dom-heavy` project still parses, and the CLI reaches a verdict.
 */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
/** The body of ci.yml's "Fetch this commit's history and the base branch" steps (objectstack#34561). */
const fetchHistoryScript = (): string =>
  fs.readFileSync(path.join(rootWorkflowsDir, '..', '..', 'scripts', 'ci', 'fetch-history.sh'), 'utf8');

const tmpRoots: string[] = [];
afterAll(() => {
  for (const dir of tmpRoots) fs.rmSync(dir, { recursive: true, force: true });
});

function fixture(files: Record<string, string>): { root: string; tracked: string[] } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'select-affected-12214-'));
  tmpRoots.push(root);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return { root, tracked: Object.keys(files).sort() };
}

/** A test source that reads `args` (joined onto its own directory) with `fs`. */
const reader = (read: string, extraImports = '') =>
  "import { readFileSync } from 'node:fs';\n" +
  "import { dirname, join } from 'node:path';\n" +
  "import { fileURLToPath } from 'node:url';\n" +
  extraImports +
  'const HERE = dirname(fileURLToPath(import.meta.url));\n' +
  `${read};\n`;

const manifest = (name: string, deps: Record<string, string> = {}) =>
  JSON.stringify({ name, version: '0.0.0', dependencies: deps });

/** A root config carrying the two shapes `readHeavyProject` reads. */
const ROOT_CONFIG = `import path from 'path';
import { guard } from './scripts/guard.mjs';
guard();
const heavyDomTests = [
  // a comment line the reader must skip
  'packages/heavy-user/src/heavy.test.tsx',
];
export default {
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'dom-heavy',
          environment: 'happy-dom',
          setupFiles: [path.resolve(__dirname, 'vitest.setup.dom.tsx')],
          include: [...heavyDomTests],
        },
      },
    ],
  },
};
`;

function workspace() {
  return fixture({
    'pnpm-workspace.yaml': "packages:\n  - 'packages/*'\n",
    'package.json': manifest('root'),
    'vitest.config.mts': ROOT_CONFIG,
    'vitest.setup.dom-light.tsx': "import '@fx/locales';\n",
    'vitest.setup.dom.tsx': "import './vitest.setup.dom-light';\nimport '@fx/registry';\n",
    'scripts/guard.mjs': 'export function guard() {}\n',
    'scripts/helper.mjs': 'export const x = 1;\n',
    'scripts/__tests__/gate.test.ts': "import '../helper.mjs';\n",
    // Item 2c: scripts/ and eslint-rules/ own their tests (objectstack#31520).
    'scripts/invoked-as.mjs':
      "import { spawnSync } from 'node:child_process';\n" +
      "import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';\n" +
      'export const isEntrypoint = () => false;\n',
    'scripts/__tests__/entry.test.ts': "import '../invoked-as.mjs';\n",
    'scripts/__tests__/own-dir.test.ts': reader("readFileSync(join(HERE, '..', 'helper.mjs'), 'utf8')"),
    'scripts/__tests__/spawns.test.ts': "import { spawnSync } from 'node:child_process';\nspawnSync('node', ['x.mjs']);\n",
    'scripts/__tests__/walks.test.ts': "import { opendirSync } from 'node:fs';\nfor (const e of opendirSync(process.cwd())) void e;\n",
    'eslint-rules/rule.js': 'export default { create: () => ({}) };\n',
    'eslint-rules/rule.test.js': "import { RuleTester } from 'eslint';\nimport rule from './rule.js';\nexport { RuleTester, rule };\n",
    'tools/helper.mjs': 'export const t = 1;\n',
    'tools/loose.test.ts': "import './helper.mjs';\n",
    // Item 2d: a library program reads the disk with no fs in sight.
    'packages/c/src/program.test.ts': "import ts from 'typescript';\nts.createProgram(['x.ts'], {});\n",
    'packages/c/src/helpers/host.ts': "import ts from 'typescript';\nexport const cwd = ts.sys.getCurrentDirectory();\n",
    'packages/c/src/via-program.test.ts': "import { cwd } from './helpers/host';\nexport { cwd };\n",
    'packages/c/src/eslint-api.test.ts': "import { ESLint } from 'eslint';\nexport const e = new ESLint();\n",
    'packages/c/src/parse.test.ts':
      "import ts from 'typescript';\nexport const f = ts.createSourceFile('x.ts', '', ts.ScriptTarget.Latest);\n",
    'packages/c/src/comment-lib.test.ts': "/** @type {import('eslint').Rule.RuleModule} */\nexport const r = {};\n",
    'README.md': '# fixture\n',
    'content/page.md': 'docs\n',
    'packages/locales/package.json': manifest('@fx/locales'),
    'packages/locales/src/index.ts': 'export const en = {};\n',
    'packages/registry/package.json': manifest('@fx/registry'),
    'packages/registry/src/index.ts': 'export const r = 1;\n',
    'packages/a/package.json': manifest('@fx/a'),
    'packages/a/tsconfig.json': '{}\n',
    'packages/a/src/index.ts': 'export const a = 1;\n',
    'packages/a/src/a.test.ts': "import { a } from './index';\n",
    'packages/b/package.json': manifest('@fx/b', { '@fx/a': 'workspace:*' }),
    'packages/b/src/index.ts': "import { a } from '@fx/a';\nexport const b = a;\n",
    'packages/b/src/b.test.ts': "import { b } from './index';\n",
    'packages/c/package.json': manifest('@fx/c'),
    'packages/c/src/index.ts': 'export const c = 1;\n',
    'packages/c/src/plain.test.ts': "import { c } from './index';\n",
    'packages/c/src/plain.test.tsx': "import { c } from './index';\n",
    'packages/c/src/reads.test.ts': "import './helpers/tree';\n",
    'packages/c/src/helpers/tree.ts': "import fs from 'node:fs';\nexport const t = fs.existsSync('.');\n",
    'packages/c/src/undeclared.test.ts': "import { a } from '@fx/a';\n",
    'packages/c/src/reach.test.ts': "import { b } from '../../b/src/index';\n",
    'packages/c/src/own-read.test.ts': reader("readFileSync(join(HERE, '..', 'fixtures', 'x.json'), 'utf8')"),
    'packages/c/src/other-read.test.ts': reader("readFileSync(join(HERE, '..', '..', 'a', 'src', 'index.ts'), 'utf8')"),
    'packages/c/src/cwd-read.test.ts': reader("readFileSync(join(process.cwd(), 'x.json'), 'utf8')"),
    'packages/c/src/var-read.test.ts': reader('const files = [HERE];\nfor (const f of files) readFileSync(f)'),
    'packages/c/src/aliased-read.test.ts': "import { readFileSync as rf } from 'node:fs';\nrf(new URL('./x.json', import.meta.url));\n",
    'packages/c/src/ts-read.test.ts': reader("readFileSync(join(HERE, 'x.json'), 'utf8')", "import ts from 'typescript';\n"),
    'packages/c/src/passed-read.test.ts': reader("readFileSync(join(HERE, 'x.json'), 'utf8');\n[HERE].map(readFileSync)"),
    'packages/c/src/rebound-read.test.ts': reader(
      "readFileSync(join(HERE, 'x.json'), 'utf8');\nconst r = readFileSync;\nr('/etc/hosts')",
    ),
    'packages/c/src/escapes.test.ts': "import '../../../scripts/helper.mjs';\n",
    'packages/c/src/escapes-root.test.ts': "import '../../../tools/helper.mjs';\n",
    'packages/heavy-user/package.json': manifest('@fx/heavy-user'),
    'packages/heavy-user/src/heavy.test.tsx': 'export {};\n',
  });
}

type Affected = Extract<ReturnType<typeof selectAffectedTests>, { mode: 'affected' }>;

function affected(root: string, tracked: string[], changed: string[]): Affected {
  const verdict = selectAffectedTests({ root, tracked, changed });
  expect(verdict.mode, `expected an affected verdict for ${changed.join(', ')}`).toBe('affected');
  return verdict as Affected;
}

function full(root: string, tracked: string[], changed: string[]): string[] {
  const verdict = selectAffectedTests({ root, tracked, changed });
  expect(verdict.mode, `expected a full run for ${changed.join(', ')}`).toBe('full');
  return (verdict as { reasons: string[] }).reasons;
}

describe('select-affected-tests — the package graph (objectui#12214)', () => {
  it('selects the changed package and its dependents, and not an unrelated package', () => {
    const { root, tracked } = workspace();
    const v = affected(root, tracked, ['packages/a/src/index.ts']);
    expect(v.changedPackages).toEqual(['@fx/a']);
    expect(v.affectedPackages).toEqual(['@fx/a', '@fx/b']);
    expect(v.filters).toContain('packages/a/');
    expect(v.filters).toContain('packages/b/');
    expect(v.filters).not.toContain('packages/c/');
    expect(v.filters.some((f) => f.includes('plain.test'))).toBe(false);
  });

  it('a dependency does not pull in its own dependencies', () => {
    const { root, tracked } = workspace();
    const v = affected(root, tracked, ['packages/b/src/index.ts']);
    expect(v.affectedPackages).toEqual(['@fx/b']);
    expect(v.filters).not.toContain('packages/a/');
  });
});

describe('select-affected-tests — the always-on set', () => {
  const { root, tracked } = workspace();
  const v = affected(root, tracked, ['content/page.md']);
  const why = new Map(v.alwaysOn.map((a) => [a.file, a.why]));

  it('a docs-only change selects the always-on set and no package', () => {
    expect(v.affectedPackages).toEqual([]);
    expect(v.filters.length).toBeGreaterThan(0);
  });

  it('keeps a test outside every package and every owner directory', () => {
    expect(why.get('tools/loose.test.ts')).toBe('outside every workspace package');
  });

  it('keeps a test whose RELATIVE closure reads the disk, not only one that imports fs itself', () => {
    expect(why.get('packages/c/src/reads.test.ts')).toBe('reads the disk or spawns a process');
  });

  it('keeps a test that reaches a file outside every package and every owner directory', () => {
    expect(why.get('packages/c/src/escapes-root.test.ts')).toMatch(/reaches the repository root outside packages\/c/);
  });

  it('does not keep a test whose only edges past its package are into other packages (objectstack#31520)', () => {
    expect(why.has('packages/c/src/undeclared.test.ts')).toBe(false);
    expect(why.has('packages/c/src/reach.test.ts')).toBe(false);
    expect(v.attributed).toEqual([]);
    expect(v.filters.some((f) => f.includes('undeclared.test') || f.includes('reach.test'))).toBe(false);
  });

  it('leaves out a test the package graph can place', () => {
    expect(why.has('packages/c/src/plain.test.ts')).toBe(false);
    expect(v.filters.some((f) => f.includes('plain.test'))).toBe(false);
  });
});

describe('select-affected-tests — attributed test files (objectstack#31520)', () => {
  // `undeclared.test.ts` (in @fx/c) imports @fx/a by name, which @fx/c does
  // not declare; `reach.test.ts` (in @fx/c) imports a file of @fx/b, which
  // depends on @fx/a. Neither is always-on; each is selected exactly when a
  // package it reads is affected.
  const { root, tracked } = workspace();
  const attributedOf = (changed: string[]) => new Map(affected(root, tracked, changed).attributed.map((a) => [a.file, a.via]));

  it('selects a test when the package it imports by name without declaring it changes', () => {
    const v = affected(root, tracked, ['packages/a/src/index.ts']);
    expect(v.filters).toContain('packages/c/src/undeclared.test.ts');
    expect(attributedOf(['packages/a/src/index.ts']).get('packages/c/src/undeclared.test.ts')).toEqual(['@fx/a']);
  });

  it('selects a test when the package it reaches by a relative import changes', () => {
    const v = affected(root, tracked, ['packages/b/src/index.ts']);
    expect(v.filters).toContain('packages/c/src/reach.test.ts');
    expect(attributedOf(['packages/b/src/index.ts']).get('packages/c/src/reach.test.ts')).toEqual(['@fx/b']);
  });

  it('selects a test when a dependency of the package it reaches changes, through that package', () => {
    expect(affected(root, tracked, ['packages/a/src/index.ts']).filters).toContain('packages/c/src/reach.test.ts');
    expect(attributedOf(['packages/a/src/index.ts']).get('packages/c/src/reach.test.ts')).toEqual(['@fx/a', '@fx/b']);
  });

  it('does not select either when only a package neither reads changes', () => {
    const v = affected(root, tracked, ['packages/registry/src/index.ts']);
    expect(v.attributed).toEqual([]);
    expect(v.filters.some((f) => f.includes('undeclared.test') || f.includes('reach.test'))).toBe(false);
  });

  it('a change to its own package selects it through the package directory, not as an attributed file', () => {
    const v = affected(root, tracked, ['packages/c/src/index.ts']);
    expect(v.filters).toContain('packages/c/');
    expect(v.attributed).toEqual([]);
  });
});

describe('select-affected-tests — bounded disk readers (objectstack#31520)', () => {
  // Each `packages/c` reader below reads through `fs`. Only a read the walker
  // names inside a workspace package frees the test; everything else keeps it
  // always-on, which is the answer every disk reader had before.
  const { root, tracked } = workspace();
  const docsOnly = affected(root, tracked, ['content/page.md']);
  const why = new Map(docsOnly.alwaysOn.map((a) => [a.file, a.why]));

  it('the walker is loaded here, nested as ui/ of objectstack', () => {
    expect(typeof PATH_WALKER).toBe('function');
  });

  it('frees a test whose reads stay in its own package, and selects it with that package', () => {
    expect(why.has('packages/c/src/own-read.test.ts')).toBe(false);
    expect(docsOnly.filters.some((f) => f.includes('own-read.test'))).toBe(false);
    expect(affected(root, tracked, ['packages/c/src/index.ts']).filters).toContain('packages/c/');
    expect(affected(root, tracked, ['packages/a/src/index.ts']).filters.some((f) => f.includes('own-read.test'))).toBe(false);
  });

  it('frees a test that reads another package by a named path, and selects it when that package changes', () => {
    expect(why.has('packages/c/src/other-read.test.ts')).toBe(false);
    const v = affected(root, tracked, ['packages/a/src/index.ts']);
    expect(v.filters).toContain('packages/c/src/other-read.test.ts');
    expect(new Map(v.attributed.map((a) => [a.file, a.via])).get('packages/c/src/other-read.test.ts')).toEqual(['@fx/a']);
    expect(affected(root, tracked, ['packages/registry/src/index.ts']).filters.some((f) => f.includes('other-read.test'))).toBe(
      false,
    );
  });

  it('keeps a test whose read goes through process.cwd(), an unnamed argument, an aliased import or a disk-reading library', () => {
    for (const file of ['cwd-read', 'var-read', 'aliased-read', 'ts-read']) {
      expect(why.get(`packages/c/src/${file}.test.ts`), file).toBe('reads the disk or spawns a process');
    }
  });

  it('keeps a test that passes or re-binds a named fs read, even beside a bounded read', () => {
    for (const file of ['passed-read', 'rebound-read']) {
      expect(why.get(`packages/c/src/${file}.test.ts`), file).toBe('reads the disk or spawns a process');
    }
  });

  it('keeps every disk reader always-on when the walker is absent (a standalone tree)', () => {
    const v = selectAffectedTests({ root, tracked, changed: ['content/page.md'], walker: null });
    expect(v.mode).toBe('affected');
    const standalone = new Map((v as Affected).alwaysOn.map((a) => [a.file, a.why]));
    expect(standalone.get('packages/c/src/own-read.test.ts')).toBe('reads the disk or spawns a process');
    expect(standalone.get('packages/c/src/other-read.test.ts')).toBe('reads the disk or spawns a process');
  });
});

describe('select-affected-tests — owner directories (objectstack#31520)', () => {
  const { root, tracked } = workspace();
  const docsOnly = affected(root, tracked, ['content/page.md']);
  const why = new Map(docsOnly.alwaysOn.map((a) => [a.file, a.why]));
  const scriptsChange = affected(root, tracked, ['scripts/helper.mjs']);

  it('frees a scripts/ test whose closure stays in scripts/, and a scripts/ change selects the directory', () => {
    for (const file of ['gate', 'own-dir', 'entry']) expect(why.has(`scripts/__tests__/${file}.test.ts`), file).toBe(false);
    expect(docsOnly.filters).not.toContain('scripts/');
    expect(docsOnly.filters.some((f) => /gate|own-dir|entry/.test(f))).toBe(false);
    expect(scriptsChange.changedPackages).toEqual([ownerDirName('scripts')]);
    expect(scriptsChange.filters).toContain('scripts/');
  });

  it('frees an eslint-rules/ RuleTester test, selected by an eslint-rules/ change only', () => {
    expect(why.has('eslint-rules/rule.test.js')).toBe(false);
    expect(affected(root, tracked, ['eslint-rules/rule.js']).filters).toContain('eslint-rules/');
    expect(scriptsChange.filters).not.toContain('eslint-rules/');
  });

  it('a package change does not select an owner directory', () => {
    const v = affected(root, tracked, ['packages/a/src/index.ts']);
    expect(v.filters).not.toContain('scripts/');
    expect(v.filters).not.toContain('eslint-rules/');
  });

  it('keeps a scripts/ test that spawns, or walks from process.cwd()', () => {
    for (const file of ['spawns', 'walks']) {
      expect(why.get(`scripts/__tests__/${file}.test.ts`), file).toBe('reads the disk or spawns a process');
    }
  });

  it('selects a package test that imports into scripts/ through the owner directory', () => {
    expect(why.has('packages/c/src/escapes.test.ts')).toBe(false);
    expect(scriptsChange.attributed).toContainEqual({ file: 'packages/c/src/escapes.test.ts', via: [ownerDirName('scripts')] });
    expect(affected(root, tracked, ['eslint-rules/rule.js']).filters.some((f) => f.includes('escapes.test'))).toBe(false);
  });

  it('a script the root config imports still forces a full run', () => {
    expect(full(root, tracked, ['scripts/guard.mjs']).join('\n')).toMatch(/root vitest config or a setup file imports it/);
  });

  it('exempts invoked-as.mjs only while its disk imports are exactly the pinned ones', () => {
    const pinned = fs.readFileSync(path.join(root, 'scripts/invoked-as.mjs'), 'utf8');
    expect(isBenignDiskModule('scripts/invoked-as.mjs', pinned)).toBe(true);
    expect(isBenignDiskModule('scripts/invoked-as.mjs', `import { readFileSync } from 'node:fs';\n${pinned}`)).toBe(false);
    expect(isBenignDiskModule('scripts/invoked-as.mjs', pinned.replace('spawnSync }', 'spawnSync, execSync }'))).toBe(false);
    expect(isBenignDiskModule('scripts/invoked-as.mjs', `import * as fs from 'node:fs';\n${pinned}`)).toBe(false);
    expect(isBenignDiskModule('scripts/helper.mjs', pinned)).toBe(false);
  });
});

describe('select-affected-tests — library programs (objectstack#31520)', () => {
  const { root, tracked } = workspace();
  const docsOnly = affected(root, tracked, ['content/page.md']);
  const why = new Map(docsOnly.alwaysOn.map((a) => [a.file, a.why]));

  it('keeps a test that runs a TypeScript program or ESLint, itself or through a helper, with no fs import', () => {
    for (const file of ['program', 'via-program', 'eslint-api']) {
      expect(why.get(`packages/c/src/${file}.test.ts`), file).toBe('reads the disk or spawns a process');
    }
  });

  it('leaves out a test that only parses, or names a library in a comment', () => {
    for (const file of ['parse', 'comment-lib']) expect(why.has(`packages/c/src/${file}.test.ts`), file).toBe(false);
  });

  it('reads a library use fail-closed', () => {
    expect(libraryReadsDisk("import ts from 'typescript';\nts.isIdentifier(n);\nts.SyntaxKind.Block;\n")).toBe(false);
    expect(libraryReadsDisk("import ts from 'typescript';\nts.sys.readFile('x');\n")).toBe(true);
    expect(libraryReadsDisk("import ts from 'typescript';\nconst t = ts;\n")).toBe(true);
    expect(libraryReadsDisk("import { createProgram } from 'typescript';\n")).toBe(true);
    expect(libraryReadsDisk("import type { Plugin } from 'vite';\n")).toBe(false);
    expect(libraryReadsDisk("const v = await import('vite');\n")).toBe(true);
    expect(libraryReadsDisk("import { compile } from 'tailwindcss';\n")).toBe(false);
    expect(libraryReadsDisk("import postcss from 'postcss';\n")).toBe(true);
    expect(libraryReadsDisk("import { Linter } from 'eslint';\n")).toBe(false);
  });
});

describe('select-affected-tests — a shared scan memo (objectstack#31941)', () => {
  const { root, tracked } = workspace();
  const changes: Array<{ changed: string[]; outside?: string[] }> = [
    { changed: ['content/page.md'] },
    { changed: ['scripts/helper.mjs'] },
    { changed: ['packages/a/src/index.ts'] },
    { changed: ['packages/c/src/index.ts'] },
    { changed: ['packages/registry/src/index.ts'] },
    { changed: [], outside: [PATH_WALKER_FILE] },
  ];

  it('changes no verdict, whichever change fills it first', () => {
    const alone = changes.map((c) => selectAffectedTests({ root, tracked, ...c }));
    for (const order of [changes, [...changes].reverse()]) {
      const scans = scanMemo(root);
      const shared = order.map((c) => selectAffectedTests({ root, tracked, ...c, scans }));
      expect(order === changes ? shared : [...shared].reverse()).toEqual(alone);
      expect(scans.nodes.size).toBeGreaterThan(0);
    }
  });

  it('refuses a memo made for another root or another walker', () => {
    const changed = ['content/page.md'];
    expect(() => selectAffectedTests({ root, tracked, changed, scans: scanMemo() })).toThrow(/another root or walker/);
    expect(() => selectAffectedTests({ root, tracked, changed, scans: scanMemo(root, null) })).toThrow(/another root or walker/);
  });
});

describe('select-affected-tests — what forces a full run', () => {
  const { root, tracked } = workspace();

  it.each([
    ['package.json', /package\.json change is a full-run trigger/],
    ['packages/c/package.json', /package\.json change is a full-run trigger/],
    ['packages/a/tsconfig.json', /tsconfig\.json change is a full-run trigger/],
    ['vitest.config.mts', /vitest\.config\.mts change is a full-run trigger/],
    ['pnpm-lock.yaml', /repository-root file that is not documentation/],
    ['patches/x.patch', /dependency patch/],
    ['scripts/guard.mjs', /root vitest config or a setup file imports it/],
    ['vitest.setup.dom-light.tsx', /root vitest config or a setup file imports it/],
    ['packages/locales/src/index.ts', /@fx\/locales is affected and a broad root vitest setup file imports it/],
  ])('%s', (changed, reason) => {
    expect(full(root, tracked, [changed]).join('\n')).toMatch(reason);
  });

  it('a root documentation file is not a full-run trigger', () => {
    affected(root, tracked, ['README.md']);
  });

  it('a script no config imports is not a full-run trigger', () => {
    affected(root, tracked, ['scripts/helper.mjs']);
  });
});

describe('select-affected-tests — the heavy DOM setup', () => {
  it('a package only the heavy setup imports adds the dom-heavy test files instead of running everything', () => {
    const { root, tracked } = workspace();
    const v = affected(root, tracked, ['packages/registry/src/index.ts']);
    expect(v.heavyEdge).toEqual(['@fx/registry']);
    expect(v.filters).toContain('packages/heavy-user/src/heavy.test.tsx');
  });

  it('no heavy edge, no heavy tests', () => {
    const { root, tracked } = workspace();
    const v = affected(root, tracked, ['packages/c/src/index.ts']);
    expect(v.heavyEdge).toEqual([]);
    expect(v.filters).not.toContain('packages/heavy-user/src/heavy.test.tsx');
  });

  it('refuses a config whose dom-heavy project it cannot read, rather than guessing', () => {
    expect(() => readHeavyProject('export default {}')).toThrow(/dom-heavy/);
    expect(() =>
      readHeavyProject(ROOT_CONFIG.replace(/'packages\/heavy-user\/src\/heavy\.test\.tsx',/, '')),
    ).toThrow(/empty/);
  });
});

/**
 * objectstack#25868 — the tree nested as `ui/` of a monorepo, the layout the
 * root `ci.yml` runs it in. The tree's own files are the fixture above; the
 * parent holds the one workspace file, the lockfile and its own packages:
 * `@os/base` <- `@os/mid` (runtime) <- the tree's `@fx/a` (dev), `@os/mid`
 * dev-depends on `@os/tooling`, and `@os/other` is unrelated.
 */
function nestedWorkspace() {
  const tree = workspace();
  const files: Record<string, string> = {
    'pnpm-workspace.yaml': "packages:\n  - 'packages/*'\n  - ui\n  - 'ui/packages/*'\n",
    'package.json': manifest('monorepo'),
    'pnpm-lock.yaml': 'lockfileVersion: 9.0\n',
    'README.md': '# monorepo\n',
    'packages/base/package.json': manifest('@os/base'),
    'packages/base/src/index.ts': 'export const base = 1;\n',
    'packages/mid/package.json': JSON.stringify({
      name: '@os/mid',
      version: '0.0.0',
      dependencies: { '@os/base': 'workspace:*' },
      devDependencies: { '@os/tooling': 'workspace:*' },
    }),
    'packages/tooling/package.json': manifest('@os/tooling'),
    'packages/tooling/src/index.ts': 'export const t = 1;\n',
    'packages/other/package.json': manifest('@os/other'),
    'packages/other/src/index.ts': 'export const o = 1;\n',
  };
  for (const rel of tree.tracked) {
    if (rel === 'pnpm-workspace.yaml') continue; // a nested workspace root is ignored; the parent's governs
    const text = fs.readFileSync(path.join(tree.root, rel), 'utf8');
    files[`ui/${rel}`] =
      rel === 'packages/a/package.json'
        ? JSON.stringify({ name: '@fx/a', version: '0.0.0', devDependencies: { '@os/mid': 'workspace:*' } })
        : text;
  }
  const { root } = fixture(files);
  const ui = path.join(root, 'ui');
  return { monorepo: root, root: ui, tracked: tree.tracked.filter((f) => f !== 'pnpm-workspace.yaml') };
}

describe('select-affected-tests — nested as ui/ of a monorepo (objectstack#25868)', () => {
  it('a change outside the tree that every test installs or builds from is a full run', () => {
    const { root } = nestedWorkspace();
    const reasons = (outside: string[]) => outsideTreeReasons({ root, outside });
    expect(reasons(['pnpm-lock.yaml'])[0]).toMatch(/^pnpm-lock\.yaml: a workspace-root file that is not documentation/);
    expect(reasons(['package.json'])).toHaveLength(1);
    expect(reasons(['patches/x@1.0.0.patch'])[0]).toMatch(/a dependency patch/);
    // A package the tree depends on, and what that package depends on at run time.
    expect(reasons(['packages/mid/src/index.ts'])[0]).toMatch(/@os\/mid changed, .* \(through @fx\/a\)$/);
    expect(reasons(['packages/base/src/index.ts'])[0]).toMatch(/@os\/base changed/);
  });

  it('a change outside the tree that no test runs through is not', () => {
    const { root } = nestedWorkspace();
    // An outer package's devDependency is its own test tooling, not its built output.
    for (const rel of [
      'packages/tooling/src/index.ts',
      'packages/other/src/index.ts',
      'README.md',
      'docs/guide.md',
      '.github/workflows/ci.yml',
      'scripts/gate.mjs',
    ]) {
      expect(outsideTreeReasons({ root, outside: [rel] }), rel).toEqual([]);
    }
  });

  it('reads the tree as before when nothing outside it changed, and turns full when the lockfile did', () => {
    const { root, tracked } = nestedWorkspace();
    expect(listWorkspacePackages(root).map((p) => p.dir)).toContain('packages/a');
    const v = affected(root, tracked, ['packages/c/src/index.ts']);
    expect(v.affectedPackages).toEqual(['@fx/c']);
    const outside = ['docs/guide.md', 'packages/other/src/index.ts'];
    expect(selectAffectedTests({ root, tracked, changed: ['packages/c/src/index.ts'], outside }).mode).toBe('affected');
    const verdict = selectAffectedTests({ root, tracked, changed: ['packages/c/src/index.ts'], outside: ['pnpm-lock.yaml'] });
    expect(verdict.mode).toBe('full');
  });

  it('git hands the tree its own changes and the monorepo its own, both through --relative', () => {
    const { monorepo, root } = nestedWorkspace();
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', ...args], {
        cwd: monorepo,
        encoding: 'utf8',
      });
    git('init', '-q');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    fs.appendFileSync(path.join(root, 'packages/c/src/index.ts'), 'export const d = 2;\n');
    fs.appendFileSync(path.join(monorepo, 'pnpm-lock.yaml'), '# moved\n');
    git('commit', '-q', '-am', 'change');
    expect(changedFiles(root, 'HEAD~1')).toEqual(['packages/c/src/index.ts']);
    expect(changedOutsideTree(root, 'HEAD~1')).toEqual(['pnpm-lock.yaml']);
  });
});

describe('select-affected-tests — a comment or test change stays in its package (objectstack#44100)', () => {
  it('selects the package and what reads into it, not its dependents', () => {
    const { root, tracked } = workspace();
    const changed = ['packages/a/src/index.ts'];
    const verdict = selectAffectedTests({ root, tracked, changed, ownOnly: new Set(changed) });
    expect(verdict.mode).toBe('affected');
    const v = verdict as Affected;
    expect(v.affectedPackages).toEqual(['@fx/a']);
    expect(v.filters).toContain('packages/a/');
    expect(v.filters).not.toContain('packages/b/');
    // The one test elsewhere whose disk read lands in the package.
    expect(v.filters).toContain('packages/c/src/other-read.test.ts');
  });

  it('a code change beside it in the same package still selects the dependents', () => {
    const { root, tracked } = workspace();
    const v = selectAffectedTests({
      root,
      tracked,
      changed: ['packages/a/src/index.ts', 'packages/a/src/other.ts'],
      ownOnly: new Set(['packages/a/src/index.ts']),
    }) as Affected;
    expect(v.affectedPackages).toEqual(['@fx/a', '@fx/b']);
  });

  it('a full-run trigger stays one', () => {
    const { root, tracked } = workspace();
    const rel = 'packages/a/vitest.config.ts';
    expect(selectAffectedTests({ root, tracked, changed: [rel], ownOnly: new Set([rel]) }).mode).toBe('full');
  });

  it('a monorepo package the tree installs is a full run for its code alone', () => {
    const { root, tracked } = nestedWorkspace();
    const outside = ['packages/mid/src/index.ts'];
    expect(selectAffectedTests({ root, tracked, changed: [], outside }).mode).toBe('full');
    expect(selectAffectedTests({ root, tracked, changed: [], outside, ownOnly: new Set(outside) }).mode).toBe('affected');
  });

  it('keys a file of the tree by its monorepo path', () => {
    const { root, tracked } = nestedWorkspace();
    const v = selectAffectedTests({
      root,
      tracked,
      changed: ['packages/a/src/index.ts'],
      ownOnly: new Set(['ui/packages/a/src/index.ts']),
    }) as Affected;
    expect(v.affectedPackages).toEqual(['@fx/a']);
  });

  it('asks the one rule, and narrows nothing when there is none or it cannot decide', () => {
    const { root } = workspace();
    const files = [
      { path: 'x.ts', kind: 'code' },
      { path: 'y.ts', kind: 'comment' },
      { path: 'z.test.ts', kind: 'test' },
    ];
    expect([...ownPackageChanges(root, 'base', () => files)]).toEqual(['y.ts', 'z.test.ts']);
    expect(ownPackageChanges(root, 'base', null).size).toBe(0);
    const failing = () => {
      throw new Error('no such base');
    };
    expect(ownPackageChanges(root, 'base', failing).size).toBe(0);
  });
});

describe('select-affected-tests — readers', () => {
  it('drops a filter another one already matches, as the vitest invocation guard requires (objectui#7814)', () => {
    expect(dedupeFilters(['packages/c/src/plain.test.tsx', 'packages/c/src/plain.test.ts', 'packages/c/'])).toEqual([
      'packages/c/',
    ]);
    expect(dedupeFilters(['x/a.test.tsx', 'x/a.test.ts'])).toEqual(['x/a.test.ts']);
  });

  it('reads every import spelling the selector depends on', () => {
    const { specifiers, globsTheTree } = moduleSpecifiers(
      [
        "import a from './a';",
        "import type { B } from './b';",
        "export * from './c';",
        "import './d';",
        "const e = await import('./e');",
        "const f = require('./f');",
        "vi.mock('./g', async (importOriginal) => ({ ...(await importOriginal()) }));",
        'import {\n  h,\n  i,\n} from "./h";',
        "const files = import.meta.glob('../**/*.md');",
      ].join('\n'),
    );
    expect(specifiers.sort()).toEqual(['./a', './b', './c', './d', './e', './f', './g', './h']);
    expect(globsTheTree).toBe(true);
  });

  it('refuses a workspace glob shape it does not know', () => {
    expect(parseWorkspaceGlobs("packages:\n  - 'packages/*'\n  - docs\n")).toEqual(['packages/*', 'docs']);
    expect(() => parseWorkspaceGlobs("packages:\n  - 'packages/**'\n")).toThrow(/does not know/);
    expect(() => parseWorkspaceGlobs('catalog: {}\n')).toThrow(/declares no packages/);
  });

  it('summarises an import CYCLE without looping, every member seeing the whole cycle', () => {
    const { root } = fixture({
      'p/x.ts': "import './y';\n",
      'p/y.ts': "import './x';\nimport 'node:fs';\n",
    });
    const summaries = closureSummaries(root, ['p/x.ts'], new Set(), () => 'p');
    expect(summaries.get('p/x.ts')?.readsDisk).toBe(true);
    expect(summaries.get('p/y.ts')?.readsDisk).toBe(true);
  });
});

describe('select-affected-tests — a `new URL` literal that leaves the tree (objectstack#38133)', () => {
  // `metadata-form-option-names.test.ts` loads the platform pack with
  // `await import(new URL('../../../../../../packages/...', import.meta.url).href)`:
  // no specifier the graph follows, so before this rule the test was placed in
  // its package and a diff confined to the pack selected nothing.
  const leaving = "const P = new URL(\n  '../../outside/pack.ts',\n  import.meta.url,\n).href;\nawait import(P);\n";
  const staying = "const P = new URL('./local.ts', import.meta.url).href;\nawait import(P);\n";

  it('names the literal that resolves outside the tree, and not one that stays in it', () => {
    expect(urlLiteralsLeavingTree('p/a.test.ts', leaving)).toEqual(['../../outside/pack.ts']);
    expect(urlLiteralsLeavingTree('p/a.test.ts', staying)).toEqual([]);
  });

  it('makes the closure unbounded, so the test is always on', () => {
    const { root } = fixture({ 'p/a.test.ts': leaving, 'p/b.test.ts': staying, 'p/local.ts': 'export {};\n' });
    const summaries = closureSummaries(root, ['p/a.test.ts', 'p/b.test.ts'], new Set(), () => 'p');
    expect(summaries.get('p/a.test.ts')?.readsDisk).toBe(true);
    expect(summaries.get('p/b.test.ts')?.readsDisk).toBe(false);
  });

  it('the live reader is always on', () => {
    const rel = 'packages/app-shell/src/views/metadata-admin/metadata-form-option-names.test.ts';
    expect(urlLiteralsLeavingTree(rel, fs.readFileSync(path.join(repoRoot, rel), 'utf8'))).toHaveLength(1);
  });
});

describe('select-affected-tests — the live tree', () => {
  const packages = listWorkspacePackages(repoRoot);
  const { dependentClosure } = packageClosures(packages);

  it('agrees with turbo on who depends on whom', () => {
    // The header promises `turbo ls --affected`'s answer. Held, not assumed, on
    // a leaf, a mid-graph and a root package.
    const turbo = path.join(repoRoot, 'node_modules/.bin/turbo');
    for (const name of ['@object-ui/plugin-kanban', '@object-ui/app-shell', '@object-ui/i18n']) {
      const out = execFileSync(turbo, ['ls', name, '--output=json'], { cwd: repoRoot, encoding: 'utf8' });
      const reading = JSON.parse(out) as { packages: Array<{ name: string; dependents: string[] }> };
      const theirs = reading.packages.find((p) => p.name === name)?.dependents ?? [];
      expect(theirs.length, `turbo named no dependents for ${name}; a broken reading, not a leaf`).toBeGreaterThan(
        name === '@object-ui/app-shell' ? 0 : 1,
      );
      expect([...(dependentClosure.get(name) ?? [])].sort()).toEqual([...theirs].sort());
    }
  });

  it('reads the real dom-heavy project, and every file it names is tracked', () => {
    const heavy = readHeavyProject(fs.readFileSync(path.join(repoRoot, 'vitest.config.mts'), 'utf8'));
    expect(heavy.setupFile).toMatch(/^vitest\.setup\.[^/]+$/);
    const tracked = new Set(trackedFiles(repoRoot));
    expect(tracked.has(heavy.setupFile)).toBe(true);
    expect(heavy.tests.filter((t) => !tracked.has(t))).toEqual([]);
  });

  // The walker case's own budget, from its measured time rather than the 15 s
  // project default: 2.3 s on an idle box; the slowest PR-CI factor read is
  // about 5x (15.8 s against 3.6 s here before objectstack#37830, 11.2 s
  // against 2.3 s after), so 2.3 s x 5 x 2 headroom = 23 s, rounded up to the
  // next 10 s. Work that grows past it is still a red, not a re-run.
  const WALKER_CASE_BUDGET_MS = 30_000;

  it('a change to the imported path walker selects what a change to the selector itself does (objectstack#31520)', () => {
    // The walker lives outside ui/, so a change there arrives as `outside`. It
    // must keep reaching this file's own tests, or an edit to it could narrow
    // the selection with nothing here running to notice.
    // Since item 2c this is not the always-on set twice: both select the whole
    // scripts/ owner directory, which an empty change does not.
    // One scan memo for the three (objectstack#31941): each call re-read every
    // placed test's import closure, 8.9 s here and 12.1 s on PR CI of the 15 s
    // testTimeout, and timed out in the merge queue; shared, 4.2 s here.
    // Still 15.8 s on a starved PR runner (objectstack#37830), so each verdict
    // was made cheaper with its output unchanged: filters lowered once, not
    // once per pair; a file's specifiers read once; package owners memoised.
    // 3.6 s -> 2.3 s here. On PR CI the case still read 11.2 s after that,
    // and 10.6 s before it on a passing run: contention, not this work, sets
    // its CI time, so it also carries the budget WALKER_CASE_BUDGET_MS states.
    const self = 'scripts/__tests__/select-affected-tests.test.ts';
    const scans = scanMemo();
    const walker = selectAffectedTests({ changed: [], outside: [PATH_WALKER_FILE], scans });
    const rule = selectAffectedTests({ changed: [], outside: [CHANGE_RULE_FILE], scans });
    const selector = selectAffectedTests({ changed: ['scripts/select-affected-tests.mjs'], scans });
    const empty = selectAffectedTests({ changed: [], scans });
    expect(walker.mode).toBe('affected');
    expect(selector.mode).toBe('affected');
    expect(empty.mode).toBe('affected');
    if (walker.mode !== 'affected' || selector.mode !== 'affected' || empty.mode !== 'affected') return;
    expect(walker.changedPackages).toEqual([ownerDirName('scripts')]);
    expect(walker.filters).toEqual(selector.filters);
    expect(rule).toEqual(walker);
    expect(walker.filters).toContain('scripts/');
    expect(walker.filters.some((f) => self.includes(f))).toBe(true);
    expect(empty.filters).not.toContain('scripts/');
  }, WALKER_CASE_BUDGET_MS);

  it('a file the root config reaches inside an owner directory still forces a full run (objectstack#31520)', () => {
    // The owner directories are not workspace packages: computing the root
    // config's reach against them would turn this guard into a scripts/ change.
    const verdict = selectAffectedTests({ changed: ['scripts/vitest-invocation-guard.mjs'] });
    expect(verdict.mode).toBe('full');
    expect((verdict as { reasons: string[] }).reasons.join('\n')).toMatch(/root vitest config or a setup file imports it/);
  });

  it('the live invoked-as.mjs still imports exactly the disk bindings its exemption pins (objectstack#31520)', () => {
    const rel = Object.keys(BENIGN_DISK_MODULES)[0];
    expect(rel).toBe('scripts/invoked-as.mjs');
    expect(isBenignDiskModule(rel, fs.readFileSync(path.join(repoRoot, rel), 'utf8'))).toBe(true);
  });

  it('reaches a verdict from the command line, and an empty change still selects the always-on set', () => {
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'select-affected-cli-')), 'filters.txt');
    tmpRoots.push(path.dirname(out));
    const run = spawnSync(process.execPath, ['scripts/select-affected-tests.mjs', '--base', 'HEAD', '--out', out], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout.trim().split('\n').pop()).toBe('mode=affected');
    const filters = fs.readFileSync(out, 'utf8').trim().split('\n');
    expect(filters.length).toBeGreaterThan(0);
    expect(filters.every((f) => fs.existsSync(path.join(repoRoot, f)))).toBe(true);
  });

  it('--lane-out writes the verdict\'s own always-on files, each one also selected by --out (objectstack#31914)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'select-affected-lane-'));
    tmpRoots.push(dir);
    const [out, lane] = [path.join(dir, 'filters.txt'), path.join(dir, 'lane.txt')];
    const run = spawnSync(process.execPath, ['scripts/select-affected-tests.mjs', '--base', 'HEAD', '--out', out, '--lane-out', lane, '--explain'], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout.trim().split('\n').pop()).toBe('mode=affected');
    const always = fs.readFileSync(lane, 'utf8').split('\n').filter(Boolean);
    const explained = /^always-on test files \(the package graph cannot place them\): (\d+)$/m.exec(run.stdout);
    expect(always.length).toBe(Number(explained?.[1]));
    expect(always.length).toBeGreaterThan(0);
    for (const file of always) expect(run.stdout).toContain(`  - ${file}: `);
    const filters = fs.readFileSync(out, 'utf8').trim().split('\n');
    expect(always.every((file) => filters.some((f) => file.toLowerCase().includes(f.toLowerCase())))).toBe(true);
    const bare = spawnSync(process.execPath, ['scripts/select-affected-tests.mjs', '--base', 'HEAD', '--out', out, '--lane-out'], { cwd: repoRoot, encoding: 'utf8' });
    expect(bare.status).toBe(2);
  });

  it('answers "could not decide" with a non-zero exit, never a verdict', () => {
    const run = spawnSync(process.execPath, ['scripts/select-affected-tests.mjs', '--base', 'no-such-ref-12214', '--explain'], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    expect(run.status).toBe(2);
    expect(run.stdout).not.toMatch(/^mode=/m);
  });
});

// objectui ci.yml's `test` job wired this selector; objectstack#25712 retired
// these pins with that file, and objectstack#25868 wired the selector into the
// root `test-ui` job that replaced it, so they read that job now.
describe("the root ci.yml's Test UI job wires the selector fail-open (objectui#12214, objectstack#25868)", () => {
  const code = withoutComments(rootCi());
  const job = jobBlock(code, UI_JOBS.test);

  it('runs the full battery hourly on main, beside push', () => {
    expect(triggerBlock(code)).toMatch(/^ {2}schedule:\n {4}- cron: '[^']+'$/m);
  });

  it('selects only on pull_request and merge_group, and treats every other event as full', () => {
    const step = job.slice(job.indexOf('- name: Select the tests this change affects'));
    expect(step).toMatch(/pull_request\)\n\s+if \[ -n "\$PR_BASE_REF" \]; then\n\s+base=\$\(git merge-base "refs\/remotes\/origin\/\$PR_BASE_REF" HEAD\) \|\| base=''/);
    expect(step).toMatch(/merge_group\) base="\$QUEUE_BASE"/);
    expect(step).toMatch(/\*\)\n\s+echo 'mode=full' >> "\$GITHUB_OUTPUT"/);
  });

  it('turns a selector that cannot decide into a full run, not a skip', () => {
    const step = job.slice(job.indexOf('- name: Select the tests this change affects'));
    expect(step).toContain('|| status=$?');
    expect(step).toMatch(/verdict='mode=full'/);
    // objectui#6221: the status must not be swallowed by a command substitution.
    expect(step).not.toMatch(/\$\(node ui\/scripts\/select-affected-tests\.mjs/);
  });

  // objectstack#22034: the checkout is depth 1 and a step of its own fetches
  // HEAD's whole ancestry and the base branch, not `fetch-depth: 0`'s every
  // head and tag. Without it the select step below finds no origin/<base> and
  // no merge base, and quietly runs the full suite.
  it('fetches the history the diff base needs before it selects', () => {
    const checkout = job.indexOf('uses: actions/checkout@');
    const fetch = job.indexOf("- name: Fetch this commit's history and the base branch");
    const select = job.indexOf('- name: Select the tests this change affects');
    expect(checkout).toBeGreaterThan(-1);
    expect(fetch).toBeGreaterThan(checkout);
    expect(select).toBeGreaterThan(fetch);
    const step = job.slice(fetch, select);
    // objectstack#34561: the five jobs' step bodies are one script, whose
    // attempts are bounded by silence so a stalled fetch is retried.
    expect(step).toContain('PR_BASE_REF: ${{ github.event.pull_request.base.ref }}');
    expect(step).toContain('run: bash scripts/ci/fetch-history.sh');
    const body = fetchHistoryScript();
    // objectstack#40427: the unshallow is blobless; the history readers' answers are byte-identical (probe report 7516430536).
    expect(body).toContain('deepen=(--unshallow --filter=blob:none)');
    expect(body).toContain('fetch_once fetch --progress --no-tags ${deepen[@]+"${deepen[@]}"} origin "$head" "${refspecs[@]}"');
    expect(body).toContain("refspecs=('+refs/heads/main:refs/remotes/origin/main')");
    expect(body).toContain('refspecs+=("+refs/heads/$PR_BASE_REF:refs/remotes/origin/$PR_BASE_REF")');
  });

  it('keeps the matrix width and the full-suite command for the full battery', () => {
    // The width is the job's own `shard:` list, read by the monorepo's one reader of
    // shard sizes (it refuses any other spelling); every `/N` the job's run step
    // spells must be that width.
    const shards = shardTotal(rootCi(), UI_JOBS.test);
    const header = `- name: Run the ui tests (shard \${{ matrix.shard }}/${shards})`;
    expect(job).toContain(header);
    const run = job.slice(job.indexOf(header));
    expect(run).toContain(`${uiRun('test')} --shard=\${{ matrix.shard }}/${shards}`);
    expect(run).toContain('pnpm --dir ui exec vitest run --reporter=default --reporter=github-actions "${ran[@]}" "${files[@]}"');
  });
});

// objectstack#22034: the four root ci.yml jobs that read git history check out
// at depth 1 and fetch only HEAD's ancestry and the base branch, in one step
// that is the same in all four. `fetch-depth: 0` fetched every head and every
// tag; a checkout that grows it back passes every other gate and silently
// undoes the measurement the fetch step's budget was sized from.
describe("the root ci.yml's history readers check out at depth 1, then fetch (objectstack#22034)", () => {
  type Step = { name?: string; uses?: string; with?: Record<string, unknown>; 'timeout-minutes'?: number; run?: string; env?: Record<string, string> };
  const jobs = (parseYaml(rootCi()) as { jobs: Record<string, { 'timeout-minutes'?: number; steps: Step[] }> }).jobs;
  const FETCH = "Fetch this commit's history and the base branch";
  // Each job's first step that reads history: the fetch must come before it.
  const FIRST_READER: Record<string, string> = {
    'test-plan': "Plan this run's Test Core shards",
    test: "Compute this shard's package set",
    [UI_JOBS.test]: 'Select the tests this change affects',
    [UI_JOBS.typeCheck]: 'check:lockfile-integrity — compare this pull request\'s lockfile with its merge base',
  };

  for (const [job, reader] of Object.entries(FIRST_READER)) {
    it(`${job}: depth-1 checkout, the fetch step next, then the first reader`, () => {
      const steps = jobs[job]?.steps ?? [];
      expect(steps.length, `ci.yml has no job ${job}`).toBeGreaterThan(0);
      const checkout = steps.findIndex((s) => s.uses?.startsWith('actions/checkout@'));
      expect(checkout, `${job} has no actions/checkout step`).toBeGreaterThan(-1);
      expect(steps[checkout].with?.['fetch-depth'], `${job}'s checkout sets fetch-depth`).toBeUndefined();
      expect(steps[checkout + 1]?.name, `${job}: the step after the checkout is not the fetch`).toBe(FETCH);
      const first = steps.findIndex((s) => s.name === reader);
      expect(first, `${job} has no step named ${reader}`).toBeGreaterThan(checkout + 1);
      // Each job sizes its own budget inside its wall (the `test` job's FETCH
      // BUDGET comment): never under the healthy floor, never the whole wall.
      const budget = steps[checkout + 1]['timeout-minutes'];
      const wall = jobs[job]['timeout-minutes'];
      expect(typeof budget, `${job}'s fetch step has no timeout-minutes`).toBe('number');
      expect(budget).toBeGreaterThanOrEqual(8);
      expect(typeof wall, `${job} has no job wall`).toBe('number');
      expect(budget!).toBeLessThan(wall!);
    });
  }

  it('the fetch step is one step, the same in all four jobs but for its budget', () => {
    const copies = Object.keys(FIRST_READER).map((job) => {
      const copy: Step = { ...jobs[job].steps.find((s) => s.name === FETCH) };
      delete copy['timeout-minutes'];
      return copy;
    });
    expect(copies[0]).toHaveProperty('run');
    for (const copy of copies) expect(copy).toEqual(copies[0]);
    // objectstack#34561: one body, in scripts/ci/fetch-history.sh.
    expect(copies[0]?.run).toBe('bash scripts/ci/fetch-history.sh');
    expect(fetchHistoryScript()).toContain('git "$@" < /dev/null > "$log" 2>&1 &');
  });
});
