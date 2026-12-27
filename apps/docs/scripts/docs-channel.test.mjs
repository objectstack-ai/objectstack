import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, test } from 'vitest';
import { liveProblem, refuseRun, stableRelease } from './docs-channel.mjs';

const MAIN = 'refs/heads/main';
const SCRIPT = fileURLToPath(new URL('docs-channel.mjs', import.meta.url));
const TAG = '@objectstack/spec@1.0.0';

test('a run without the deploy token is refused', () => {
  assert.throws(() => refuseRun({ ref: MAIN, hasToken: false }), /VERCEL_TOKEN/);
  assert.doesNotThrow(() => refuseRun({ ref: MAIN, hasToken: true }));
});

test('only main may deploy', () => {
  for (const ref of ['refs/heads/claude/issue-1-x', `refs/tags/${TAG}`, undefined]) {
    assert.throws(() => refuseRun({ ref, hasToken: true }), /runs only from main/);
  }
});

test('an unreadable or prerelease latest is refused, never guessed', () => {
  for (const latest of [undefined, '', '20.0.0-next.1']) assert.throws(() => stableRelease(latest), /npm serves/);
});

test('the live check reads what a reader without an account gets', () => {
  assert.match(liveProblem({ status: 302, location: 'https://vercel.com/sso-api?url=x' }), /302 to https:\/\/vercel\.com\/sso-api/);
  assert.match(liveProblem({ status: 404 }), /404/);
  assert.match(liveProblem({ status: 200, robots: 'noindex' }), /noindex/);
  assert.equal(liveProblem({ status: 200, robots: null }), undefined);
});

// The real script against a real repository: an origin with a release 1.0.0 and a
// `main` that moved on, and a clone as shallow as the deploy job's. npm is a stand-in.
describe('the real script, on a repository between two releases', () => {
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
  const commit = (message) => git(origin, 'commit', '-qm', message, '--allow-empty');
  const npmAnswers = (script) => {
    writeFileSync(join(bin, 'npm'), `#!/bin/sh\n${script}\n`);
    chmodSync(join(bin, 'npm'), 0o755);
  };
  const plan = (runEnv = {}) =>
    spawnSync(process.execPath, [SCRIPT, 'plan'], {
      cwd: clone,
      env: { ...env, GITHUB_REF: MAIN, GITHUB_OUTPUT: '', VERCEL_TOKEN: 'x', ...runEnv },
      encoding: 'utf8',
    });
  const refused = (result, reason) => {
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, reason);
    assert.doesNotMatch(result.stdout, /^release=/m);
  };

  beforeEach(() => npmAnswers('echo 1.0.0'));
  beforeAll(() => {
    mkdirSync(origin);
    mkdirSync(bin);
    git(origin, 'init', '-q', '-b', 'main');
    commit('release');
    git(origin, 'tag', '-a', TAG, '-m', TAG);
    commit('main moves on');
    // A release that was cut beside `main`.
    git(origin, 'tag', '@objectstack/spec@1.0.2', git(origin, 'commit-tree', '-p', 'HEAD', '-m', 'beside main', 'HEAD^{tree}'));
    git(root, 'clone', '-q', '--depth=1', '--no-tags', '--branch=main', pathToFileURL(origin).href, clone);
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  test('the released docs are red, and nothing is deployed, when there is no release to build', () => {
    npmAnswers('exit 1');
    refused(plan(), /https:\/\/objectstack\.ai stays as it is: npm did not say/);
    npmAnswers('echo 1.0.1');
    refused(plan(), /stays as it is: npm serves 1\.0\.1 as latest and there is no tag @objectstack\/spec@1\.0\.1/);
    npmAnswers('echo 1.0.2');
    refused(plan(), /stays as it is: @objectstack\/spec@1\.0\.2 is at \w{40}, which is not in the history of main/);
    npmAnswers('echo 2.0.0-next.1');
    refused(plan(), /stays as it is: npm serves "2\.0\.0-next\.1"/);
    npmAnswers('echo 1.0.0');
    refused(plan({ VERCEL_TOKEN: '' }), /VERCEL_TOKEN is not visible/);
    refused(plan({ GITHUB_REF: 'refs/heads/claude/issue-1-x' }), /runs only from main/);
  });

  test('npm is asked again once', () => {
    npmAnswers(`[ -e "${root}/asked" ] && echo 1.0.0 || { touch "${root}/asked"; exit 1; }`);
    assert.equal(plan().status, 0);
  });

  test('the answer is the release and the commit of its tag, and the checkout is as it was', () => {
    const before = git(clone, 'for-each-ref');
    const { status, stdout, stderr } = plan();
    assert.equal(status, 0, stderr);
    assert.equal(stdout, `release=1.0.0\nsha=${git(origin, 'rev-parse', `${TAG}^{commit}`)}\n`);
    assert.equal(git(clone, 'for-each-ref'), before);
    assert.equal(git(clone, 'rev-list', '--count', 'HEAD'), '1');
  });

  test('only the ref with the exact name of the tag is taken', () => {
    for (const release of ['1.0.0', '1.0.1']) {
      git(origin, 'tag', `z/refs/tags/@objectstack/spec@${release}`, 'HEAD');
    }
    assert.match(plan().stdout, new RegExp(`^sha=${git(origin, 'rev-parse', `refs/tags/${TAG}^{commit}`)}$`, 'm'));
    npmAnswers('echo 1.0.1');
    refused(plan(), /there is no tag @objectstack\/spec@1\.0\.1/);
  });
});
