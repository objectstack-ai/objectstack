// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The generated count files the two ledgers no longer commit, and the repair.
 *
 * Both gates compute their counts now (`strictness-count-moves.ts` says why). A
 * branch cut before the files were deleted meets the deletion as a modify/delete
 * conflict once, or brings a file back. A file left here would publish numbers
 * nothing re-renders, so its presence fails the gate that owned it.
 */

import fs from 'node:fs';
import path from 'node:path';

export const RETIRED_STRICTNESS_COUNTS = [
  'docs/audits/2026-07-unknown-key-strictness-ledger.counts',
  'docs/audits/2026-07-unknown-key-strictness-ledger.counts.md',
] as const;

export const RETIRED_LIVENESS_COUNTS = [
  'packages/spec/liveness/state-counts',
  'packages/spec/liveness/state-counts.md',
] as const;

/** Works in the middle of the conflicted merge and after it: the generator deletes all four paths. */
export const RETIRED_COUNTS_REPAIR = [
  'pnpm --filter @objectstack/spec gen:strictness-ledger',
  'git add -A docs/audits packages/spec/liveness .changeset',
] as const;

/** One failure text per retired path that is on disk under `root`. */
export function retiredCountErrors(root: string, retired: readonly string[]): string[] {
  return retired
    .filter((p) => fs.existsSync(path.join(root, p)))
    .map(
      (p) =>
        `${p} is RETIRED: no count is committed any more, the gate computes it.\n` +
        `    Your branch was cut before the file was deleted. Run both, then commit:\n` +
        RETIRED_COUNTS_REPAIR.map((c) => `    → ${c}`).join('\n'),
    );
}

/** Delete every retired path under `root`, and say which were there. */
export function removeRetiredCounts(root: string): string[] {
  const present = [...RETIRED_STRICTNESS_COUNTS, ...RETIRED_LIVENESS_COUNTS].filter((p) => fs.existsSync(path.join(root, p)));
  for (const p of present) fs.rmSync(path.join(root, p), { recursive: true });
  return present;
}
