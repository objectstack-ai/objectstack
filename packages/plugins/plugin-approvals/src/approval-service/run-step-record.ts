// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// What a request's run recorded for naming its route and steps
// ({@link RunStepRecord}) and the stored label it serves for a node
// ({@link runStoredLabel}). A leaf module: it imports nothing from
// `../approval-service.ts`, which imports what it reads from here.

/**
 * [#38837] What a request's run recorded, for naming its route and steps
 * (`ApprovalService.runStepRecord`): its request rows, the label each stored
 * for its node, and whether the run provably ran the body armed now.
 */
export interface RunStepRecord {
  rows: any[];
  stored: Map<string, string>;
  ranArmed: boolean;
}

/**
 * [#38837] The label a request of the run stored for `nodeId`, served first
 * only while the run is not known to have run the armed body; `undefined`
 * otherwise, so a run that did is named by the armed node as before.
 */
export function runStoredLabel(run: RunStepRecord | undefined, nodeId: string): string | undefined {
  return run && !run.ranArmed ? run.stored.get(nodeId) : undefined;
}
