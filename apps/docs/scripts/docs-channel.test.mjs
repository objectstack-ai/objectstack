import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { CHANNELS, branchProblem, liveProblem, pageUrl, refuseRun, releaseBranch, yamlScalar } from './docs-channel.mjs';

const MAIN = 'refs/heads/main';
const SCRIPT = fileURLToPath(new URL('./docs-channel.mjs', import.meta.url));
const TAG = '@objectstack/spec@1.0.0';

test('a run without the deploy token is refused', () => {
  assert.throws(() => refuseRun({ ref: MAIN, hasToken: false }), /VERCEL_TOKEN/);
  assert.doesNotThrow(() => refuseRun({ ref: MAIN, hasToken: true }));
});

test('only main may deploy, a release branch in the picker no more than any other', () => {
  for (const ref of ['refs/heads/claude/issue-1-x', 'refs/heads/docs-release/19', undefined]) {
    assert.throws(() => refuseRun({ ref, hasToken: true }), /runs only from main/);
  }
});

test('a latest with no release branch is refused, and the branch to cut is named', () => {
  assert.match(branchProblem({ latest: '20.0.0', branch: undefined }), /no branch docs-release\/20\b/);
});

test('a release branch that describes another version is refused', () => {
  assert.match(branchProblem({ latest: '19.0.1', branch: { release: '19.0.0' } }), /docs-release\/19 describes 19\.0\.0/);
  assert.match(branchProblem({ latest: '19.0.1', branch: { release: undefined } }), /no release/);
});

test('a branch with the right number and other content is refused, and says what differs', () => {
  const problem = (branch) => branchProblem({ latest: '19.0.1', branch: { release: '19.0.1', ...branch } });
  assert.equal(problem({ sameSpec: true, unreleasedPages: [] }), undefined);
  assert.match(problem({ sameSpec: false, unreleasedPages: [] }), /packages\/spec\/src is not the one of the tag\./);
  const pages = problem({ sameSpec: true, unreleasedPages: ['content/docs/new.mdx'] });
  assert.match(pages, /1 docs page\(s\) the tag does not have \(content\/docs\/new\.mdx\)/);
  assert.doesNotMatch(pages, /packages\/spec\/src/);
});

test('an unreadable or prerelease latest is refused, never guessed', () => {
  for (const latest of [undefined, '', '20.0.0-next.1']) assert.throws(() => releaseBranch(latest), /npm serves/);
});

test('only the released channel deploys to production', () => {
  assert.equal(CHANNELS.released.prod, '--prod');
  assert.equal(CHANNELS.next.prod, '');
  assert.notEqual(CHANNELS.next.origin, CHANNELS.released.origin);
});

test('the live check reads what a reader without an account gets', () => {
  const login = 'https://vercel.com/sso-api?url=x';
  assert.match(liveProblem({ channel: 'next', status: 302, location: login }), /Deployment Protection Exceptions/);
  assert.match(liveProblem({ channel: 'next', status: 401 }), /401.*Deployment Protection Exceptions/);
  assert.match(liveProblem({ channel: 'next', status: 404 }), /404/);
  assert.match(liveProblem({ channel: 'next', status: 200, robots: null }), /noindex/);
  assert.match(liveProblem({ channel: 'released', status: 200, robots: 'noindex' }), /noindex/);
  assert.equal(liveProblem({ channel: 'next', status: 200, robots: 'noindex' }), undefined);
  assert.equal(liveProblem({ channel: 'released', status: 200, robots: null }), undefined);
});

test('pages are listed under the address and the title the site gives them', () => {
  assert.equal(pageUrl('content/docs/index.mdx'), '/docs');
  assert.equal(pageUrl('content/docs/ai/index.mdx'), '/docs/ai');
  assert.equal(pageUrl('content/docs/ui/ui-spec.mdx'), '/docs/ui/ui-spec');
  assert.equal(yamlScalar(' "A \\"b\\": c"'), 'A "b": c');
  assert.equal(yamlScalar(" 'it''s'"), "it's");
  assert.equal(yamlScalar(' Plain — text'), 'Plain — text');
  for (const other of ['', ' >-', ' |', ' "Plugins" # short', " 'a' # b", ' Plugins # short']) {
    assert.throws(() => yamlScalar(other), /not a one-line title/);
  }
});

// The real script against a real repository: an origin with a release 1.0.0 and a
// `main` that moved on under the same number, and a clone as shallow as the
// deploy job's. Only npm is a stand-in.
describe('plan, on a repository between two releases', () => {
  const root = mkdtempSync(join(tmpdir(), 'docs-channel-'));
  const origin = join(root, 'origin');
  const clone = join(root, 'clone');
  const bin = join(root, 'bin');
  const env = {
    // A git hook exports the location of ITS repository, which outranks `cwd`.
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_AUTHOR_NAME: 'test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
    GIT_CONFIG_GLOBAL: '/dev/null',
    PATH: `${bin}:${process.env.PATH}`,
  };
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  const write = (file, text) => {
    mkdirSync(dirname(join(origin, file)), { recursive: true });
    writeFileSync(join(origin, file), text);
  };
  const commit = (message) => {
    git(origin, 'add', '-A');
    git(origin, 'commit', '-qm', message);
  };
  const npmAnswers = (script) => {
    writeFileSync(join(bin, 'npm'), `#!/bin/sh\n${script}\n`);
    chmodSync(join(bin, 'npm'), 0o755);
  };
  /** Runs the script in `cwd`, and returns what it printed and wrote. */
  const run = (cwd, ...args) => {
    const file = join(root, 'other.json');
    rmSync(file, { force: true });
    const withFile = args[0] === 'check' ? args : [...args, '--other-file', file];
    const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT, ...withFile], {
      cwd,
      env: { ...env, GITHUB_REF: MAIN, GITHUB_OUTPUT: '', VERCEL_TOKEN: 'x' },
      encoding: 'utf8',
    });
    return { status, stdout, stderr, other: existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined };
  };
  const planReleased = () => run(clone, 'plan', '--channel', 'released');
  /** `docs-release/1` as the runbook cuts it: the release's text, `main`'s site code. */
  const cut = () => {
    git(origin, 'checkout', '-qB', 'docs-release/1', TAG);
    git(origin, 'restore', '--source=main', '--staged', '--worktree', '--', '.', ':(exclude)content/docs', ':(exclude)packages/spec');
    commit('docs: docs-release/1 describes 1.0.0');
  };

  beforeAll(() => {
    mkdirSync(origin);
    mkdirSync(bin);
    npmAnswers('echo 1.0.0');
    git(origin, 'init', '-q', '-b', 'main');
    write('packages/spec/CHANGELOG.md', '# spec\n\n## 1.0.0\n');
    write('packages/spec/src/a.ts', 'export const a = 1;\n');
    write('packages/spec/src/migrations/registry.ts.template', 'export const MIGRATION_SUPPORT_FLOOR = 0;\n');
    write('packages/spec/src/kernel/protocol-version.ts', "export const PROTOCOL_VERSION = '1.0.0';\n");
    write('content/docs/index.mdx', '---\ntitle: Start\n---\n');
    write('content/docs/a.mdx', '---\ntitle: "A"\n---\n\n3 plugins\n');
    write('apps/docs/site.ts', 'old\n');
    commit('release');
    git(origin, 'tag', '-a', TAG, '-m', TAG);
    write('packages/spec/src/a.ts', 'export const a = 2;\n');
    write('content/docs/new.mdx', '---\ntitle: New\n---\n');
    write('content/docs/folded.mdx', '---\ntitle: >-\n  Folded\n---\n');
    write('apps/docs/site.ts', 'new\n');
    commit('main moves on');
    git(root, 'clone', '-q', '--depth=1', '--no-tags', '--branch=main', pathToFileURL(origin).href, clone);
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  test('a release branch that is main is refused', () => {
    git(origin, 'branch', '-f', 'docs-release/1', 'main');
    const { status, stderr } = planReleased();
    assert.equal(status, 1);
    assert.match(stderr, /docs-release\/1 does not hold 1\.0\.0/);
    assert.match(stderr, /packages\/spec\/src is not the one of the tag, and it has 2 docs page/);
  });

  test('a release branch that main was merged into is refused', () => {
    cut();
    git(origin, 'merge', '-q', '-X', 'theirs', '--no-edit', 'main');
    const { status, stderr } = planReleased();
    assert.equal(status, 1);
    assert.match(stderr, /does not hold 1\.0\.0.*content\/docs\/new\.mdx/);
  });

  test('a branch cut from the tag passes, and still does with a page corrected', () => {
    cut();
    const first = planReleased();
    assert.equal(first.status, 0, first.stderr);
    write('content/docs/a.mdx', '---\ntitle: "A"\n---\n\n0 plugins\n');
    commit('docs: correct the count');
    const { status, stdout, stderr } = planReleased();
    assert.equal(status, 0, stderr);
    assert.match(stdout, new RegExp(`^sha=${git(origin, 'rev-parse', 'docs-release/1')}$`, 'm'));
    assert.match(stdout, /^prod=--prod$/m);
  });

  test('the check before a push asks the same of a local commit', () => {
    assert.equal(run(origin, 'check', '--commit', 'docs-release/1').status, 0);
    const { status, stderr } = run(origin, 'check', '--commit', 'main');
    assert.equal(status, 1);
    assert.match(stderr, /does not hold 1\.0\.0/);
  });

  test('a title that cannot be read costs one link, names its file and stops nothing', () => {
    const { status, stdout, other } = planReleased();
    assert.equal(status, 0);
    assert.match(stdout, /::warning::.*content\/docs\/folded\.mdx/);
    assert.deepEqual(Object.keys(other.pages), [
      '/docs/a',
      '/docs',
      '/docs/new',
      '/docs/protocol-upgrade',
      '/docs/protocol-upgrade/1',
    ]);
  });

  test('npm is asked again once', () => {
    npmAnswers(`[ -e "${root}/asked" ] && echo 1.0.0 || { touch "${root}/asked"; exit 1; }`);
    assert.equal(planReleased().status, 0);
  });

  test('without an answer from npm the next docs still build, with the number of their changelog', () => {
    npmAnswers('exit 1');
    const released = planReleased();
    assert.equal(released.status, 1);
    assert.match(released.stderr, /npm did not say/);
    const next = run(clone, 'plan', '--channel', 'next');
    assert.equal(next.status, 0, next.stderr);
    assert.match(next.stdout, /::warning::.*npm did not say/);
    assert.equal(next.other.release, '1.0.0');
    assert.deepEqual(next.other.pages, {});
  });
});
