// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// What two of the service's read doors read by: the objects whose definition
// the service serves as their `schemaReadDelegate`
// ({@link SCHEMA_READ_DELEGATED_OBJECTS}), and one read of the participant
// rule ({@link ParticipantProbe}). A leaf module: it imports nothing from
// `../approval-service.ts`, which imports what it reads from here.

/**
 * [decision 6840464379] The objects whose definition this service serves, as
 * their `schemaReadDelegate`, to the callers its door admits
 * (`ApprovalService.authorizeSchemaRead`). Both declare
 * `schemaReadDelegate: 'approvals'`; the service refuses every other name.
 */
export const SCHEMA_READ_DELEGATED_OBJECTS: ReadonlySet<string> = new Set(['sys_approval_request', 'sys_approval_action']);

/**
 * One read of the participant rule (`ApprovalService.participantProbes`):
 * the table, its filter, the column holding the request id, and whether the
 * filter already carries the caller's organization.
 */
export interface ParticipantProbe {
  object: 'sys_approval_approver' | 'sys_approval_request' | 'sys_approval_action';
  where: Record<string, unknown>;
  key: 'id' | 'request_id';
  orgScoped: boolean;
}
