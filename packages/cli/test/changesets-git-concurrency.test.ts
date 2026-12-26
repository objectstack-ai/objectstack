// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #45831 — `changeset version` asks git about a few changesets at a time.
 *
 * `@changesets/git` started one `git log --follow` per pending changeset, all at
 * once. Each holds up to about 120 MB, so with 2,350 changesets the release
 * runner was cut off in the version step. `patches/@changesets__git@4.0.1.patch`
 * runs at most six; its note is in `pnpm-workspace.yaml`. A red here after a
 * bump of `@changesets/cli` means that the new release needs the patch too.
 *
 * The package is the one the root's `changeset` command loads, and `git` is a
 * stand-in that is slow enough to overlap and writes down when it runs.
 */

import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const changesetsCli = createRequire(import.meta.url).resolve('@changesets/cli/package.json');
const changesetsGit = createRequire(changesetsCli).resolve('@changesets/git');

const pathBefore = process.env.PATH;
let scratch: string | undefined;

afterEach(() => {
  process.env.PATH = pathBefore;
  if (scratch) rmSync(scratch, { recursive: true, force: true });
  scratch = undefined;
});

describe.skipIf(process.platform === 'win32')('the commits that added the changesets', () => {
  it('are asked for at most six at a time, and answered in the order of the files', async () => {
    scratch = mkdtempSync(join(tmpdir(), 'changesets-git-'));
    const record = join(scratch, 'record');
    const git = join(scratch, 'git');
    // Answers `<file>:<parent>`, the shape of `--pretty=format:%H:%p`.
    writeFileSync(git, `#!/bin/sh\necho + >> '${record}'\nsleep 0.1\nfor file; do :; done\nprintf '%s:parent' "$file"\necho - >> '${record}'\n`);
    chmodSync(git, 0o755);
    process.env.PATH = `${scratch}${delimiter}${pathBefore}`;

    const { getCommitsThatAddFiles } = await import(pathToFileURL(changesetsGit).href);
    const files = Array.from({ length: 40 }, (_, i) => `.changeset/${i}.md`);
    expect(await getCommitsThatAddFiles(files, { cwd: scratch })).toEqual(files);

    let running = 0;
    let most = 0;
    const marks = readFileSync(record, 'utf8').trim().split('\n');
    for (const mark of marks) most = Math.max(most, (running += mark === '+' ? 1 : -1));
    expect(marks).toHaveLength(80);
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(6);
  });
});
