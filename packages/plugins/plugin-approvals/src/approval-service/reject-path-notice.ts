// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// Rule: an approval step needs an out-edge labelled `reject` for a rejection to
// take its own path. Two `warn` lines tell an operator where a flow has none;
// neither changes what a decision does.
//
//  - `RejectPathNotice.flow`: a registered flow with an approval step that has
//    out-edges and none labelled `reject`. Said once per flow and step in a
//    process: for every flow held when the server has started
//    (`ApprovalRuns.noticeRegisteredFlows`), and for a flow registered later
//    when its step opens (`ApprovalRuns.noticeOpeningStep`).
//  - `RejectPathNotice.rejection`: a rejection that went on along an out-edge
//    with no label, said each time with its request
//    (`ApprovalRuns.serviceResume`).
//
// A leaf module: it imports nothing from `../approval-service.ts`.

import { APPROVAL_BRANCH_LABELS, APPROVAL_NODE_TYPE } from '@objectstack/spec/automation';
import { branchesNotNaming } from './decision-branch.js';
import type { ApprovalServiceOptions } from './options.js';

const RULE = `An approval step needs an out-edge labelled '${APPROVAL_BRANCH_LABELS.reject}' for a rejection to take its own path. `
  + `Give the step an out-edge labelled '${APPROVAL_BRANCH_LABELS.approve}' and one labelled '${APPROVAL_BRANCH_LABELS.reject}', and publish the flow.`;

export class RejectPathNotice {
  /** The flow steps already told, by slot, flow and node. */
  private readonly told = new Set<string>();

  constructor(private readonly logger: ApprovalServiceOptions['logger']) {}

  /** Tell of each approval step of `body` (or of `nodeId` alone) with out-edges and none labelled `reject`. */
  flow(body: any, flowName: string, packageId: string | null, nodeId?: string): void {
    for (const node of Array.isArray(body?.nodes) ? body.nodes : []) {
      if (node?.type !== APPROVAL_NODE_TYPE || (nodeId !== undefined && node.id !== nodeId)) continue;
      if (!branchesNotNaming(body, node.id, APPROVAL_BRANCH_LABELS.reject, true)) continue;
      const key = JSON.stringify([packageId, flowName, node.id]);
      if (this.told.has(key)) continue;
      this.told.add(key);
      this.logger?.warn?.(
        `[approvals] flow '${flowName}', approval step '${node.id}': no out-edge is labelled '${APPROVAL_BRANCH_LABELS.reject}'. ${RULE}`,
        { flow: flowName, step: node.id, ...(packageId ? { package: packageId } : {}) },
      );
    }
  }

  /** Tell of a rejection of request `requestId` that went on along an out-edge with no label. */
  rejection(requestId: string, runId: string, step: { flow: string; node: string }): void {
    this.logger?.warn?.(
      `[approvals] the rejection of request '${requestId}' went on along an out-edge with no label, in flow '${step.flow}', `
      + `approval step '${step.node}'. ${RULE}`,
      { request: requestId, run: runId, flow: step.flow, step: step.node },
    );
  }
}
