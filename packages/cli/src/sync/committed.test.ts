// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [ADR-0171 D7] The versions that git holds of a package's files, from real repositories. */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { committedVersions } from './committed.js';

const root = mkdtempSync(join(tmpdir(), 'os-committed-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const PACKAGE = 'apps/help desk/packages/com.acme.help';
const A = 'objects/a.object.ts';
const B = 'objects/b.object.ts';
let repo: string;
let made = 0;

const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'init.defaultBranch=main', ...args], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
/** A commit that writes the files of the package, or takes them away (null). */
function commit(files: Record<string, string | null>, folder = PACKAGE): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(repo, folder, 'objects'), { recursive: true });
    if (text === null) rmSync(join(repo, folder, file));
    else writeFileSync(join(repo, folder, file), text);
  }
  git('add', '-A');
  git('commit', '-q', '-m', 'work');
}
const versions = (...files: string[]) => committedVersions(join(repo, PACKAGE), files);
function clone(...args: string[]): void {
  const next = join(root, `clone-${made++}`);
  git('clone', '-q', ...args, pathToFileURL(repo).href, next);
  repo = next;
}

beforeEach(() => {
  repo = join(root, `repo-${made++}`);
  mkdirSync(repo);
  git('init', '-q');
});

describe('the versions of a file', () => {
  it('newest first, one for each commit that changed it, and none for a file that no commit has', () => {
    commit({ [A]: 'one\n', [B]: 'b\n' });
    commit({ [A]: 'two\nlines\n' });
    commit({ 'x.ts': '' }, 'objects/..');
    commit({ [A]: '' });
    writeFileSync(join(repo, PACKAGE, A), 'not committed\n');
    expect(versions(A, B, 'objects/c.object.ts')).toEqual({ shallow: false, files: new Map([[A, ['', '', 'two\nlines\n', 'one\n']], [B, ['b\n', 'b\n']]]) });
  });

  it('a commit without the file is a version too, at the end as in between', () => {
    commit({ [A]: 'one', [B]: 'b' });
    commit({ [A]: null });
    commit({ [A]: '一' });
    commit({ [A]: null });
    expect(versions(A)!.files.get(A)).toEqual([undefined, undefined, '一', undefined, 'one']);
  });

  it('what the branch was at: a merged branch comes as the one step that its merge was', () => {
    commit({ [A]: 'one' });
    git('checkout', '-q', '-b', 'feature');
    commit({ [A]: 'half' });
    commit({ [A]: 'done' });
    git('checkout', '-q', 'main');
    commit({ [B]: 'b' });
    git('merge', '-q', '--no-edit', 'feature');
    expect(versions(A)!.files.get(A)).toEqual(['done', 'done', 'one']);
  });

  it('whatever a person has set git to show', () => {
    commit({ [A]: 'one' });
    git('checkout', '-q', '-b', 'feature');
    commit({ [A]: 'two' });
    git('checkout', '-q', 'main');
    commit({ [B]: 'b' });
    git('merge', '-q', '--no-edit', 'feature');
    for (const [key, value] of [['log.showRoot', 'false'], ['log.follow', 'true'], ['log.diffMerges', 'off'], ['log.showSignature', 'true'], ['color.ui', 'always'], ['diff.renames', 'copies'], ['log.decorate', 'full'], ['core.quotePath', 'true']] as const) git('config', key, value);
    expect(versions(A)!.files.get(A)).toEqual(['two', 'two', 'one']);
  });

  it('of another folder are not mixed in', () => {
    commit({ [A]: 'mine' });
    commit({ [A]: 'theirs' }, 'apps/help desk/packages/com.acme.other');
    expect(versions(A)!.files.get(A)).toEqual(['mine', 'mine']);
  });
});

describe('a clone that does not hold everything', () => {
  beforeEach(() => {
    commit({ [A]: 'one' });
    commit({ [A]: 'two' });
    commit({ [A]: 'three' });
  });

  it('a shallow one says so, and has the commits it has', () => {
    clone('--depth', '2');
    expect(versions(A)).toEqual({ shallow: true, files: new Map([[A, ['three', 'three', 'two']]]) });
  });

  it('a text that is missing is no version, and not taken for a commit without the file', () => {
    git('config', 'uploadpack.allowFilter', 'true');
    clone('--filter=blob:none');
    const { shallow, files } = versions(A)!;
    expect([shallow, files.get(A)!.slice(0, 2), files.get(A)!.includes(undefined)]).toEqual([false, ['three', 'three'], false]);
  });
});

describe('no versions', () => {
  it('before the first commit, and in a folder that is in no repository', () => {
    mkdirSync(join(repo, PACKAGE), { recursive: true });
    expect(versions(A)).toBeNull();
    rmSync(join(repo, '.git'), { recursive: true });
    expect(versions(A)).toBeNull();
  });

  it('of a package that was never committed', () => {
    commit({ [A]: 'theirs' }, 'apps/help desk/packages/com.acme.other');
    mkdirSync(join(repo, PACKAGE), { recursive: true });
    expect(versions(A)).toEqual({ shallow: false, files: new Map() });
  });
});
