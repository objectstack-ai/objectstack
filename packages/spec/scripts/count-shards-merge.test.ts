// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 17 — spawns the real producer once per single-cause fixture: each case runs a real gate on a small git repository with one cause for its verdict; no CI reading exists yet, so the number is a local reading of 6.8 s x 1.96 (the CI to local ratio of check-liveness.test.ts, 425.6 s to 217.5 s) x 1.25, rounded up. Re-measure it on the first hourly run
//
// Two changes that each move a count in ONE directory, or of ONE liveness type, asked
// of git the way GitHub asks it: a plain three-way merge with no merge driver.
//
// WHY THIS TEST SPAWNS GIT. The defect was never in the counting, it was in a MERGE.
// The strictness and liveness counts were generated files, one per source directory
// and one per type. Two changes to one unit met on its one number line: they
// conflicted when the deltas differed, and merged clean and WRONG when they were
// equal, which then failed in the merge queue. This file used to pin exactly that as
// its lit control ("two moves in the SAME directory still conflict"). No count is
// committed now, so the same pair must merge clean, and the gate must pass on the
// merged tree with nobody regenerating.
//
// WHY IT RUNS THE REAL SCRIPTS. The fixture is a small repository that carries a copy
// of the strictness gate and its libraries, and the real liveness gate reads the
// fixture's ledger. The routed `.gitattributes` is the real one, and no driver is
// registered, which is what GitHub's merge sees.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { gitFreeEnv } from '../../../scripts/git-env.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');
const TSX = createRequire(import.meta.url).resolve('tsx/cli');

/** Hermetic: no inherited `GIT_*`, no global or system git config. */
const ENV: NodeJS.ProcessEnv = (() => {
  const env = gitFreeEnv();
  env.GIT_CONFIG_GLOBAL = '/dev/null';
  env.GIT_CONFIG_SYSTEM = '/dev/null';
  env.GIT_CONFIG_NOSYSTEM = '1';
  return env;
})();

const GIT_ARGS = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false'];

interface Ran { status: number | null; output: string }

const LEDGER = 'docs/audits/2026-07-unknown-key-strictness-ledger.md';
const RETIRED = 'docs/audits/2026-07-unknown-key-strictness-ledger.counts';
const LIVENESS = 'packages/spec/liveness';

const schema = (name: string) => `export const ${name}Schema = strictObject({ id: z.string() });\n`;
const module_ = (...names: string[]) => `import { z } from 'zod';\n\n${names.map(schema).join('\n// ---\n\n')}`;

/** `api/` is counted only; `ui/` is triaged, one row per file. */
const BASE: Record<string, string> = {
  [LEDGER]: [
    '# Ledger',
    '',
    '### `ui/` — file-level triage',
    '',
    '| File | Class | Evidence |',
    '|---|---|---|',
    '| `page.zod.ts` | authorable | x |',
    '| `view.zod.ts` | authorable | x |',
    '',
  ].join('\n'),
  'packages/spec/src/api/export.zod.ts': module_('ExportA', 'ExportB', 'ExportC'),
  'packages/spec/src/api/import.zod.ts': module_('ImportA'),
  'packages/spec/src/ui/page.zod.ts': module_('Page'),
  'packages/spec/src/ui/view.zod.ts': module_('View'),
  '.gitignore': 'node_modules\n',
};

class FixtureRepo {
  readonly root = mkdtempSync(path.join(tmpdir(), 'os-count-merge-'));

  constructor() {
    this.write('.gitattributes', readFileSync(path.join(REPO, '.gitattributes'), 'utf8'));
    this.write('packages/spec/package.json', '{ "name": "fixture", "type": "module" }\n');
    for (const f of ['lib', 'check-strictness-ledger.mts']) {
      cpSync(path.join(HERE, f), path.join(this.root, 'packages/spec/scripts', f), {
        recursive: true,
        filter: (src) => !src.endsWith('.test.ts'),
      });
    }
    cpSync(path.join(REPO, LIVENESS), path.join(this.root, LIVENESS), { recursive: true });
    symlinkSync(path.join(REPO, 'packages/spec/node_modules'), path.join(this.root, 'packages/spec/node_modules'));
    for (const [f, text] of Object.entries(BASE)) this.write(f, text);
    this.must('init', '-q', '-b', 'work');
    this.commit('base');
    this.must('tag', 'base');
  }

  write(file: string, text: string): void {
    mkdirSync(path.dirname(path.join(this.root, file)), { recursive: true });
    writeFileSync(path.join(this.root, file), text);
  }

  read(file: string): string {
    return readFileSync(path.join(this.root, file), 'utf8');
  }

  git(...args: string[]): { status: number | null; stdout: string; stderr: string } {
    const r = spawnSync('git', [...GIT_ARGS, ...args], { cwd: this.root, encoding: 'utf8', env: ENV });
    if (r.error) throw r.error;
    return r;
  }

  must(...args: string[]): string {
    const r = this.git(...args);
    expect(r.status, `git ${args.join(' ')}\n${r.stdout}${r.stderr}`).toBe(0);
    return r.stdout.trim();
  }

  commit(message: string): string {
    this.must('add', '-A');
    this.must('commit', '-q', '--allow-empty', '-m', message);
    return this.must('rev-parse', 'HEAD');
  }

  private run(cwd: string, ...args: string[]): Ran {
    const r = spawnSync(process.execPath, [TSX, ...args], { cwd, encoding: 'utf8', env: ENV });
    if (r.error) throw r.error;
    return { status: r.status, output: `${r.stdout}${r.stderr}` };
  }

  /** The fixture's own copy of the strictness gate, on the fixture's tree. */
  check(): Ran {
    return this.run(path.join(this.root, 'packages/spec'), 'scripts/check-strictness-ledger.mts');
  }

  /** The real liveness gate, on the fixture's ledger. */
  checkLiveness(): Ran {
    return this.run(path.join(REPO, 'packages/spec'), 'scripts/liveness/check-liveness.mts', '--ledger-root', path.join(this.root, LIVENESS));
  }

  /** A branch cut from `base`, with these edits and nothing generated. */
  author(name: string, edits: Record<string, string>): void {
    this.must('checkout', '-qf', '-B', name, 'base');
    for (const [f, text] of Object.entries(edits)) this.write(f, text);
    this.commit(name);
  }

  /** Land `branch` on `onto` the way the queue does: merge, then one squash commit with one parent. */
  land(onto: string, branch: string): { conflicted: string[]; commit: string } {
    const r = this.git('merge-tree', '--write-tree', '--name-only', '--no-messages', onto, branch);
    const [tree = '', ...conflicted] = r.stdout.trim().split('\n').filter(Boolean);
    return { conflicted, commit: r.status === 0 ? this.must('commit-tree', tree, '-p', onto, '-m', branch) : '' };
  }

  dispose(): void {
    rmSync(this.root, { recursive: true, force: true });
  }
}

const API_EXPORT = 'packages/spec/src/api/export.zod.ts';
const API_IMPORT = 'packages/spec/src/api/import.zod.ts';

let repo: FixtureRepo;
beforeAll(() => {
  repo = new FixtureRepo();
}, 60_000);
afterAll(() => repo.dispose());

/** Land `a` and then `b`, as the queue does, and check out the result. Both must merge clean. */
function landBoth(): void {
  const first = repo.land('base', 'a');
  expect(first.conflicted).toEqual([]);
  const second = repo.land(first.commit, 'b');
  expect(second.conflicted).toEqual([]);
  repo.must('checkout', '-qf', '--detach', second.commit);
}

describe('two changes that each add a schema under one directory, no merge driver', () => {
  it('has the real attributes and no driver: this is GitHub\'s merge, not ours', () => {
    expect(repo.git('config', '--get', 'merge.os-regen.driver').status).toBe(1);
    expect(repo.read('.gitattributes')).toContain('merge=os-regen');
  });

  const pairs: Array<{ title: string; a: Record<string, string>; b: Record<string, string> }> = [
    {
      // Both wrote the same number, so git took the line once: clean and wrong.
      title: 'two files, the same distance',
      a: { [API_EXPORT]: module_('ExportA', 'ExportB', 'ExportC', 'ExportD') },
      b: { [API_IMPORT]: module_('ImportA', 'ImportB') },
    },
    {
      // Different numbers on one line: a conflict.
      title: 'two files, different distances',
      a: { [API_EXPORT]: module_('ExportA', 'ExportB', 'ExportC', 'ExportD') },
      b: { [API_IMPORT]: module_('ImportA', 'ImportB', 'ImportC') },
    },
    {
      // The case one entry per source file would still get wrong.
      title: 'one source file, two places in it',
      a: { [API_EXPORT]: `${module_('ExportA', 'ExportB', 'ExportC')}\n${schema('ExportLast')}` },
      b: { [API_EXPORT]: module_('ExportFirst', 'ExportA', 'ExportB', 'ExportC') },
    },
    {
      title: 'a triaged directory, counted per file and posture',
      a: { 'packages/spec/src/ui/page.zod.ts': module_('Page', 'PageB') },
      b: { 'packages/spec/src/ui/view.zod.ts': module_('View', 'ViewB') },
    },
  ];

  it.each(pairs)('$title: merges clean, and the gate passes on the result', ({ a, b }) => {
    repo.author('a', a);
    repo.author('b', b);
    landBoth();
    const r = repo.check();
    expect(r.status, r.output).toBe(0);
  });

  // THE LIT CONTROL. A pair that edits one line of one source file is a real
  // conflict, so a clean result above is not a harness that cannot see one.
  it('two edits of the same source line still conflict, on that file and nowhere else', () => {
    for (const [branch, name] of [['a', 'ImportX'], ['b', 'ImportY']]) {
      repo.must('checkout', '-qf', '-B', branch, 'base');
      repo.write(API_IMPORT, module_(name));
      repo.commit(branch);
    }
    expect(repo.land('a', 'b').conflicted).toEqual([API_IMPORT]);
  });
});

describe('two changes that each move a count of one liveness type, no merge driver', () => {
  it('merges clean, and the gate passes on the result', () => {
    const file = `${LIVENESS}/object.json`;
    const dead = (text: string, prop: string) => {
      const ledger = JSON.parse(text);
      expect(ledger.props[prop].status, `repoint this case: object.${prop} is not live`).toBe('live');
      ledger.props[prop].status = 'dead';
      return `${JSON.stringify(ledger, null, 2)}\n`;
    };
    const shipped = repo.must('show', `base:${file}`);
    repo.author('a', { [file]: dead(shipped, 'label') });
    repo.author('b', { [file]: dead(shipped, 'highlightFields') });
    landBoth();

    const { props } = JSON.parse(repo.read(file));
    expect([props.label.status, props.highlightFields.status]).toEqual(['dead', 'dead']);
    const r = repo.checkLiveness();
    expect(r.status, r.output).toBe(0);
  });
});

describe('a branch cut before the count files were deleted', () => {
  it('conflicts once, on the count file, and the printed command repairs it in the middle of the merge', () => {
    // The history an open pull request has: its base carries the count file.
    repo.must('checkout', '-qf', '-B', 'old-base', 'base');
    repo.write(`${RETIRED}/api.md`, '| `api/` | 4 |\n');
    const oldBase = repo.commit('old base');

    repo.must('checkout', '-qf', '-B', 'old-pr', oldBase);
    repo.write(API_IMPORT, module_('ImportA', 'ImportB'));
    repo.write(`${RETIRED}/api.md`, '| `api/` | 5 |\n');
    repo.commit('old pr');

    // Main deletes the file, and then somebody else's schema lands.
    repo.must('checkout', '-qf', '-B', 'new-main', oldBase);
    repo.must('rm', '-rq', RETIRED);
    repo.write(API_EXPORT, module_('ExportA', 'ExportB', 'ExportC', 'ExportD'));
    repo.commit('new main');

    repo.must('checkout', '-qf', 'old-pr');
    expect(repo.git('merge', '--no-edit', 'new-main').status).toBe(1);
    expect(repo.must('diff', '--name-only', '--diff-filter=U')).toBe(`${RETIRED}/api.md`);

    const red = repo.check();
    expect(red.status, red.output).toBe(1);
    const command = red.output.match(/→ (rm -rf .*)$/m)?.[1];
    expect(command, red.output).toBeDefined();
    const ran = spawnSync('sh', ['-c', command!], { cwd: repo.root, encoding: 'utf8', env: ENV });
    expect(ran.status, ran.stderr).toBe(0);
    repo.must('commit', '-q', '--no-edit');

    expect(existsSync(path.join(repo.root, RETIRED))).toBe(false);
    const green = repo.check();
    expect(green.status, green.output).toBe(0);
  });
});
