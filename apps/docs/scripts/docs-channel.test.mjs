import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, test } from 'vitest';
import {
  CHANNELS,
  CORRECTIONS,
  liveProblem,
  pageUrl,
  refuseRun,
  releaseLockfile,
  stableRelease,
  yamlScalar,
} from './docs-channel.mjs';

const MAIN = 'refs/heads/main';
const APP = fileURLToPath(new URL('..', import.meta.url));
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

test('a listed correction is a file of this tree, under a release', () => {
  for (const [release, files] of Object.entries(CORRECTIONS)) {
    assert.equal(stableRelease(release), release);
    for (const file of files) {
      assert.match(file, /^(content\/docs|packages\/spec)\//);
      assert.ok(existsSync(new URL(`../../../${file}`, import.meta.url)), file);
    }
  }
});

test('the lockfile of the released docs is that of main, with the versions the release was built with', () => {
  const lockfile = ({ zod, site, fixed = '1.0.0', extra = '', format = '9.0' }) => `lockfileVersion: '${format}'

overrides:
  '@x/fixed': 2.0.0
  '@x/ranged@<3.0.0': 2.0.0
  zod@<3.0.0: ^3.25.0

importers:

  apps/docs:
    dependencies:
      next:
        version: ${site}

  packages/spec:
    dependencies:
      '@x/fixed':
        specifier: ${fixed}
        version: ${fixed}
      '@x/ranged':
        specifier: ${fixed}
        version: ${fixed}
      zod:
        specifier: ^${zod}
        version: ${zod}

packages:

  next@${site}:
    resolution: {integrity: ${site}}

  zod@${zod}:
    resolution: {integrity: ${zod}}

snapshots:

  next@${site}:
    dependencies:
      zod: ${zod}

  shared@1.0.0:
    dependencies:
      zod: ${zod}

  zod@${zod}: {}
${extra}`;
  const main = lockfile({ zod: '5.0.0', site: '17.0.0', fixed: '2.0.0' });
  const tag = lockfile({ zod: '4.0.0', site: '16.0.0', extra: '\n  only-the-tag@1.0.0: {}\n' });
  const merged = releaseLockfile(main, tag);
  const count = (text) => merged.split(text).length - 1;
  // An override of `main` applies to the tag's package.json as well: with or without a range in its key.
  for (const name of ['fixed', 'ranged']) assert.equal(count(`      '@x/${name}':\n        specifier: 2.0.0\n        version: 2.0.0\n`), 1, name);
  // One that names zod and does not reach it leaves it the tag's.
  assert.equal(count('      zod:\n        specifier: ^4.0.0\n        version: 4.0.0\n'), 1);
  assert.match(merged, /apps\/docs:\n    dependencies:\n      next:\n        version: 17\.0\.0/);
  for (const key of ['  zod@4.0.0: {}', '  zod@5.0.0: {}', '  only-the-tag@1.0.0: {}', '  zod@4.0.0:\n']) assert.equal(count(key), 1, key);
  // An entry both have is main's.
  assert.match(merged, /shared@1\.0\.0:\n    dependencies:\n      zod: 5\.0\.0/);
  assert.equal(count('  shared@1.0.0:'), 1);
  // Nothing moved in packages/spec: main's file, byte for byte.
  assert.equal(releaseLockfile(main, lockfile({ zod: '5.0.0', site: '16.0.0', fixed: '2.0.0' })), main);
  assert.throws(() => releaseLockfile(main, lockfile({ zod: '4.0.0', site: '16.0.0', format: '6.0' })), /another format/);
});

// The real script against a real repository: an origin with a release 1.0.0 and a
// `main` that moved on under the same number, and a clone as shallow as the
// deploy job's. Stand-ins: npm, and the corrections, which name releases of this
// repository. So the script runs from a copy that lists two of the fixture's own.
describe('the real script, on a repository between two releases', () => {
  const root = mkdtempSync(join(tmpdir(), 'docs-channel-'));
  const origin = join(root, 'origin');
  const clone = join(root, 'clone');
  const bin = join(root, 'bin');
  const script = join(root, 'app/scripts/docs-channel.mjs');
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
  const LOCKFILE = (zod) =>
    `lockfileVersion: '9.0'\n\nimporters:\n\n  packages/spec:\n    zod: ${zod}\n\npackages:\n\n  zod@${zod}: {}\n\nsnapshots:\n\n  zod@${zod}: {}\n`;
  /** Runs the script in the clone, and returns what it printed and wrote. */
  const run = (args, runEnv = {}) => {
    const file = join(root, 'other.json');
    rmSync(file, { force: true });
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], {
      cwd: clone,
      env: { ...env, GITHUB_REF: MAIN, GITHUB_OUTPUT: '', VERCEL_TOKEN: 'x', ...runEnv },
      encoding: 'utf8',
    });
    return { status, stdout, stderr, other: existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined };
  };
  const plan = (channel, runEnv) => run(['plan', '--channel', channel, '--other-file', join(root, 'other.json')], runEnv);
  const refused = (result, reason) => {
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, reason);
    assert.doesNotMatch(result.stdout, /^(release|prod)=/m);
  };
  const read = (file) => readFileSync(join(clone, file), 'utf8');

  beforeEach(() => npmAnswers('echo 1.0.0'));
  beforeAll(() => {
    mkdirSync(origin);
    mkdirSync(bin);
    for (const file of ['scripts/docs-channel.mjs', 'docs-version-inputs.mjs', 'redirects.mjs', 'reference-redirects.mjs', 'source-ref.mjs']) {
      cpSync(join(APP, file), join(root, 'app', file));
    }
    const listed = "export const CORRECTIONS = {\n  '1.0.0': ['content/docs/fixed.mdx'],\n  '0.9.0': ['packages/spec/src/a.ts'],\n";
    const text = readFileSync(script, 'utf8');
    assert.ok(text.includes('export const CORRECTIONS = {\n'));
    writeFileSync(script, text.replace('export const CORRECTIONS = {\n', listed));
    git(origin, 'init', '-q', '-b', 'main');
    write('packages/spec/CHANGELOG.md', '# spec\n\n## 1.0.0\n');
    write('packages/spec/src/a.ts', 'export const a = 1;\n');
    write('packages/spec/src/migrations/registry.ts.template', 'export const MIGRATION_SUPPORT_FLOOR = 0;\n');
    write('packages/spec/src/kernel/protocol-version.ts', "export const PROTOCOL_VERSION = '1.0.0';\n");
    write('content/docs/index.mdx', '---\ntitle: Start\n---\n');
    write('content/docs/a.mdx', '---\ntitle: "A"\n---\n\n3 plugins\n');
    write('content/docs/gone.mdx', '---\ntitle: Gone\n---\n');
    write('content/docs/fixed.mdx', '---\ntitle: Wrong\n---\n');
    write('site.ts', 'old\n');
    write('pnpm-lock.yaml', LOCKFILE('1.0.0'));
    commit('release');
    git(origin, 'tag', '-a', TAG, '-m', TAG);
    write('packages/spec/src/a.ts', 'export const a = 2;\n');
    write('content/docs/new.mdx', '---\ntitle: New\n---\n');
    write('content/docs/folded.mdx', '---\ntitle: >-\n  Folded\n---\n');
    rmSync(join(origin, 'content/docs/gone.mdx'));
    write('content/docs/fixed.mdx', '---\ntitle: Right\n---\n');
    write('site.ts', 'new\n');
    write('pnpm-lock.yaml', LOCKFILE('2.0.0'));
    commit('main moves on');
    git(root, 'clone', '-q', '--depth=1', '--no-tags', '--branch=main', pathToFileURL(origin).href, clone);
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  test('the released docs are red, and nothing is deployed, when there is no release to build', () => {
    npmAnswers('exit 1');
    refused(plan('released'), /https:\/\/objectstack\.ai stays as it is: npm did not say/);
    npmAnswers('echo 1.0.1');
    refused(plan('released'), /stays as it is: npm serves 1\.0\.1 as latest and there is no tag @objectstack\/spec@1\.0\.1/);
    npmAnswers('echo 2.0.0-next.1');
    refused(plan('released'), /stays as it is: npm serves "2\.0\.0-next\.1"/);
    npmAnswers('echo 1.0.0');
    refused(plan('released', { VERCEL_TOKEN: '' }), /VERCEL_TOKEN is not visible/);
    refused(plan('released', { GITHUB_REF: 'refs/heads/claude/issue-1-x' }), /runs only from main/);
  });

  test('npm is asked again once', () => {
    npmAnswers(`[ -e "${root}/asked" ] && echo 1.0.0 || { touch "${root}/asked"; exit 1; }`);
    assert.equal(plan('released').status, 0);
  });

  test('the released docs are planned for production, with the pages of main to link to', () => {
    const { status, stdout, stderr, other } = plan('released');
    assert.equal(status, 0, stderr);
    assert.match(stdout, /^release=1\.0\.0$/m);
    assert.match(stdout, /^prod=--prod$/m);
    // A title that cannot be read costs one link, names its file and stops nothing.
    assert.match(stdout, /::warning::.*content\/docs\/folded\.mdx/);
    assert.deepEqual(Object.keys(other.pages), ['/docs/a', '/docs/fixed', '/docs', '/docs/new', '/docs/protocol-upgrade', '/docs/protocol-upgrade/1']);
  });

  test('the next docs link to the pages of the release', () => {
    const { status, stdout, stderr, other } = plan('next');
    assert.equal(status, 0, stderr);
    assert.match(stdout, /^release=$/m);
    assert.match(stdout, /^prod=$/m);
    assert.equal(other.release, '1.0.0');
    assert.ok(other.pages['/docs/gone']);
    assert.equal(other.pages['/docs/new'], undefined);
    // The listed page is main's.
    assert.equal(other.pages['/docs/fixed'], 'Right');
  });

  test('without a release to link to the next docs still build, with links to the start page', () => {
    for (const [answer, reason] of [['exit 1', /::warning::.*npm did not say/], ['echo 1.0.1', /::warning::.*no tag/]]) {
      npmAnswers(answer);
      const { status, stdout, stderr, other } = plan('next');
      assert.equal(status, 0, stderr);
      assert.match(stdout, reason);
      assert.equal(other.release, answer === 'exit 1' ? '1.0.0' : '1.0.1');
      assert.deepEqual(other.pages, {});
    }
  });

  const verify = (release = '1.0.0') => run(['verify', '--release', release]);
  test('main is not the release, and is refused under its number', () => {
    refused(verify(), /The tree to build is not 1\.0\.0: 4 file\(s\) are not the tag's \(content\/docs\/folded\.mdx, content\/docs\/gone\.mdx, content\/docs\/new\.mdx, \.\.\.\)/);
  });

  test('the tree is the text of the tag with the site code and the listed page of main', () => {
    writeFileSync(join(clone, 'site.ts'), 'mine\n');
    refused(run(['tree', '--release', '1.0.0']), /has changes/);
    writeFileSync(join(clone, 'site.ts'), 'new\n');
    const made = run(['tree', '--release', '1.0.0']);
    assert.equal(made.status, 0, made.stderr);
    assert.equal(read('site.ts'), 'new\n');
    assert.equal(read('packages/spec/src/a.ts'), 'export const a = 1;\n');
    assert.ok(existsSync(join(clone, 'content/docs/gone.mdx')));
    assert.match(read('content/docs/fixed.mdx'), /Right/);
    assert.ok(!existsSync(join(clone, 'content/docs/new.mdx')));
    assert.match(read('pnpm-lock.yaml'), /packages\/spec:\n    zod: 1\.0\.0\n/);
    assert.equal(git(clone, 'rev-parse', 'HEAD'), git(origin, 'rev-parse', `${TAG}^{commit}`));
    assert.equal(verify().status, 0, verify().stderr);
  });

  test('that tree is refused with another number, another page or another schema', () => {
    refused(verify('1.0.1'), /no tag/);
    git(clone, 'tag', '@objectstack/spec@1.0.1', TAG);
    refused(verify('1.0.1'), /describes 1\.0\.0, not 1\.0\.1/);
    for (const [file, text] of [['content/docs/a.mdx', '0 plugins\n'], ['content/docs/new.mdx', 'new\n'], ['packages/spec/src/a.ts', 'export {};\n']]) {
      const before = existsSync(join(clone, file)) ? read(file) : undefined;
      writeFileSync(join(clone, file), text);
      refused(verify(), new RegExp(`is not 1\\.0\\.0: 1 file\\(s\\) are not the tag's \\(${file}\\)`));
      if (before === undefined) rmSync(join(clone, file));
      else writeFileSync(join(clone, file), before);
    }
    assert.equal(verify().status, 0);
  });
});
