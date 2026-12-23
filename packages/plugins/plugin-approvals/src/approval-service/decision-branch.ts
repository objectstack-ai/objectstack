// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// Rule: a decision is taken only when the approval step has a branch for it;
// otherwise it is refused before anything is recorded. A resubmit is judged
// the same way, on the revise window it leaves.
//
//  - `branchesNotNaming` is the rule over a flow body, the reading the engine
//    follows a decision by: out-edges carrying the label are its branch.
//  - `BranchMissingError` is the refusal every door throws, `400
//    VALIDATION_FAILED` as send-back's for a step with no `revise` out-edge:
//    the developer's English `message`, and the person's half in their
//    language as the error's `userMessage` (`approvalActionNoNextStep`).
//  - `WAITING_REQUEST_FLOW` tells which version of its flow a waiting request
//    is judged on; send-back's refusals end with it too.
//
// The body is read by `ApprovalRuns.missingBranch`, the one place the doors ask.
// A leaf module: it imports nothing from `../approval-service.ts`.

import { FLOW_DECISION_DEFAULT_BRANCH_LABEL } from '@objectstack/spec/automation';
import type { ApprovalSentenceRender } from '../admin-rescue-note.js';
import { approvalMessageKey, interpolate } from '../approval-notification-text.js';
import { enMessages } from '../translations/messages.js';

/** Which version of its flow a waiting request is judged on: what a refusal tells an author who would edit the flow. */
export const WAITING_REQUEST_FLOW =
  'A request that is already waiting goes on in the version of the flow its run started on, as long as that version can '
  + 'still be found, and in the registered flow otherwise. A published change serves the requests opened after it.';

/** What the rule reads of a flow body. */
interface FlowBody {
  edges?: ReadonlyArray<{ source?: unknown; label?: unknown; type?: unknown; isDefault?: unknown }>;
}

/**
 * The labels the out-edges of `nodeId` carry when none of them is `branch`,
 * else `undefined`. A node whose out-edges carry no label at all, or that has
 * none, declares no branches to choose from, so every decision goes on there.
 * `fault` edges route failures, not decisions, and are not counted; `default`
 * is also the branch of an edge marked `isDefault`.
 *
 * That is the engine's rule, for a node of any type. With `labelled`, an
 * out-edge with no label is no branch either: `[]` for a node whose out-edges
 * carry none. The two part there on purpose. The engine cannot tell what an
 * author's unlabelled edge stands for; this service knows the closed set of
 * labels an approval step routes by, and asks this way where only the labelled
 * branch will do. A node with no out-edge ends the flow and stays open to all.
 */
export function branchesNotNaming(
  flow: FlowBody | null | undefined, nodeId: string, branch: string, labelled = false,
): string[] | undefined {
  const outEdges = (Array.isArray(flow?.edges) ? flow.edges : []).filter((e) => e?.source === nodeId && e.type !== 'fault');
  const labels = [...new Set(outEdges.flatMap((e) => (typeof e.label === 'string' && e.label !== '' ? [e.label] : [])))];
  const named = labels.includes(branch)
    || (branch === FLOW_DECISION_DEFAULT_BRANCH_LABEL && outEdges.some((e) => e.isDefault === true));
  return (labelled ? outEdges : labels).length > 0 && !named ? labels : undefined;
}

/** The refusal of an action whose step has no branch for it, thrown before the door has written anything. */
export class BranchMissingError extends Error {
  readonly userMessage: string;

  constructor(
    readonly nodeId: string,
    readonly branch: string,
    branches: readonly string[],
    render?: ApprovalSentenceRender,
  ) {
    super(
      `VALIDATION_FAILED: node '${nodeId}' has no '${branch}' out-edge (its branches: `
      + `${branches.map((label) => `'${label}'`).join(', ')}) in the flow this request's run goes on in. Nothing was `
      + `recorded. Give the node an out-edge labelled '${branch}'. ${WAITING_REQUEST_FLOW}`,
    );
    this.name = 'BranchMissingError';
    this.userMessage = (render ? render(approvalMessageKey('approvalActionNoNextStep'), {}) : undefined)
      ?? interpolate(enMessages.approvalActionNoNextStep, {});
  }
}
