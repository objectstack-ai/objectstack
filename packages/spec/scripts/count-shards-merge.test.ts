// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 120 — spawns the real producer once per single-cause fixture: each case runs the real strictness gate and its generator on a small git repository with one cause for its verdict; no CI reading exists yet, so the number is a local reading of 47.6 s x 1.96 (the CI to local ratio of check-liveness.test.ts, 425.6 s to 217.5 s) x 1.25, rounded up. Re-measure it on the first hourly run
//
// Two changes that each move a count in ONE directory, asked of git the way GitHub
// asks it: a plain three-way merge with no merge driver.
//
// WHY THIS TEST SPAWNS GIT. The defect was never in the counting, it was in a MERGE.
// The strictness counts were a generated file per source directory, and two changes
// to one directory met on its one number line: they conflicted when the deltas
// differed, and merged clean and WRONG when they were equal, which then failed in
// the merge queue. This file used to pin exactly that as its lit control ("two moves
// in the SAME directory still conflict"). Nothing is committed now, so the same pair
// must merge clean, and the gate must pass on the merged tree.
//
// WHY IT RUNS THE REAL SCRIPTS. The fixture is a small repository that carries a
// copy of the gate, the generator and their libraries, so `gen:` and `check:` run
// exactly as an author and CI run them. The routed `.gitattributes` is the real one,
// and no driver is registered, which is what GitHub's merge sees.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

/** Hermetic: no inherited `GIT_*`, no global or system git config, and none of the CI run's own event. */
const ENV: NodeJS.ProcessEnv = (() => {
  const env = gitFreeEnv();
  for (const k of Object.keys(env)) if (k.startsWith('GITHUB_')) delete env[k];
  env.GIT_CONFIG_GLOBAL = '/dev/null';
  env.GIT_CONFIG_SYSTEM = '/dev/null';
  env.GIT_CONFIG_NOSYSTEM = '1';
  return env;
})();

const GIT_ARGS = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false'];

interface Ran { status: number | null; output: string }

const LEDGER = 'docs/audits/2026-07-unknown-key-strictness-ledger.md';
const RETIRED = 'docs/audits/2026-07-unknown-key-strictness-ledger.counts';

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
  '.changeset/README.md': '# Changesets\n',
  '.gitignore': 'node_modules\n',
};

class FixtureRepo {
  readonly root = mkdtempSync(path.join(tmpdir(), 'os-count-merge-'));

  constructor() {
    for (const f of ['scripts/git-env.mjs', 'scripts/invoked-as.mjs', '.gitattributes']) this.write(f, readFileSync(path.join(REPO, f), 'utf8'));
    this.write('packages/spec/package.json', '{ "name": "fixture", "type": "module", "version": "1.0.0" }\n');
    for (const f of ['lib', 'check-strictness-ledger.mts', 'build-strictness-ledger-counts.mts']) {
      cpSync(path.join(HERE, f), path.join(this.root, 'packages/spec/scripts', f), {
        recursive: true,
        filter: (src) => !src.endsWith('.test.ts'),
      });
    }
    symlinkSync(path.join(REPO, 'packages/spec/node_modules'), path.join(this.root, 'packages/spec/node_modules'));
    for (const [f, text] of Object.entries(BASE)) this.write(f, text);
    this.must('init', '-q', '-b', 'work');
    this.commit('base');
    this.must('update-ref', 'refs/remotes/origin/main', 'HEAD');
    // A no-op while no count is committed. It is here so the fixture's base is
    // complete for any generator that does write a file.
    this.gen();
    this.commit('generated');
    this.must('update-ref', 'refs/remotes/origin/main', 'HEAD');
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

  script(name: string, env: NodeJS.ProcessEnv = {}, root = this.root): Ran {
    const cwd = path.join(root, 'packages/spec');
    const r = spawnSync(process.execPath, [TSX, `scripts/${name}`], { cwd, encoding: 'utf8', env: { ...ENV, ...env } });
    if (r.error) throw r.error;
    return { status: r.status, output: `${r.stdout}${r.stderr}` };
  }

  gen(): Ran {
    return this.script('build-strictness-ledger-counts.mts');
  }

  check(env: NodeJS.ProcessEnv = {}): Ran {
    return this.script('check-strictness-ledger.mts', env);
  }

  /** A branch cut from `base` as an author makes one: edit, write the changeset, run `gen:`, commit. */
  author(name: string, edits: Record<string, string>): void {
    this.must('checkout', '-qf', '-B', name, 'base');
    for (const [f, text] of Object.entries(edits)) this.write(f, text);
    this.write(`.changeset/${name}.md`, `---\n'@objectstack/spec': minor\n---\n\nfeat(spec): ${name}\n`);
    const r = this.gen();
    expect(r.status, r.output).toBe(0);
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

/** The event file a CI run hands the gate. */
function event(repo: FixtureRepo, name: string, payload: unknown): NodeJS.ProcessEnv {
  const file = path.join(repo.root, '.git', `${name}.event.json`);
  writeFileSync(file, JSON.stringify(payload));
  return { GITHUB_EVENT_NAME: name, GITHUB_EVENT_PATH: file };
}

/** Judge the working tree as the queue does when `base` is the commit below it. */
const queued = (base: string) => repo.check(event(repo, 'merge_group', { merge_group: { base_sha: base } }));

const API_EXPORT = 'packages/spec/src/api/export.zod.ts';
const API_IMPORT = 'packages/spec/src/api/import.zod.ts';

let repo: FixtureRepo;
beforeAll(() => {
  repo = new FixtureRepo();
}, 60_000);
afterAll(() => repo.dispose());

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

    const first = repo.land('base', 'a');
    expect(first.conflicted).toEqual([]);
    const second = repo.land(first.commit, 'b');
    expect(second.conflicted).toEqual([]);

    // The queue builds `b` on top of `a`, and `origin/main` is still behind both.
    repo.must('checkout', '-qf', '--detach', second.commit);
    const r = queued(first.commit);
    expect(r.status, r.output).toBe(0);
  });

  it('passes on one queue group that lands both, measured from below both', () => {
    repo.author('a', pairs[0].a);
    repo.author('b', pairs[0].b);
    const { commit } = repo.land(repo.land('base', 'a').commit, 'b');
    repo.must('checkout', '-qf', '--detach', commit);
    const r = queued(repo.must('rev-parse', 'base'));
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

describe('a moved count needs the author\'s confirmation', () => {
  /** An added schema with a changeset that says nothing about it. */
  const unconfirmed = () => {
    repo.must('checkout', '-qf', '-B', 'c', 'base');
    repo.write(API_IMPORT, module_('ImportA', 'ImportB'));
    repo.write('.changeset/c.md', '---\n\'@objectstack/spec\': minor\n---\n\nfeat(spec): c\n');
    return repo.commit('c');
  };

  it('fails without it, and names the count, the file that moved it and the command', () => {
    unconfirmed();
    const r = repo.check();
    expect(r.status, r.output).toBe(1);
    expect(r.output).toContain('api/ sites');
    expect(r.output).toContain('api/import.zod.ts (+1)');
    expect(r.output).toContain('gen:strictness-ledger');
  });

  it('fails again when the count moves on after the confirmation', () => {
    repo.author('c', { [API_IMPORT]: module_('ImportA', 'ImportB') });
    expect(repo.read('.changeset/c.md')).toContain('<!-- strictness-count: api/ sites +1 -->');
    repo.write(API_IMPORT, module_('ImportA', 'ImportB', 'ImportC'));
    expect(repo.check().status).toBe(1);
    expect(repo.gen().status).toBe(0);
    expect(repo.read('.changeset/c.md')).toContain('<!-- strictness-count: api/ sites +2 -->');
    expect(repo.read('.changeset/c.md')).not.toContain('sites +1');
  });

  it('fails on the pull request itself: a shallow checkout of the merge ref, nothing else fetched', () => {
    const head = unconfirmed();
    const merge = repo.must('commit-tree', `${head}^{tree}`, '-p', 'base', '-p', head, '-m', 'merge ref');
    repo.must('update-ref', 'refs/pull/1/merge', merge);

    const clone = mkdtempSync(path.join(tmpdir(), 'os-count-merge-pr-'));
    try {
      const git = (...args: string[]) => {
        const r = spawnSync('git', [...GIT_ARGS, ...args], { cwd: clone, encoding: 'utf8', env: ENV });
        expect(r.status, `${args.join(' ')}\n${r.stderr}`).toBe(0);
        return r.stdout.trim();
      };
      git('init', '-q');
      git('remote', 'add', 'origin', `file://${repo.root}`);
      git('fetch', '-q', '--no-tags', '--depth=1', 'origin', 'refs/pull/1/merge');
      git('checkout', '-qf', '--detach', 'FETCH_HEAD');
      expect(git('rev-parse', '--is-shallow-repository')).toBe('true');
      symlinkSync(path.join(REPO, 'packages/spec/node_modules'), path.join(clone, 'packages/spec/node_modules'));

      const env = event(repo, 'pull_request', { pull_request: { base: { ref: 'main' }, head: { sha: head } } });
      const r = repo.script('check-strictness-ledger.mts', env, clone);
      expect(r.status, r.output).toBe(1);
      expect(r.output).toContain('api/ sites');
    } finally {
      rmSync(clone, { recursive: true, force: true });
    }
  });

  it('never passes when the base cannot be read', () => {
    repo.must('checkout', '-qf', '--detach', 'base');
    const main = repo.must('rev-parse', 'refs/remotes/origin/main');
    repo.must('update-ref', '-d', 'refs/remotes/origin/main');
    try {
      const r = repo.check();
      expect(r.status, r.output).toBe(1);
      expect(r.output).toContain('NOT MEASURED');
    } finally {
      repo.must('update-ref', 'refs/remotes/origin/main', main);
    }
  });

  it('does not ask a revert to confirm what it takes back', () => {
    repo.author('c', { [API_IMPORT]: module_('ImportA', 'ImportB') });
    const { commit } = repo.land('base', 'c');
    repo.must('checkout', '-qf', '--detach', commit);
    repo.must('revert', '--no-edit', commit);
    const r = queued(commit);
    expect(r.status, r.output).toBe(0);
  });
});

describe('a changeset that has already landed', () => {
  const LANDED = '.changeset/landed.md';
  const REWORDED = '---\n\'@objectstack/spec\': minor\n---\n\nfeat(spec): landed, said better\n';

  /** Main with one confirmed schema on it. The next change starts here. */
  let main: string;
  let landedText: string;
  beforeAll(() => {
    repo.author('landed', { [API_IMPORT]: module_('ImportA', 'ImportB') });
    main = repo.land('base', 'landed').commit;
    landedText = repo.read(LANDED);
    expect(landedText).toContain('api/ sites +1 -->');
  });
  beforeEach(() => startFrom(main));
  afterEach(() => {
    repo.must('clean', '-qfd');
    repo.must('update-ref', 'refs/remotes/origin/main', 'base');
  });

  function startFrom(commit: string): void {
    repo.must('checkout', '-qf', '-B', 'next', commit);
    repo.must('update-ref', 'refs/remotes/origin/main', commit);
  }

  /** A schema of the next change's own, with a changeset that does not confirm it yet. */
  const ownSchema = () => {
    repo.write(API_EXPORT, module_('ExportA', 'ExportB', 'ExportC', 'ExportD'));
    repo.write('.changeset/next.md', '---\n\'@objectstack/spec\': minor\n---\n\nfeat(spec): next\n');
  };

  /** `gen:` confirms the own schema in its own changeset, once, and leaves every other changeset alone. */
  const confirmsOnlyItsOwn = (base: string) => {
    const others = () => repo.must('diff', base, '--', '.changeset', ':!.changeset/next.md');
    const before = others();
    expect(queued(base).status).toBe(1);
    const r = repo.gen();
    expect(r.status, r.output).toBe(0);
    expect(repo.read('.changeset/next.md').match(/strictness-count: .*/g)).toEqual(['strictness-count: api/ sites +1 -->']);
    expect(others()).toBe(before);
    const green = queued(base);
    expect(green.status, green.output).toBe(0);
  };

  it('can be reworded and lose its line: no count moved, so nothing is owed', () => {
    repo.write(LANDED, REWORDED);
    const r = queued(main);
    expect(r.status, r.output).toBe(0);
    expect(repo.gen().status).toBe(0);
    expect(repo.read(LANDED)).toBe(REWORDED);
  });

  it('can be reworded and lose its line beside a schema of the change\'s own', () => {
    repo.write(LANDED, REWORDED);
    ownSchema();
    confirmsOnlyItsOwn(main);
  });

  it('confirms nothing for the next change when it is only renamed', () => {
    repo.must('mv', LANDED, '.changeset/another-name.md');
    ownSchema();
    confirmsOnlyItsOwn(main);
  });

  it('comes back when a release commit is reverted: nothing is owed, and it keeps its bytes', () => {
    repo.must('rm', '-q', LANDED);
    repo.write('packages/spec/package.json', '{ "name": "fixture", "type": "module", "version": "1.1.0" }\n');
    const release = repo.commit('chore: version packages');
    expect(queued(main).status).toBe(0);

    startFrom(release);
    repo.must('revert', '--no-edit', release);
    const r = queued(release);
    expect(r.status, r.output).toBe(0);
    expect(repo.gen().status).toBe(0);
    expect(repo.read(LANDED)).toBe(landedText);

    // Its line is about a count that is on the base, so it does not confirm this one.
    ownSchema();
    confirmsOnlyItsOwn(release);
    expect(repo.read(LANDED)).toBe(landedText);
  });

  it('comes back when a revert is reverted: it confirms its own schema again, and keeps its bytes', () => {
    repo.must('revert', '--no-edit', main);
    const reverted = repo.must('rev-parse', 'HEAD');
    startFrom(reverted);
    repo.must('revert', '--no-edit', reverted);
    const r = queued(reverted);
    expect(r.status, r.output).toBe(0);

    ownSchema();
    confirmsOnlyItsOwn(reverted);
    expect(repo.read(LANDED)).toBe(landedText);
  });
});

describe('a branch cut before the count files were deleted', () => {
  it('conflicts once, is told what to run, and that repairs it in the middle of the merge', () => {
    // The history an open pull request has: its base carries the count file.
    repo.must('checkout', '-qf', '-B', 'old-base', 'base');
    repo.write(`${RETIRED}/api.md`, '| `api/` | 4 |\n');
    const oldBase = repo.commit('old base');

    repo.must('checkout', '-qf', '-B', 'old-pr', oldBase);
    repo.write(API_IMPORT, module_('ImportA', 'ImportB'));
    repo.write(`${RETIRED}/api.md`, '| `api/` | 5 |\n');
    repo.write('.changeset/old-pr.md', '---\n\'@objectstack/spec\': minor\n---\n\nfeat(spec): old\n');
    repo.commit('old pr');

    // Main deletes the file, and then somebody else's schema lands.
    repo.must('checkout', '-qf', '-B', 'new-main', oldBase);
    repo.must('rm', '-rq', RETIRED);
    repo.write(API_EXPORT, module_('ExportA', 'ExportB', 'ExportC', 'ExportD'));
    const newMain = repo.commit('new main');
    const main = repo.must('rev-parse', 'refs/remotes/origin/main');
    repo.must('update-ref', 'refs/remotes/origin/main', newMain);
    try {
      repo.must('checkout', '-qf', 'old-pr');
      expect(repo.git('merge', '--no-edit', 'refs/remotes/origin/main').status).toBe(1);
      const red = repo.check();
      expect(red.status).toBe(1);
      const commands = [...red.output.matchAll(/→ (git add .*)$/gm)].map((m) => m[1]);
      expect(red.output).toContain('→ pnpm --filter @objectstack/spec gen:strictness-ledger');
      expect(commands).toHaveLength(1);

      expect(repo.gen().status).toBe(0);
      mkdirSync(path.join(repo.root, 'packages/spec/liveness'), { recursive: true });
      repo.write('packages/spec/liveness/README.md', '\n');
      repo.must(...commands[0].split(' ').slice(1));
      repo.must('commit', '-q', '--no-edit');

      expect(existsSync(path.join(repo.root, RETIRED))).toBe(false);
      // Its own schema, and not the one that came in with the merge.
      expect(repo.read('.changeset/old-pr.md')).toContain('api/ sites +1 -->');
      const green = repo.check();
      expect(green.status, green.output).toBe(0);
    } finally {
      repo.must('update-ref', 'refs/remotes/origin/main', main);
    }
  });
});
