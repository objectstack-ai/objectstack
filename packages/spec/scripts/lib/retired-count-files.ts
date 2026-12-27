// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The generated count files the strictness and liveness ledgers no longer commit.
 *
 * A branch cut before they were deleted meets the deletion as a modify/delete
 * conflict, and can bring a file back. It would publish numbers nothing re-renders,
 * so its presence fails the gate that owned it.
 */

const STRICTNESS = 'docs/audits/2026-07-unknown-key-strictness-ledger.counts';
const LIVENESS = 'packages/spec/liveness/state-counts';

/** Each was a directory, and one `.md` file before that. */
export const RETIRED_STRICTNESS_COUNTS: readonly string[] = [STRICTNESS, `${STRICTNESS}.md`];
export const RETIRED_LIVENESS_COUNTS: readonly string[] = [LIVENESS, `${LIVENESS}.md`];

/** One failure text per retired path that `exists`. Its command also works in the middle of a merge. */
export function retiredCountErrors(retired: readonly string[], exists: (p: string) => boolean): string[] {
  return retired
    .filter(exists)
    .map(
      (p) =>
        `${p} is RETIRED: no count is committed any more, the gate computes it.\n` +
        `    A branch cut before the deletion brings it back. Delete it, from the repository root:\n` +
        `    → rm -rf ${p} && git add -A ${p}`,
    );
}
