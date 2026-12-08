// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// What the automation service hands an approval node about its run (the root
// run, {@link ApprovalRootRun}, and the record run, {@link ApprovalRecordRun})
// and the non-request outcome of opening the node's request
// ({@link ApprovalNodeAutoOutcome}). A leaf module: it imports nothing from
// `../approval-service.ts`, which re-exports these types under their names.

/**
 * [ADR-0162 Execution item 7] The root run of a run, as the automation service
 * hands it to a node (`AutomationEngine.rootRunOf`, its `RootRun`): mirrored
 * here because this plugin deliberately does not depend on service-automation.
 * A request records the id and the start (`ApprovalService.openNodeRequest`).
 */
export interface ApprovalRootRun {
  /** The root run's id; the request's own `flow_run_id` when its run is the root. */
  runId: string;
  /** The key the automation service files the root run's flow under. */
  flowName: string;
  /** The object the root run was started on (with or without a record id); `null` for a root run that names none. */
  object: string | null;
  /** When the root run started (ISO 8601). */
  startedAt: string;
}

/**
 * [ADR-0162 Execution item 7] The run that carries a run's record, as the
 * automation service hands it (`AutomationEngine.recordRunOf`, its
 * `RecordRun`): the root run, or a `map` item run whose item is a record.
 * Mirrored for the reason {@link ApprovalRootRun} is.
 */
export interface ApprovalRecordRun {
  /** The record run's id. */
  runId: string;
  /** The object the record run names (with or without a record id); `null` when it names none. */
  object: string | null;
  /** The id of the record it carries; `null` for a run on no record. */
  recordId: string | null;
}

/**
 * Non-request outcome of `ApprovalService.openNodeRequest`: the node
 * resolved an empty approver slate and its `onEmptyApprovers: 'auto_approve'`
 * policy waved it through (#3447 P2). No `sys_approval_request` row exists —
 * nobody was ever asked — so the node must complete down its `approve` edge
 * instead of suspending.
 */
export interface ApprovalNodeAutoOutcome {
  autoApproved: true;
  reason: 'empty_approvers';
}
