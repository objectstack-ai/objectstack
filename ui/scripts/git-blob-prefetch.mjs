/**
 * Read files at an older revision out of a BLOBLESS partial clone without
 * depending on one lazy fetch per file.
 *
 * ## Why this exists
 *
 * CI unshallows with `--filter=blob:none` (`scripts/ci/fetch-history.sh` at the
 * repository root), so an older revision's trees are in the clone and its blobs
 * are not. A reader that hands `<base>:./<file>` names to `git cat-file --batch`
 * or `git show` makes git fetch each absent blob from the promisor remote on
 * its own, one request per file. Any one of those requests failing makes the
 * whole read fail, and a gate that read nothing reds a required check on a
 * change with nothing wrong in it.
 *
 * `prefetchMissingBlobs` lists which of the files the reader is about to read
 * are absent, without fetching anything, and fetches them in ONE request,
 * retried when it times out. The remedy is the one
 * `packages/spec/scripts/lib/sharded-artifacts.ts` (`prefetchMissingBlobs`)
 * applies to the spec baseline shards; it is copied here rather than imported
 * because that is TypeScript inside another package's build scripts, and a
 * `ui/` gate importing it would cross into that package's private surface.
 *
 * ## What a clone that is not partial pays
 *
 * One local `git config` read, which finds no promisor remote, and nothing
 * else: no listing, no request. A partial clone that already holds every blob
 * pays the listing (`ls-tree` plus `rev-list --missing=print`, both local) and
 * sends no request.
 *
 * `describeGitFailure` is the other half: when a read still fails, it says why
 * in git's own words, or names the time limit that killed git, so a red gate
 * names the real cause instead of guessing at one.
 */

import { spawnSync } from 'node:child_process';
import { revPath } from './workspace-root.mjs';

/** How many times the batched blob fetch is tried when it times out. */
export const BLOB_PREFETCH_ATTEMPTS = 3;

/** The time limit of one fetch attempt, in milliseconds. */
export const BLOB_PREFETCH_TIMEOUT_MS = 60_000;

/**
 * @typedef {object} GitResult
 * @property {number | null} status
 * @property {Buffer} stdout
 * @property {Buffer} stderr
 * @property {NodeJS.Signals | null} [signal]
 * @property {Error} [error]
 * @property {number} [timeoutMs]  the limit the runner set, so a kill can name it
 */

/**
 * @typedef {(args: string[], options?: { input?: string, timeoutMs?: number }) => GitResult} GitRunner
 */

/**
 * Run git in `root` and return what happened, never throwing. stdout stays a
 * Buffer: `cat-file --batch` sizes are in bytes.
 *
 * @param {string} root
 * @returns {GitRunner}
 */
export function gitRunnerIn(root) {
  return (args, { input, timeoutMs } = {}) => {
    const run = spawnSync('git', args, {
      cwd: root,
      input,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['pipe', 'pipe', 'pipe'],
      ...(timeoutMs === undefined ? {} : { timeout: timeoutMs }),
    });
    return {
      status: run.status,
      stdout: run.stdout ?? Buffer.alloc(0),
      stderr: run.stderr ?? Buffer.alloc(0),
      signal: run.signal,
      error: run.error,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    };
  };
}

/**
 * True when the runner's time limit killed git: spawnSync reports `ETIMEDOUT`.
 *
 * @param {GitResult} run
 */
export function gitTimedOut(run) {
  return /** @type {NodeJS.ErrnoException | undefined} */ (run.error)?.code === 'ETIMEDOUT';
}

/**
 * Why a git call gave no answer, in words a CI log reader can act on: git's own
 * stderr when it wrote any, the limit when the runner killed it.
 *
 * @param {GitResult} run
 * @returns {string}
 */
export function describeGitFailure(run) {
  const stderr = String(run.stderr ?? '').trim();
  if (gitTimedOut(run)) {
    const limit = run.timeoutMs === undefined ? '' : ` after ${run.timeoutMs / 1000} s`;
    return (
      `git timed out${limit} and was killed (${run.signal ?? 'SIGTERM'}) before it answered` +
      (stderr ? `: ${stderr}` : '')
    );
  }
  if (stderr) return stderr;
  if (run.status === null) {
    return run.signal
      ? `git was killed by ${run.signal} and wrote nothing`
      : `git did not run${run.error ? `: ${run.error.message}` : ''}`;
  }
  return `git exited ${run.status} and wrote nothing`;
}

/**
 * The remote git lazily fetches from, or null when this clone is not partial.
 * `extensions.partialClone` names it when set; otherwise the first remote
 * marked `promisor`.
 *
 * @param {GitRunner} run
 * @returns {string | null}
 */
function promisorRemote(run) {
  const listed = run(['config', '--get-regexp', '^(extensions\\.partialclone|remote\\..*\\.promisor)$']);
  if (listed.status !== 0) return null;
  let promisor = null;
  for (const line of String(listed.stdout).split('\n')) {
    const space = line.indexOf(' ');
    if (space === -1) continue;
    const key = line.slice(0, space);
    const value = line.slice(space + 1).trim();
    if (key === 'extensions.partialclone' && value) return value;
    const remote = /^remote\.(.+)\.promisor$/.exec(key);
    if (remote && promisor === null && value === 'true') promisor = remote[1];
  }
  return promisor;
}

/**
 * The blob ids of `rels` at `ref` that this clone does not hold, found without
 * fetching anything: `ls-tree` names each file's blob (trees are local in a
 * blobless clone), and `rev-list --missing=print` over the files' directories
 * prints an absent object as `?<oid>` instead of fetching it.
 *
 * A file that does not exist at `ref`, or a ref that does not resolve, names no
 * blob here; the reader reports that itself, as it did before.
 *
 * @param {GitRunner} run
 * @param {string} ref
 * @param {string[]} rels  paths relative to the tree git runs in
 * @returns {string[]}
 */
function missingBlobs(run, ref, rels) {
  const listed = run(['ls-tree', '-z', ref, '--', ...rels]);
  if (listed.status !== 0) return [];
  const wanted = new Set();
  const dirs = new Set();
  for (const entry of String(listed.stdout).split('\0')) {
    // `<mode> SP <type> SP <oid> TAB <path>`
    const found = /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(entry);
    if (!found) continue;
    wanted.add(found[1]);
    const slash = found[2].lastIndexOf('/');
    dirs.add(slash === -1 ? '' : found[2].slice(0, slash));
  }
  if (wanted.size === 0) return [];
  const walked = run(['rev-list', '--objects', '--missing=print', ...[...dirs].map((dir) => revPath(ref, dir))]);
  if (walked.status !== 0) return [];
  const missing = new Set();
  for (const line of String(walked.stdout).split('\n')) {
    if (!line.startsWith('?')) continue;
    const oid = line.slice(1).trim();
    if (wanted.has(oid)) missing.add(oid);
  }
  return [...missing];
}

/**
 * Fetch, in ONE request, every blob of `rels` at `ref` that this partial clone
 * does not hold yet, so the read that follows is local.
 *
 * The fetch is spelled the way git's own lazy fetch is, and an attempt that
 * times out is tried again, up to {@link BLOB_PREFETCH_ATTEMPTS}. `error` is set
 * only when every attempt timed out: the read would wait on the same remote,
 * so the caller fails at once and names the timeout. A fetch that fails with an
 * answer leaves `error` null on purpose: the read then fetches what it still
 * lacks itself and, if that fails too, fails with git's own text.
 *
 * @param {string} root
 * @param {string} ref
 * @param {string[]} rels  paths relative to `root`, the tree git runs in
 * @param {{ run?: GitRunner, attempts?: number, timeoutMs?: number }} [options]
 * @returns {{ missing: number, fetches: number, error: string | null }}
 */
export function prefetchMissingBlobs(
  root,
  ref,
  rels,
  { run = gitRunnerIn(root), attempts = BLOB_PREFETCH_ATTEMPTS, timeoutMs = BLOB_PREFETCH_TIMEOUT_MS } = {},
) {
  const remote = promisorRemote(run);
  if (remote === null || rels.length === 0) return { missing: 0, fetches: 0, error: null };
  const missing = missingBlobs(run, ref, rels);
  if (missing.length === 0) return { missing: 0, fetches: 0, error: null };
  let last;
  let fetches = 0;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    fetches++;
    last = run(
      [
        '-c', 'fetch.negotiationAlgorithm=noop',
        'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--recurse-submodules=no',
        '--filter=blob:none', remote, ...missing,
      ],
      { timeoutMs },
    );
    if (!gitTimedOut(last)) return { missing: missing.length, fetches, error: null };
  }
  return {
    missing: missing.length,
    fetches,
    error:
      `${missing.length} blob(s) are not in this partial clone, and fetching them from ${remote} ` +
      `timed out on all ${attempts} attempts: ${describeGitFailure(/** @type {GitResult} */ (last))}`,
  };
}
