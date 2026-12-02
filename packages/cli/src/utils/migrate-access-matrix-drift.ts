// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta`: what the migrated stack does to the committed access
 * matrix, and the step that follows (ADR-0090 D6 / D7).
 *
 * An app opts into the access-matrix gate by committing `access-matrix.json`
 * next to its config; `os build` then derives the (permission set × object)
 * matrix from the stack and fails on any drift from that file until
 * `os build --update-access-matrix` rewrites it. A migration edit can move the
 * matrix — protocol 19's `viewAllFields: true` beside View All / Modify All is
 * one — so the upgrade's next step stopped on a gate the migration never named.
 * This module names it: the drift `os build` will report over the migrated
 * stack, and the step that clears it.
 *
 * ## One judge
 *
 * The matrix and the drift are `buildAccessMatrix` / `diffAccessMatrix` from
 * `@objectstack/lint`, the pair `os build` asks at its step 3e
 * (`commands/compile.ts`), and the file is read the way that step reads it:
 * the path is `access-matrix.json` beside the config, a file that cannot be
 * read means the app has not opted in (nothing is printed), and one that does
 * not parse is read as an empty matrix, so every entry shows as drift. ⛔ Never
 * a second matrix builder or a second drift rule: a line printed here is the
 * line `os build` prints.
 *
 * ## Named, never written
 *
 * ⛔ This module never writes `access-matrix.json`. ADR-0090 D7: "publish
 * requires the linter to pass **and** a human approval whose review artifact
 * is the D6 semantic diff. AI may draft freely; it may not silently publish
 * capability." The snapshot's diff IS that review artifact, so the migration
 * says the matrix moved and hands the rewrite to `os build
 * --update-access-matrix`, whose diff a person reviews and commits.
 *
 * It is not a failure of the migration either: the exit code is the
 * command's own, whatever this finds.
 */

import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import chalk from 'chalk';
import { buildAccessMatrix, diffAccessMatrix } from '@objectstack/lint';
import { printWarning } from './format.js';

/** The snapshot's file name, beside the config — `os build` step 3e's `matrixPath`. */
export const ACCESS_MATRIX_FILE = 'access-matrix.json';

/** The command that rewrites the snapshot (`os build`'s flag); this module never runs it. */
export const ACCESS_MATRIX_UPDATE_COMMAND = 'os build --update-access-matrix';

/** The drift `os build` reports over the migrated stack. */
export interface AccessMatrixDrift {
  /** Absolute path of the committed snapshot. */
  path: string;
  /** `diffAccessMatrix(committed, migrated)` — the lines `os build` prints, in its order. */
  changes: string[];
}

/**
 * Which sources the drift is about — the subject of the sentence that
 * introduces it.
 *
 * - `dry-run`: no source was written; the edits WOULD move the matrix.
 * - `written`: `--write` wrote every change; the sources on disk now differ.
 * - `partial`: `--write` left a change unwritten (or wrote nothing), so the
 *   sources on disk are not yet the migrated stack the drift was read from.
 * - `unedited`: the chain applied no edit; the stack as it stands differs.
 */
export type AccessMatrixDriftSubject = 'dry-run' | 'written' | 'partial' | 'unedited';

/**
 * The drift between the committed `access-matrix.json` beside `configPath`
 * and the matrix of `stack`, or `undefined` when there is none to report:
 * no snapshot (the app has not opted into the gate, which `os build` does not
 * check either) or no change.
 *
 * `stack` is the stack `os build` would derive the matrix from — the migrated
 * stack as parsed, the way the build reads its own parsed stack.
 */
export function accessMatrixDrift(configPath: string, stack: Record<string, unknown>): AccessMatrixDrift | undefined {
  const path = join(dirname(configPath), ACCESS_MATRIX_FILE);
  // `os build` step 3e's reading, kept to the letter: one read attempt, a
  // missing or unreadable file is "not opted in", a corrupt one is empty.
  let committedRaw: string | null;
  try { committedRaw = readFileSync(path, 'utf8'); } catch { committedRaw = null; }
  if (committedRaw === null) return undefined;
  let committed: any = { version: 1, entries: [] };
  try { committed = JSON.parse(committedRaw); } catch { /* corrupt = empty */ }
  const changes = diffAccessMatrix(committed, buildAccessMatrix(stack));
  return changes.length > 0 ? { path, changes } : undefined;
}

/** The subject for a run: how many edits it applied, and what `--write` did with them (absent on a dry run). */
export function accessMatrixDriftSubject(applied: number, write?: 'complete' | 'partial'): AccessMatrixDriftSubject {
  if (applied === 0) return 'unedited';
  if (write === undefined) return 'dry-run';
  return write === 'complete' ? 'written' : 'partial';
}

/** `--json`'s `accessMatrixDrift`: the file, every change, and the step. */
export function accessMatrixDriftJson(drift: AccessMatrixDrift) {
  return { path: drift.path, changes: drift.changes, next: ACCESS_MATRIX_UPDATE_COMMAND };
}

const LEAD: Readonly<Record<AccessMatrixDriftSubject, string>> = {
  'dry-run': 'With these edits written, the stack would no longer match',
  written: 'The written sources no longer match',
  partial: 'The migrated stack (every change above, the ones not written included) no longer matches',
  unedited: 'This stack does not match',
};

const NEXT: Readonly<Record<AccessMatrixDriftSubject, string>> = {
  'dry-run': 'Next, once the edits are written',
  written: 'Next',
  partial: 'Next, once every change above is in the sources',
  unedited: 'Next',
};

/**
 * The human block: the drift, every line of it, and the step that clears it.
 * Prints nothing without a drift. ⛔ Every change is listed — ADR-0087 D3's
 * "never silence" — in `os build`'s own words.
 */
export function printAccessMatrixDrift(drift: AccessMatrixDrift | undefined, subject: AccessMatrixDriftSubject): void {
  if (!drift) return;
  const n = drift.changes.length;
  const file = relative(process.cwd(), drift.path) || ACCESS_MATRIX_FILE;
  printWarning(
    `${LEAD[subject]} the committed ${file}: ${n} access-matrix change${n === 1 ? '' : 's'}, `
      + 'and `os build` fails on them ("Access matrix drift") until the snapshot is updated:',
  );
  for (const change of drift.changes) console.log(`    • ${change}`);
  console.log(
    `    ${chalk.cyan('→')} ${NEXT[subject]}: ${chalk.white(ACCESS_MATRIX_UPDATE_COMMAND)}, `
      + 'then review and commit the matrix diff.',
  );
  console.log(
    chalk.dim(
      '        Its diff is the review of who can do what (ADR-0090 D6); this command never writes the snapshot.',
    ),
  );
  console.log('');
}
