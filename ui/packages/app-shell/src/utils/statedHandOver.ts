// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * statedHandOver: what a Reassign tells the server about the hand-over the
 * page showed (objectstack#48274).
 *
 * A reassign names only the new approver, so the server reads the rest off the
 * request as it is NOW: the caller's own place, or, for an administrator who
 * holds none, every place. A page that has not refreshed shows the request as
 * it was. An administrator whose own place had been handed on meanwhile was
 * read as taking over the request, and every other approver lost their place
 * without a word. So the page says which of the two it showed, and the server
 * refuses the one that no longer fits.
 *
 *  - The viewer held a place (`viewer.can_act`): `own_place`.
 *  - The viewer was shown the override notice, which names the approvers it
 *    replaces: `whole_request`, with that list as the page held it.
 *  - A row that does not say (no `viewer` block), or an action that declares no
 *    `handOver` param (a server from before it, which refuses params it does
 *    not declare): nothing is stated, and the server reads the call as it
 *    always did.
 */

import type { ApprovalHandOver } from '@objectstack/spec/contracts';
import { isOverrideOnlyViewer } from './approvalOverride.js';

/** The params a Reassign adds to what its dialog collects, `undefined` when nothing can be stated. */
export function statedHandOver(
  record: unknown,
  declaredParams: unknown,
): { handOver: ApprovalHandOver; seenApprovers?: string[] } | undefined {
  const declares = Array.isArray(declaredParams)
    && declaredParams.some((param) => (param as { name?: unknown } | null)?.name === 'handOver');
  if (!declares || !record || typeof record !== 'object') return undefined;
  const { viewer, pending_approvers: slate } = record as {
    viewer?: { can_act?: unknown } | null;
    pending_approvers?: unknown;
  };
  if (viewer?.can_act === true) return { handOver: 'own_place' };
  if (!isOverrideOnlyViewer(record)) return undefined;
  return Array.isArray(slate) && slate.every((slot) => typeof slot === 'string')
    ? { handOver: 'whole_request', seenApprovers: [...slate] }
    : { handOver: 'whole_request' };
}
