// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D7] The versions that git holds of a package's files. It reads the
 * repository, and changes and fetches nothing.
 *
 * Only the commits that this branch was at count (`--first-parent`): a branch
 * that was merged in comes as the one step that its merge was, and not as
 * versions that the files never had here one after the other.
 */

import { spawnSync } from 'node:child_process';

/** How far back it reads: so many commits of the package's folder, and so many versions of a file. */
const COMMITS = 300;
const VERSIONS = 100;

export interface Committed {
  /**
   * What each file said at `HEAD` and at every older commit that changed it,
   * newest first. Undefined is a commit without the file. A file that no commit
   * has is not in here.
   */
  files: Map<string, Array<string | undefined>>;
  /** Whether this clone lacks the older commits. */
  shallow: boolean;
}

/** What a person may have set git to show another way. */
const PLAIN = ['core.quotePath=false', 'color.ui=false', 'log.showRoot=true', 'log.showSignature=false', 'log.follow=false', 'log.diffMerges=separate'].flatMap((setting) => ['-c', setting]);

/** What a git command says in a folder, and whether it came to its end: there may be no repository, no commit yet, or no git. */
function git(dir: string, args: readonly string[], input = ''): { said: Buffer; done: boolean } {
  const { status, stdout } = spawnSync('git', ['-C', dir, ...PLAIN, ...args], {
    input, maxBuffer: 2 ** 30, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
  });
  return { said: stdout ?? Buffer.alloc(0), done: status === 0 };
}

/** The committed versions of some files of a folder, or null when the folder is in no git repository with a commit. */
export function committedVersions(dir: string, files: readonly string[]): Committed | null {
  const log = git(dir, ['log', '--first-parent', '-m', '--no-renames', '--relative', '--name-status', '--format=%x00%H', '-n', String(COMMITS), '--', '.']);
  if (!log.done) return null;
  const commits = log.said.toString().split('\0').slice(1).map((entry) => {
    const [commit, ...changed] = entry.split('\n').filter(Boolean);
    return { commit: commit!, changed: new Map(changed.map((line) => [line.slice(line.indexOf('\t') + 1), line[0]])) };
  });
  const older = files.flatMap((file) => commits.flatMap(({ commit, changed }, age) => (changed.has(file) ? [{ file, commit, age, gone: changed.get(file) === 'D' }] : [])).slice(0, VERSIONS));
  const newest = files.map((file) => ({ file, commit: 'HEAD', age: -1, gone: older.find((version) => version.file === file)?.gone ?? true }));
  // The newest first: git stops at a text that this clone lacks, and the older ones may be lacking all the more.
  const asked = [...newest, ...older.sort((a, b) => a.age - b.age)];
  const texts = blobsOf(git(dir, ['cat-file', '--batch'], asked.map(({ commit, file }) => `${commit}:./${file}\n`).join('')).said);
  const versions: Committed['files'] = new Map();
  for (const [i, { file, gone }] of asked.entries()) {
    // A text that is lacking is no version without the file.
    if (texts[i] !== undefined || gone) versions.set(file, [...versions.get(file) ?? [], texts[i]]);
  }
  for (const [file, said] of versions) if (said.every((text) => text === undefined)) versions.delete(file);
  return { files: versions, shallow: git(dir, ['rev-parse', '--is-shallow-repository']).said.toString().trim() === 'true' };
}

/** The texts in an answer of `git cat-file --batch`: `SHA blob SIZE`, the text and a line end for each, or a line that ends in ` missing`. */
function blobsOf(answer: Buffer): Array<string | undefined> {
  const texts: Array<string | undefined> = [];
  for (let at = 0; at < answer.length;) {
    const end = answer.indexOf(0x0a, at);
    const size = / blob (\d+)$/.exec(answer.toString('utf8', at, end))?.[1];
    at = end + 1;
    texts.push(size === undefined ? undefined : answer.toString('utf8', at, at + Number(size)));
    if (size !== undefined) at += Number(size) + 1;
  }
  return texts;
}
