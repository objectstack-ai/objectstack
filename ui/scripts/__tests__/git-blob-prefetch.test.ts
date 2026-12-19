import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { LOCALES, packPath, readDesignerTables, readPacks } from '../check-i18n-en-drift.mjs';
import { DESIGNER_TABLE } from '../check-i18n-dead-keys.mjs';
import {
  BLOB_PREFETCH_ATTEMPTS,
  describeGitFailure,
  gitRunnerIn,
  prefetchMissingBlobs,
} from '../git-blob-prefetch.mjs';

/**
 * `scripts/git-blob-prefetch.mjs` and the base-side reads of
 * `scripts/check-i18n-en-drift.mjs` in a BLOBLESS partial clone.
 *
 * Type Check UI runs the drift gate in a `--filter=blob:none` clone, so every
 * pack at the merge base is a blob the clone does not hold. The gate's one
 * `git cat-file --batch` used to fetch each of them from the remote in its own
 * request, and when one failed the batch's failure was read as "every file
 * absent": the gate went red with `cannot read <base>:./…/en.ts — is <base> in
 * this clone?` about a base that was in the clone.
 *
 * The remote here is a bare repo beside the fixture, reached over `file://`, so
 * every case stays local. `protocol.file.allow` is opened for every git this
 * file starts, children included, because git's own lazy fetch runs as a
 * non-user transport, which the `file` protocol refuses by default; the CI
 * remote is https and needs no such switch. It goes through
 * `GIT_CONFIG_PARAMETERS` (what `git -c` hands its children) rather than the
 * clone's config: measured with git 2.43, a lazy fetch still refused `file`
 * with the switch set only in the clone's `.git/config`, so the "one pack per
 * file" counterfactual below would have failed for a different reason.
 */

const tempRoots: string[] = [];
beforeAll(() => {
  vi.stubEnv('GIT_CONFIG_PARAMETERS', "'protocol.file.allow'='always'");
});
afterAll(() => {
  vi.unstubAllEnvs();
  for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true });
});

const gitIn = (cwd: string) => (...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** One pack per locale of the table, each holding `greeting`. */
function packs(word: string): Record<string, string> {
  return Object.fromEntries(
    LOCALES.map((lang) => [packPath(lang), `export default { greeting: '${word} ${lang}' };\n`]),
  );
}

/**
 * A bare remote holding two commits — the base with every pack plus a designer
 * table file, then a head that rewrites every pack — and a clone of it.
 * `blobless` clones with `--filter=blob:none` and checks nothing out, so every
 * blob at the base is absent; otherwise the clone is a full one.
 */
function fixture({ blobless }: { blobless: boolean }): { root: string; base: string; origin: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-blob-prefetch-'));
  tempRoots.push(dir);
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  const git = gitIn(repo);
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'gate@example.test');
  git('config', 'user.name', 'gate');
  const commit = (files: Record<string, string>) => {
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
      fs.writeFileSync(path.join(repo, rel), text);
    }
    git('add', '-A', '-f');
    git('commit', '-q', '-m', 'commit');
    return git('rev-parse', 'HEAD');
  };
  const base = commit({ ...packs('Hello'), [DESIGNER_TABLE]: 'export const DESIGNER = {};\n' });
  commit(packs('Hi'));

  const origin = path.join(dir, 'origin.git');
  gitIn(dir)('clone', '-q', '--bare', repo, origin);
  gitIn(origin)('config', 'uploadpack.allowFilter', 'true');
  gitIn(origin)('config', 'uploadpack.allowAnySHA1InWant', 'true');
  const root = path.join(dir, 'clone');
  gitIn(dir)(
    'clone', '-q', '--no-local', '--no-checkout',
    ...(blobless ? ['--filter=blob:none'] : []),
    pathToFileURL(origin).href, root,
  );
  return { root, base, origin };
}

/** Each fetch from the promisor remote lands as its own pack. */
const packCount = (root: string): number =>
  fs.readdirSync(path.join(root, '.git', 'objects', 'pack')).filter((f) => f.endsWith('.pack')).length;

/** A runner that records every git argv it is handed. */
function counting(root: string) {
  const run = gitRunnerIn(root);
  const calls: string[][] = [];
  const runner: typeof run = (args, options) => {
    calls.push(args);
    return run(args, options);
  };
  return { runner, calls, fetches: () => calls.filter((args) => args.includes('fetch')) };
}

/** What spawnSync really returns when its `timeout` kills the child. */
function timedOutRun() {
  const run = spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], { timeout: 50 });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr, signal: run.signal, error: run.error, timeoutMs: 50 };
}

const packRels = LOCALES.map(packPath);

describe('the base-side pack read in a blobless partial clone', () => {
  it('fetches every missing pack blob in ONE request, then reads them locally', () => {
    const { root, base } = fixture({ blobless: true });
    const before = packCount(root);

    const read = readPacks(root, base);

    expect([...read.keys()]).toEqual(LOCALES);
    expect(read.get('en')?.get('greeting')).toBe('Hello en');
    // Left to the batch, each absent blob is its own lazy fetch: one pack per
    // locale, eleven here.
    expect(packCount(root) - before, 'one pack from the remote, not one per locale pack').toBe(1);
  });

  it('names git’s own error, not "is <base> in this clone?", when the fetch cannot be made', () => {
    const { root, base, origin } = fixture({ blobless: true });
    fs.rmSync(origin, { recursive: true, force: true });

    let message = '';
    try {
      readPacks(root, base);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message, 'the read fails').not.toBe('');
    expect(message, 'names the revision').toContain(`at ${base}`);
    expect(message, 'carries git’s refusal').toContain('from promisor remote');
    expect(message, 'does not blame the base').not.toContain('in this clone?');
  });

  it('reads the designer table through the same batch: a failed fetch throws instead of reading as absent', () => {
    const { root, base, origin } = fixture({ blobless: true });
    fs.rmSync(origin, { recursive: true, force: true });
    // Read as absent, the base side would be empty and every key new, so the
    // comparison would be empty and green.
    expect(() => readDesignerTables(root, base, { require: false })).toThrow(/from promisor remote/);
  });

  it('CONTROL: a full clone reads every pack with no request, even with its remote gone', () => {
    const { root, base, origin } = fixture({ blobless: false });
    fs.rmSync(origin, { recursive: true, force: true });
    expect(readPacks(root, base).get('ja')?.get('greeting')).toBe('Hello ja');
  });
});

describe('prefetchMissingBlobs', () => {
  it('asks a clone that is not partial one config question and nothing else', () => {
    const { root, base } = fixture({ blobless: false });
    const { runner, calls } = counting(root);
    expect(prefetchMissingBlobs(root, base, packRels, { run: runner })).toEqual({ missing: 0, fetches: 0, error: null });
    expect(calls.map((args) => args[0])).toEqual(['config']);
  });

  it('sends one request for every missing blob, and none once they are here', () => {
    const { root, base } = fixture({ blobless: true });
    const first = counting(root);
    expect(prefetchMissingBlobs(root, base, packRels, { run: first.runner })).toEqual({
      missing: LOCALES.length,
      fetches: 1,
      error: null,
    });
    expect(first.fetches()).toHaveLength(1);

    const again = counting(root);
    expect(prefetchMissingBlobs(root, base, packRels, { run: again.runner })).toEqual({ missing: 0, fetches: 0, error: null });
    expect(again.fetches()).toHaveLength(0);
  });

  it('fetches only the files asked for, and skips a path the revision does not have', () => {
    const { root, base } = fixture({ blobless: true });
    const result = prefetchMissingBlobs(root, base, [packPath('en'), 'packages/i18n/src/locales/nope.ts']);
    expect(result).toEqual({ missing: 1, fetches: 1, error: null });
  });

  it('retries a fetch that timed out, and succeeds once a retry lands', () => {
    const { root, base } = fixture({ blobless: true });
    const run = gitRunnerIn(root);
    let fetches = 0;
    const stallsOnce: typeof run = (args, options) =>
      args.includes('fetch') && ++fetches === 1 ? timedOutRun() : run(args, options);
    expect(prefetchMissingBlobs(root, base, packRels, { run: stallsOnce })).toEqual({
      missing: LOCALES.length,
      fetches: 2,
      error: null,
    });
    expect(readPacks(root, base).size).toBe(LOCALES.length);
  });

  it('names the timeout, its limit and the attempts when every attempt timed out', () => {
    const { root, base } = fixture({ blobless: true });
    const run = gitRunnerIn(root);
    const alwaysStalls: typeof run = (args, options) => (args.includes('fetch') ? timedOutRun() : run(args, options));
    const result = prefetchMissingBlobs(root, base, packRels, { run: alwaysStalls });
    expect(result.fetches).toBe(BLOB_PREFETCH_ATTEMPTS);
    expect(result.error).toContain('timed out after 0.05 s');
    expect(result.error).toContain(`all ${BLOB_PREFETCH_ATTEMPTS} attempts`);
  });

  it('lets a fetch that failed with an answer fall through to the read, which reports git’s text', () => {
    const { root, base, origin } = fixture({ blobless: true });
    fs.rmSync(origin, { recursive: true, force: true });
    const result = prefetchMissingBlobs(root, base, packRels);
    expect(result).toEqual({ missing: LOCALES.length, fetches: 1, error: null });
  });
});

describe('describeGitFailure', () => {
  it('prefers git’s stderr', () => {
    expect(describeGitFailure({ status: 128, stdout: Buffer.alloc(0), stderr: Buffer.from('fatal: nope\n') })).toBe(
      'fatal: nope',
    );
  });

  it('names a kill by the time limit, with the limit', () => {
    expect(describeGitFailure(timedOutRun())).toMatch(/^git timed out after 0\.05 s and was killed \(SIGTERM\)/);
  });

  it('says git wrote nothing rather than leaving the reason empty', () => {
    expect(describeGitFailure({ status: 1, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) })).toBe(
      'git exited 1 and wrote nothing',
    );
  });
});
