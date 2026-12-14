// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0165 D4] The background-run entrance is the platform's own seam: "Not
 * an HTTP route, not an MCP tool, and not a member of the api handed to a hook,
 * a flow or app-authored code". This pin holds that no production source in
 * this repository reaches it but its own module and the package barrel that
 * exports it for the host. A transport, a hook api or a plugin that names it
 * turns this red, and the change that wants it argues the ADR first.
 *
 * ## How a reference is found
 *
 * `git grep` over the authored `.ts` sources under `packages/` (tracked plus
 * untracked) is a PREFILTER for the entrance's name and its module path. The
 * verdict reads each hit with its comments blanked by the repo's one
 * code/prose separator (`scripts/js-comment-mask.mjs`), so a docblock that
 * names the entrance is not a reference, while an import specifier, a string
 * literal, still is. Test files are not production sources and are not judged.
 *
 * The scan surface is the `packages/` `.ts` glob of this package's entry in
 * scripts/cross-package-test-inputs.mjs, which is also why this file is listed
 * in this package's `repo` vitest project.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

// The one code/prose separator, typed by its `.d.mts` sibling.
import { maskComments } from '../../../../scripts/js-comment-mask.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
/** …/packages/core/src/security → repo root */
const REPO_ROOT = resolve(HERE, '../../../..');

const ENTRANCE = 'resolveAgentAccountRunContext';
const MODULE = 'agent-account-run-context';

/** The only production files that may name the entrance: its module and the barrel that exports it. */
const ALLOWED = [
  'packages/core/src/security/agent-account-run-context.ts',
  'packages/core/src/security/index.ts',
];

/** The same budget as the sibling scan pins in this directory. */
const SCAN_TIMEOUT_MS = 60_000;

function gitGrepFiles(): string[] {
  let stdout: string;
  try {
    stdout = execFileSync(
      'git',
      ['grep', '--files-with-matches', '-z', '--untracked', '--text', '--fixed-strings',
        '-e', ENTRANCE, '-e', MODULE, '--', ':(glob)packages/**/*.ts'],
      { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1 << 28 },
    );
  } catch (error) {
    const failure = error as { status?: number; stderr?: string };
    // Exit 1 is "found nothing", which is data; anything else is a broken scan.
    if (failure.status === 1) return [];
    throw new Error(`git grep failed with status ${String(failure.status)}: ${failure.stderr ?? ''}`);
  }
  return stdout.split('\0').filter((line) => line.length > 0);
}

const isProductionSource = (path: string) =>
  !path.endsWith('.d.ts') && !/\.(test|spec)\.ts$/.test(path) && !path.includes('/__tests__/');

function referencingFiles(): string[] {
  return gitGrepFiles()
    .filter(isProductionSource)
    .filter((file) => {
      const code = maskComments(readFileSync(join(REPO_ROOT, file), 'utf8'));
      return code.includes(ENTRANCE) || code.includes(MODULE);
    })
    .sort();
}

describe('[ADR-0165 D4] no transport, hook api or plugin reaches the background-run entrance', () => {
  it('only the entrance\'s own module and the core security barrel name it in code', () => {
    // The two allowed files are the scan's positive control: a blind scan
    // (a wrong root, a glob that matches nothing) finds neither and goes red.
    expect(referencingFiles()).toEqual([...ALLOWED].sort());
  }, SCAN_TIMEOUT_MS);
});
